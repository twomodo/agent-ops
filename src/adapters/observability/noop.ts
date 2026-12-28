import type { NormalizedAgentEvent } from "@/core/domain/types"
import type { HealthResult, ObservabilityConfig, ObservabilityPort, TraceContext } from "@/core/ports"

export class NoopObservabilityAdapter implements ObservabilityPort {
  readonly kind = "noop" as const

  async checkHealth(_config: ObservabilityConfig): Promise<HealthResult> {
    return { ok: true, details: "Noop observability adapter active" }
  }

  async startRunTrace(
    _ctx: TraceContext,
    _metadata?: Record<string, unknown>,
  ): Promise<{ readonly externalUrl?: string }> {
    return {}
  }

  async recordEvent(_ctx: TraceContext, _event: NormalizedAgentEvent): Promise<void> {
    // Intentionally a no-op.
  }

  async recordScore(
    _ctx: TraceContext,
    _score: { readonly name: string; readonly value: number | string; readonly comment?: string },
  ): Promise<void> {
    // Intentionally a no-op.
  }

  async endRunTrace(
    _ctx: TraceContext,
    _outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void> {
    // Intentionally a no-op.
  }
}
