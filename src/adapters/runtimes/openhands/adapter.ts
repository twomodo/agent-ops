import type { AgentRole, ModelRef, NormalizedAgentEvent } from "@/core/domain/types"
import type { AgentRuntimePort, HealthResult, RuntimeConfig } from "@/core/ports"

type FetchFn = typeof fetch

interface OpenHandsEvent {
  id?: string | number
  timestamp?: string
  source?: string
  action?: string
  observation?: string
  message?: string
  args?: Record<string, unknown>
}

export class OpenHandsAdapter implements AgentRuntimePort {
  readonly kind = "openhands" as const

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly pollIntervalMs = 5_000,
  ) {}

  private endpoint(config: RuntimeConfig): string {
    const base = config.endpointUrl?.replace(/\/+$/, "")
    if (!base) throw new Error("OpenHands runtime requires endpointUrl")
    return base
  }

  private headers(config: RuntimeConfig): Record<string, string> {
    const token = config.credentials?.password ?? config.credentials?.token ?? ""
    return {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    }
  }

  async checkHealth(config: RuntimeConfig): Promise<HealthResult> {
    try {
      const res = await this.fetchFn(`${this.endpoint(config)}/api/options/models`, {
        headers: this.headers(config),
      })
      if (!res.ok) return { ok: false, details: `HTTP ${res.status}` }
      return { ok: true, details: "OpenHands API reachable" }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "OpenHands unreachable",
      }
    }
  }

  async listModels(
    config: RuntimeConfig,
  ): Promise<ReadonlyArray<{ readonly providerId: string; readonly modelId: string; readonly available: boolean }>> {
    const res = await this.fetchFn(`${this.endpoint(config)}/api/options/models`, {
      headers: this.headers(config),
    })
    if (!res.ok) throw new Error(`OpenHands listModels failed: ${res.status}`)
    const models = (await res.json()) as string[]
    return models.map((raw) => {
      const [provider, ...rest] = raw.split("/")
      return {
        providerId: rest.length > 0 ? (provider ?? "openhands") : "openhands",
        modelId: rest.length > 0 ? rest.join("/") : raw,
        available: true,
      }
    })
  }

  async startSession(req: {
    readonly runtimeConfig: RuntimeConfig
    readonly role: AgentRole
    readonly model: ModelRef
    readonly workspacePath: string
    readonly title: string
    readonly prompt: string
    readonly timeoutMs: number
  }): Promise<{ readonly sessionId: string }> {
    const res = await this.fetchFn(`${this.endpoint(req.runtimeConfig)}/api/conversations`, {
      method: "POST",
      headers: this.headers(req.runtimeConfig),
      body: JSON.stringify({
        initial_user_msg: `${req.role.systemPrompt}\n\n${req.prompt}`,
        selected_repository: req.workspacePath,
        model: `${req.model.providerId}/${req.model.modelId}`,
      }),
    })
    if (!res.ok) {
      throw new Error(`OpenHands startSession failed: ${res.status} ${await res.text()}`)
    }
    const data = (await res.json()) as { conversation_id?: string; id?: string }
    const sessionId = data.conversation_id ?? data.id
    if (!sessionId) throw new Error("OpenHands did not return a conversation_id")
    return { sessionId }
  }

  async *streamEvents(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
  ): AsyncIterable<NormalizedAgentEvent> {
    const seen = new Set<string>()
    yield { type: "status", status: "running", at: new Date().toISOString() }

    for (;;) {
      const res = await this.fetchFn(
        `${this.endpoint(runtimeConfig)}/api/conversations/${sessionId}/events`,
        { headers: this.headers(runtimeConfig) },
      )
      if (!res.ok) {
        yield {
          type: "error",
          message: `OpenHands events error: ${res.status}`,
          recoverable: false,
          at: new Date().toISOString(),
        }
        return
      }
      const events = (await res.json()) as OpenHandsEvent[]
      for (const ev of events) {
        const key = String(ev.id ?? `${ev.timestamp ?? ""}:${ev.action ?? ev.observation ?? ""}`)
        if (seen.has(key)) continue
        seen.add(key)

        const at = ev.timestamp ?? new Date().toISOString()
        if (ev.action === "finish") {
          yield { type: "status", status: "idle", at }
          return
        }
        if (ev.action && ev.action !== "message") {
          yield {
            type: "tool_call",
            tool: ev.action,
            summary: ev.message ?? ev.action,
            input: ev.args,
            at,
          }
        } else if (ev.message) {
          yield { type: "message", role: "assistant", text: ev.message, at }
        }
      }
      await new Promise((r) => setTimeout(r, this.pollIntervalMs))
    }
  }

  async sendMessage(runtimeConfig: RuntimeConfig, sessionId: string, text: string): Promise<void> {
    const res = await this.fetchFn(
      `${this.endpoint(runtimeConfig)}/api/conversations/${sessionId}/message`,
      {
        method: "POST",
        headers: this.headers(runtimeConfig),
        body: JSON.stringify({ message: text }),
      },
    )
    if (!res.ok) throw new Error(`OpenHands sendMessage failed: ${res.status}`)
  }

  async interrupt(runtimeConfig: RuntimeConfig, sessionId: string): Promise<void> {
    const res = await this.fetchFn(
      `${this.endpoint(runtimeConfig)}/api/conversations/${sessionId}/stop`,
      { method: "POST", headers: this.headers(runtimeConfig) },
    )
    if (!res.ok) throw new Error(`OpenHands interrupt failed: ${res.status}`)
  }
}
