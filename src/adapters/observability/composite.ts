import type { NormalizedAgentEvent } from "@/core/domain/types"
import type {
  HealthResult,
  ObservabilityConfig,
  ObservabilityPort,
  TraceContext,
} from "@/core/ports"

export class CompositeObservabilityAdapter implements ObservabilityPort {
  readonly kind = "composite" as const

  constructor(private readonly sinks: ReadonlyArray<ObservabilityPort>) {}

  async checkHealth(config: ObservabilityConfig): Promise<HealthResult> {
    const results = await Promise.all(this.sinks.map((s) => s.checkHealth(config)))
    const ok = results.every((r) => r.ok)
    return {
      ok,
      details: results.map((r) => r.details ?? (r.ok ? "ok" : "failed")).join("; "),
    }
  }

  async startRunTrace(
    ctx: TraceContext,
    metadata?: Record<string, unknown>,
  ): Promise<{ readonly externalUrl?: string }> {
    const settled = await Promise.allSettled(this.sinks.map((s) => s.startRunTrace(ctx, metadata)))
    for (const item of settled) {
      if (item.status === "fulfilled" && item.value.externalUrl) {
        return { externalUrl: item.value.externalUrl }
      }
    }
    return {}
  }

  async recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void> {
    await Promise.allSettled(this.sinks.map((s) => s.recordEvent(ctx, event)))
  }

  async recordScore(
    ctx: TraceContext,
    score: { readonly name: string; readonly value: number | string; readonly comment?: string },
  ): Promise<void> {
    await Promise.allSettled(this.sinks.map((s) => s.recordScore(ctx, score)))
  }

  async endRunTrace(
    ctx: TraceContext,
    outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void> {
    await Promise.allSettled(this.sinks.map((s) => s.endRunTrace(ctx, outcome)))
  }
}
