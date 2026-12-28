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

export class LangfuseAdapter implements ObservabilityPort {
  readonly kind = "langfuse" as const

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

  private async ingest(batch: ReadonlyArray<Record<string, unknown>>): Promise<void> {
    const res = await this.fetchFn(`${this.baseUrl(this.config)}/api/public/ingestion`, {
      method: "POST",
      headers: {
        authorization: this.authHeader(this.config),
        "content-type": "application/json",
      },
      body: JSON.stringify({ batch: redactUnknown(batch) }),
    })
    if (!res.ok) {
      throw new Error(`Langfuse ingestion failed: ${res.status} ${await res.text()}`)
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
    const now = new Date().toISOString()
    await this.ingest([
      {
        id: `${ctx.traceId}-start`,
        type: "trace-create",
        timestamp: now,
        body: {
          id: ctx.traceId,
          name: `${ctx.projectSlug}:${ctx.agentRole}`,
          userId: ctx.organizationId,
          tags: [ctx.projectSlug, ctx.agentRole, ctx.runtimeKind],
          metadata: {
            runId: ctx.runId,
            workItemRef: ctx.workItemRef ?? null,
            ...metadata,
          },
        },
      },
    ])
    return { externalUrl: `${this.baseUrl(this.config)}/trace/${ctx.traceId}` }
  }

  async recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void> {
    const type = event.type === "message" ? "generation-create" : "span-create"
    await this.ingest([
      {
        id: `${ctx.traceId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type,
        timestamp: event.at,
        body: {
          traceId: ctx.traceId,
          name: event.type === "tool_call" ? `tool:${event.tool}` : event.type,
          input: event,
        },
      },
    ])
  }

  async recordScore(
    ctx: TraceContext,
    score: { readonly name: string; readonly value: number | string; readonly comment?: string },
  ): Promise<void> {
    await this.ingest([
      {
        id: `${ctx.traceId}-score-${score.name}`,
        type: "score-create",
        timestamp: new Date().toISOString(),
        body: {
          traceId: ctx.traceId,
          name: score.name,
          value: score.value,
          comment: score.comment,
        },
      },
    ])
  }

  async endRunTrace(
    ctx: TraceContext,
    outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void> {
    await this.ingest([
      {
        id: `${ctx.traceId}-end`,
        type: "trace-create",
        timestamp: new Date().toISOString(),
        body: {
          id: ctx.traceId,
          output: outcome,
        },
      },
    ])
  }
}
