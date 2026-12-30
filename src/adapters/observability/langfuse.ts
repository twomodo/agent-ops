import { createHash, randomBytes } from "node:crypto"
import type { NormalizedAgentEvent } from "@/core/domain/types"
import type {
  HealthResult,
  ObservabilityConfig,
  ObservabilityPort,
  TraceContext,
} from "@/core/ports"

type FetchFn = typeof fetch

const SECRET_PATTERN =
  /(sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,}|glpat-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{12,})/gi

export function redactText(input: string): string {
  return input.replace(SECRET_PATTERN, "[REDACTED]")
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === "string") return redactText(value)
  if (Array.isArray(value)) return value.map(redactUnknown)
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (/secret|token|password|apikey|api_key|authorization/i.test(k)) {
        out[k] = "[REDACTED]"
      } else {
        out[k] = redactUnknown(v)
      }
    }
    return out
  }
  return value
}

export function toOtelTraceId(ctx: Pick<TraceContext, "runId" | "traceId">): string {
  const compactRunId = ctx.runId.replace(/-/g, "").toLowerCase()
  if (/^[0-9a-f]{32}$/.test(compactRunId)) {
    return compactRunId
  }
  const compactTraceId = ctx.traceId.replace(/-/g, "").toLowerCase()
  if (/^[0-9a-f]{32}$/.test(compactTraceId)) {
    return compactTraceId
  }
  return createHash("sha256").update(ctx.traceId || ctx.runId).digest("hex").slice(0, 32)
}

function toRootSpanId(otelTraceId: string): string {
  return createHash("sha256").update(`${otelTraceId}:root`).digest("hex").slice(0, 16)
}

function randomSpanId(): string {
  return randomBytes(8).toString("hex")
}

function msToUnixNano(ms: number): string {
  return `${BigInt(Math.max(0, Math.trunc(ms))) * 1_000_000n}`
}

interface OtelAttribute {
  readonly key: string
  readonly value:
    | { readonly stringValue: string }
    | { readonly intValue: string }
    | { readonly doubleValue: number }
    | { readonly boolValue: boolean }
    | { readonly arrayValue: { readonly values: ReadonlyArray<{ readonly stringValue: string }> } }
}

function strAttr(key: string, value: string): OtelAttribute {
  return { key, value: { stringValue: redactText(value) } }
}

function intAttr(key: string, value: number): OtelAttribute {
  return { key, value: { intValue: String(Math.trunc(value)) } }
}

function doubleAttr(key: string, value: number): OtelAttribute {
  return { key, value: { doubleValue: value } }
}

function strArrayAttr(key: string, values: ReadonlyArray<string>): OtelAttribute {
  return {
    key,
    value: {
      arrayValue: {
        values: values.map((v) => ({ stringValue: redactText(v) })),
      },
    },
  }
}

interface TraceState {
  readonly startMs: number
  readonly metadata?: Record<string, unknown>
  promptText?: string
  modelName?: string
  finalOutput?: string
}

export class LangfuseAdapter implements ObservabilityPort {
  readonly kind = "langfuse" as const
  private readonly traces = new Map<string, TraceState>()
  private projectId?: string

  constructor(
    private readonly config: ObservabilityConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private baseUrl(cfg: ObservabilityConfig): string {
    const raw = cfg.endpointUrl?.replace(/\/+$/, "")
    if (!raw) throw new Error("Langfuse requires endpointUrl")
    return raw
  }

  private authHeader(cfg: ObservabilityConfig): string {
    const publicKey = cfg.credentials?.publicKey ?? ""
    const secretKey = cfg.credentials?.secretKey ?? ""
    if (!publicKey || !secretKey) {
      throw new Error("Langfuse requires publicKey and secretKey credentials")
    }
    return "Basic " + Buffer.from(`${publicKey}:${secretKey}`).toString("base64")
  }

  private async resolveProjectId(baseUrl: string): Promise<string | undefined> {
    if (this.projectId) return this.projectId

    try {
      const res = await this.fetchFn(`${baseUrl}/api/public/projects`, {
        method: "GET",
        headers: { authorization: this.authHeader(this.config) },
        signal: AbortSignal.timeout(5_000),
      })
      if (!res.ok) return undefined

      const projects = (await res.json()) as { data?: Array<{ id?: unknown }> }
      const id = projects?.data?.[0]?.id
      if (typeof id === "string" && id) {
        this.projectId = id
        return id
      }
    } catch {
      // Project discovery is best-effort; retain the legacy trace link on failure.
    }
    return undefined
  }

  private async postOtelSpans(spans: ReadonlyArray<Record<string, unknown>>): Promise<void> {
    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              strAttr("service.name", "agent-ops"),
              strAttr("telemetry.sdk.name", "agent-ops-observability"),
            ],
          },
          scopeSpans: [
            {
              scope: {
                name: "agent-ops",
                version: "1.0.0",
              },
              spans,
            },
          ],
        },
      ],
    }

    const res = await this.fetchFn(`${this.baseUrl(this.config)}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: {
        authorization: this.authHeader(this.config),
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      throw new Error(`Langfuse OTLP trace export failed: ${res.status} ${await res.text()}`)
    }
  }

  async checkHealth(config: ObservabilityConfig = this.config): Promise<HealthResult> {
    try {
      const base = this.baseUrl(config)
      const res = await this.fetchFn(`${base}/api/public/health`, {
        headers: config.credentials?.publicKey ? { authorization: this.authHeader(config) } : {},
      })
      if (!res.ok) {
        return { ok: false, details: `HTTP ${res.status}` }
      }
      return { ok: true, details: `Connected to ${base}` }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "Langfuse health check failed",
      }
    }
  }

  async startRunTrace(
    ctx: TraceContext,
    metadata?: Record<string, unknown>,
  ): Promise<{ readonly externalUrl?: string }> {
    const otelTraceId = toOtelTraceId(ctx)
    const rootSpanId = toRootSpanId(otelTraceId)
    const startMs = Date.now()
    const cleanMeta = metadata ? (redactUnknown(metadata) as Record<string, unknown>) : undefined
    const modelName = typeof cleanMeta?.model === "string" ? cleanMeta.model : undefined

    this.traces.set(otelTraceId, {
      startMs,
      metadata: cleanMeta,
      modelName,
    })

    const attrs: OtelAttribute[] = [
      strAttr("langfuse.trace.name", `${ctx.projectSlug}:${ctx.agentRole}`),
      strAttr("langfuse.user.id", ctx.organizationId),
      strArrayAttr("langfuse.trace.tags", [ctx.projectSlug, ctx.agentRole, ctx.runtimeKind]),
      strAttr("langfuse.observation.type", "span"),
      strAttr("agentops.run_id", ctx.runId),
      strAttr("agentops.runtime_kind", ctx.runtimeKind),
    ]
    if (ctx.workItemRef) {
      attrs.push(strAttr("agentops.work_item_ref", ctx.workItemRef))
    }
    if (cleanMeta) {
      attrs.push(strAttr("langfuse.trace.metadata", JSON.stringify(cleanMeta)))
    }

    await this.postOtelSpans([
      {
        traceId: otelTraceId,
        spanId: rootSpanId,
        name: `${ctx.projectSlug}:${ctx.agentRole}`,
        kind: 1,
        startTimeUnixNano: msToUnixNano(startMs),
        endTimeUnixNano: msToUnixNano(startMs + 1),
        attributes: attrs,
        status: { code: 1 },
      },
    ])

    const baseUrl = this.baseUrl(this.config)
    const projectId = await this.resolveProjectId(baseUrl)
    return {
      externalUrl: projectId
        ? `${baseUrl}/project/${projectId}/traces/${otelTraceId}`
        : `${baseUrl}/trace/${otelTraceId}`,
    }
  }

  async recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void> {
    const otelTraceId = toOtelTraceId(ctx)
    const rootSpanId = toRootSpanId(otelTraceId)
    const state = this.traces.get(otelTraceId)
    const eventMs = Date.parse(event.at) || Date.now()

    if (event.type === "message" && event.role === "system") {
      if (state) {
        state.promptText = event.text
        if (event.model) {
          state.modelName = `${event.model.providerId}/${event.model.modelId}`
        }
      }
      await this.postOtelSpans([
        {
          traceId: otelTraceId,
          spanId: randomSpanId(),
          parentSpanId: rootSpanId,
          name: "task-prompt",
          kind: 1,
          startTimeUnixNano: msToUnixNano(eventMs),
          endTimeUnixNano: msToUnixNano(eventMs + 1),
          attributes: [
            strAttr("langfuse.observation.type", "span"),
            strAttr("langfuse.observation.input", event.text),
          ],
          status: { code: 1 },
        },
      ])
      return
    }

    if (event.type === "message" && event.role === "assistant") {
      if (state) {
        state.finalOutput = event.text
      }
      const model = event.model
        ? `${event.model.providerId}/${event.model.modelId}`
        : state?.modelName
      const attrs: OtelAttribute[] = [
        strAttr("langfuse.observation.type", "generation"),
        strAttr("langfuse.observation.output", event.text),
      ]
      if (state?.promptText) {
        attrs.push(strAttr("langfuse.observation.input", state.promptText))
      }
      if (model) {
        attrs.push(strAttr("gen_ai.request.model", model))
      }

      await this.postOtelSpans([
        {
          traceId: otelTraceId,
          spanId: randomSpanId(),
          parentSpanId: rootSpanId,
          name: "assistant-generation",
          kind: 1,
          startTimeUnixNano: msToUnixNano(state?.startMs ?? eventMs),
          endTimeUnixNano: msToUnixNano(eventMs),
          attributes: attrs,
          status: { code: 1 },
        },
      ])
      return
    }

    if (event.type === "usage") {
      const attrs: OtelAttribute[] = [strAttr("langfuse.observation.type", "generation")]
      if (state?.modelName) {
        attrs.push(strAttr("gen_ai.request.model", state.modelName))
      }
      if (typeof event.inputTokens === "number") {
        attrs.push(intAttr("gen_ai.usage.input_tokens", event.inputTokens))
      }
      if (typeof event.outputTokens === "number") {
        attrs.push(intAttr("gen_ai.usage.output_tokens", event.outputTokens))
      }
      if (typeof event.costUsd === "number") {
        attrs.push(doubleAttr("gen_ai.usage.cost", event.costUsd))
      }

      await this.postOtelSpans([
        {
          traceId: otelTraceId,
          spanId: randomSpanId(),
          parentSpanId: rootSpanId,
          name: "token-usage",
          kind: 1,
          startTimeUnixNano: msToUnixNano(eventMs),
          endTimeUnixNano: msToUnixNano(eventMs + 1),
          attributes: attrs,
          status: { code: 1 },
        },
      ])
      return
    }

    const cleanEvent = redactUnknown(event)
    const spanName = event.type === "tool_call" ? `tool:${event.tool}` : event.type
    await this.postOtelSpans([
      {
        traceId: otelTraceId,
        spanId: randomSpanId(),
        parentSpanId: rootSpanId,
        name: spanName,
        kind: 1,
        startTimeUnixNano: msToUnixNano(eventMs),
        endTimeUnixNano: msToUnixNano(eventMs + 1),
        attributes: [
          strAttr("langfuse.observation.type", "span"),
          strAttr("langfuse.observation.input", JSON.stringify(cleanEvent)),
        ],
        status: event.type === "error" ? { code: 2, message: redactText(event.message) } : { code: 1 },
      },
    ])
  }

  async recordScore(
    ctx: TraceContext,
    score: { readonly name: string; readonly value: number | string; readonly comment?: string },
  ): Promise<void> {
    const otelTraceId = toOtelTraceId(ctx)
    const res = await this.fetchFn(`${this.baseUrl(this.config)}/api/public/scores`, {
      method: "POST",
      headers: {
        authorization: this.authHeader(this.config),
        "content-type": "application/json",
      },
      body: JSON.stringify(
        redactUnknown({
          traceId: otelTraceId,
          name: score.name,
          value: score.value,
          comment: score.comment,
        }),
      ),
    })
    if (!res.ok) {
      throw new Error(`Langfuse score export failed: ${res.status} ${await res.text()}`)
    }
  }

  async endRunTrace(
    ctx: TraceContext,
    outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void> {
    const otelTraceId = toOtelTraceId(ctx)
    const rootSpanId = toRootSpanId(otelTraceId)
    const state = this.traces.get(otelTraceId)
    const endMs = Date.now()
    const startMs = state?.startMs ?? Math.max(0, endMs - outcome.durationMs)
    this.traces.delete(otelTraceId)

    const attrs: OtelAttribute[] = [
      strAttr("langfuse.trace.name", `${ctx.projectSlug}:${ctx.agentRole}`),
      strAttr("langfuse.user.id", ctx.organizationId),
      strArrayAttr("langfuse.trace.tags", [ctx.projectSlug, ctx.agentRole, ctx.runtimeKind]),
      strAttr("langfuse.observation.type", "span"),
      strAttr(
        "langfuse.trace.output",
        JSON.stringify(
          redactUnknown({
            ...outcome,
            finalOutput: state?.finalOutput ?? null,
          }),
        ),
      ),
    ]
    if (state?.promptText) {
      attrs.push(strAttr("langfuse.trace.input", state.promptText))
    }

    await this.postOtelSpans([
      {
        traceId: otelTraceId,
        spanId: rootSpanId,
        name: `${ctx.projectSlug}:${ctx.agentRole}`,
        kind: 1,
        startTimeUnixNano: msToUnixNano(startMs),
        endTimeUnixNano: msToUnixNano(Math.max(startMs + 1, endMs)),
        attributes: attrs,
        status:
          outcome.status === "failed"
            ? { code: 2, message: redactText(outcome.error ?? "Run failed") }
            : { code: 1 },
      },
    ])
  }
}
