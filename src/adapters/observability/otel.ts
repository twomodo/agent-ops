import { createHash, randomBytes } from "node:crypto"
import type { NormalizedAgentEvent } from "@/core/domain/types"
import type {
  HealthResult,
  ObservabilityConfig,
  ObservabilityPort,
  TraceContext,
} from "@/core/ports"
import { redactText, redactUnknown, toOtelTraceId } from "./langfuse"

type FetchFn = typeof fetch

function toRootSpanId(otelTraceId: string): string {
  return createHash("sha256").update(`${otelTraceId}:otel-root`).digest("hex").slice(0, 16)
}

function msToUnixNano(ms: number): string {
  return `${BigInt(Math.max(0, Math.trunc(ms))) * 1_000_000n}`
}

export class OtelAdapter implements ObservabilityPort {
  readonly kind = "otel" as const

  constructor(
    private readonly config: ObservabilityConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private tracesEndpoint(cfg: ObservabilityConfig): string {
    const base = cfg.endpointUrl?.replace(/\/+$/, "")
    if (!base) throw new Error("OpenTelemetry sink requires endpointUrl")
    return base.endsWith("/v1/traces") ? base : `${base}/v1/traces`
  }

  private headers(cfg: ObservabilityConfig): Record<string, string> {
    const out: Record<string, string> = { "content-type": "application/json" }
    const token = cfg.credentials?.secretKey ?? cfg.credentials?.token ?? ""
    if (token) {
      out.authorization = token.startsWith("Bearer ") ? token : `Bearer ${token}`
    }
    return out
  }

  private async postSpans(spans: ReadonlyArray<Record<string, unknown>>): Promise<void> {
    const res = await this.fetchFn(this.tracesEndpoint(this.config), {
      method: "POST",
      headers: this.headers(this.config),
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [{ key: "service.name", value: { stringValue: "agent-ops" } }],
            },
            scopeSpans: [
              {
                scope: { name: "agent-ops-otel", version: "1.0.0" },
                spans,
              },
            ],
          },
        ],
      }),
    })
    if (!res.ok) {
      throw new Error(`OTLP export failed: ${res.status} ${await res.text()}`)
    }
  }

  async checkHealth(config: ObservabilityConfig = this.config): Promise<HealthResult> {
    try {
      const url = this.tracesEndpoint(config)
      const res = await this.fetchFn(url, {
        method: "POST",
        headers: this.headers(config),
        body: JSON.stringify({ resourceSpans: [] }),
      })
      if (!res.ok && res.status !== 200 && res.status !== 202 && res.status !== 204) {
        return { ok: false, details: `HTTP ${res.status}` }
      }
      return { ok: true, details: `Connected to ${url}` }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "OTLP endpoint unreachable",
      }
    }
  }

  async startRunTrace(
    ctx: TraceContext,
    metadata?: Record<string, unknown>,
  ): Promise<{ readonly externalUrl?: string }> {
    const otelTraceId = toOtelTraceId(ctx)
    const now = Date.now()
    const cleanMeta = metadata ? redactUnknown(metadata) : undefined
    await this.postSpans([
      {
        traceId: otelTraceId,
        spanId: toRootSpanId(otelTraceId),
        name: `${ctx.projectSlug}:${ctx.agentRole}`,
        kind: 1,
        startTimeUnixNano: msToUnixNano(now),
        endTimeUnixNano: msToUnixNano(now + 1),
        attributes: [
          { key: "agentops.run_id", value: { stringValue: ctx.runId } },
          { key: "agentops.runtime_kind", value: { stringValue: ctx.runtimeKind } },
          ...(cleanMeta
            ? [{ key: "agentops.metadata", value: { stringValue: JSON.stringify(cleanMeta) } }]
            : []),
        ],
        status: { code: 1 },
      },
    ])
    return {}
  }

  async recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void> {
    const otelTraceId = toOtelTraceId(ctx)
    const now = Date.parse(event.at) || Date.now()
    await this.postSpans([
      {
        traceId: otelTraceId,
        spanId: randomBytes(8).toString("hex"),
        parentSpanId: toRootSpanId(otelTraceId),
        name: event.type === "tool_call" ? `tool:${event.tool}` : event.type,
        kind: 1,
        startTimeUnixNano: msToUnixNano(now),
        endTimeUnixNano: msToUnixNano(now + 1),
        attributes: [
          {
            key: "agentops.event",
            value: { stringValue: JSON.stringify(redactUnknown(event)) },
          },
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
    const now = Date.now()
    await this.postSpans([
      {
        traceId: otelTraceId,
        spanId: randomBytes(8).toString("hex"),
        parentSpanId: toRootSpanId(otelTraceId),
        name: `score:${score.name}`,
        kind: 1,
        startTimeUnixNano: msToUnixNano(now),
        endTimeUnixNano: msToUnixNano(now + 1),
        attributes: [
          { key: "agentops.score.name", value: { stringValue: score.name } },
          { key: "agentops.score.value", value: { stringValue: String(score.value) } },
          ...(score.comment
            ? [{ key: "agentops.score.comment", value: { stringValue: redactText(score.comment) } }]
            : []),
        ],
        status: { code: 1 },
      },
    ])
  }

  async endRunTrace(
    ctx: TraceContext,
    outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void> {
    const otelTraceId = toOtelTraceId(ctx)
    const endMs = Date.now()
    const startMs = Math.max(0, endMs - outcome.durationMs)
    await this.postSpans([
      {
        traceId: otelTraceId,
        spanId: toRootSpanId(otelTraceId),
        name: `${ctx.projectSlug}:${ctx.agentRole}`,
        kind: 1,
        startTimeUnixNano: msToUnixNano(startMs),
        endTimeUnixNano: msToUnixNano(Math.max(startMs + 1, endMs)),
        attributes: [
          { key: "agentops.status", value: { stringValue: outcome.status } },
          { key: "agentops.duration_ms", value: { intValue: String(Math.trunc(outcome.durationMs)) } },
        ],
        status:
          outcome.status === "failed"
            ? { code: 2, message: redactText(outcome.error ?? "Run failed") }
            : { code: 1 },
      },
    ])
  }
}
