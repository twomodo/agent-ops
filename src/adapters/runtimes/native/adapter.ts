import { randomUUID } from "node:crypto"
import type { AgentRole, ModelRef, NormalizedAgentEvent } from "@/core/domain/types"
import type { AgentRuntimePort, HealthResult, RuntimeConfig } from "@/core/ports"

type FetchFn = typeof fetch

interface NativeSessionState {
  readonly events: NormalizedAgentEvent[]
}

/**
 * Vendor-neutral built-in runtime that talks directly to any OpenAI-compatible AI Gateway
 * (LiteLLM, OpenRouter, Ollama, vLLM, etc.) without requiring an external agent daemon.
 */
export class NativeAgentAdapter implements AgentRuntimePort {
  readonly kind = "native" as const
  private readonly sessions = new Map<string, NativeSessionState>()

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  private endpoint(config: RuntimeConfig): string {
    const base = config.endpointUrl?.replace(/\/+$/, "")
    if (!base) throw new Error("Native runtime requires an OpenAI-compatible gateway endpointUrl")
    return base
  }

  private headers(config: RuntimeConfig): Record<string, string> {
    const key = config.credentials?.password ?? config.credentials?.apiKey ?? ""
    return {
      "content-type": "application/json",
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    }
  }

  async checkHealth(config: RuntimeConfig): Promise<HealthResult> {
    try {
      const models = await this.listModels(config)
      return { ok: true, details: `${models.length} gateway models reachable` }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "Gateway unreachable",
      }
    }
  }

  async listModels(
    config: RuntimeConfig,
  ): Promise<ReadonlyArray<{ readonly providerId: string; readonly modelId: string; readonly available: boolean }>> {
    const res = await this.fetchFn(`${this.endpoint(config)}/v1/models`, {
      headers: this.headers(config),
    })
    if (!res.ok) throw new Error(`Gateway /v1/models failed: ${res.status}`)
    const body = (await res.json()) as { data?: Array<{ id: string }> }
    return (body.data ?? []).map((m) => ({
      providerId: "native",
      modelId: m.id,
      available: true,
    }))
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
    const sessionId = randomUUID()
    const res = await this.fetchFn(`${this.endpoint(req.runtimeConfig)}/v1/chat/completions`, {
      method: "POST",
      headers: this.headers(req.runtimeConfig),
      body: JSON.stringify({
        model: req.model.modelId,
        messages: [
          { role: "system", content: req.role.systemPrompt },
          { role: "user", content: req.prompt },
        ],
      }),
    })
    if (!res.ok) {
      throw new Error(`Native runtime completion failed: ${res.status} ${await res.text()}`)
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    const text = data.choices?.[0]?.message?.content ?? ""
    const now = new Date().toISOString()

    const events: NormalizedAgentEvent[] = [
      { type: "status", status: "running", at: now },
      { type: "message", role: "assistant", text, model: req.model, at: now },
    ]
    if (data.usage) {
      events.push({
        type: "usage",
        inputTokens: data.usage.prompt_tokens,
        outputTokens: data.usage.completion_tokens,
        at: now,
      })
    }
    events.push({ type: "status", status: "idle", at: now })

    this.sessions.set(sessionId, { events })
    return { sessionId }
  }

  async *streamEvents(
    _runtimeConfig: RuntimeConfig,
    sessionId: string,
  ): AsyncIterable<NormalizedAgentEvent> {
    const state = this.sessions.get(sessionId)
    if (!state) {
      yield {
        type: "error",
        message: `Native session ${sessionId} not found`,
        recoverable: false,
        at: new Date().toISOString(),
      }
      return
    }
    for (const ev of state.events) {
      yield ev
    }
  }

  async sendMessage(_runtimeConfig: RuntimeConfig, _sessionId: string, _text: string): Promise<void> {
    // Single-turn native execution; multi-turn steering supported in future agent loop.
  }

  async interrupt(_runtimeConfig: RuntimeConfig, sessionId: string): Promise<void> {
    this.sessions.delete(sessionId)
  }
}
