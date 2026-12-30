import { randomUUID } from "node:crypto"
import type { AgentRole, ModelRef, NormalizedAgentEvent } from "@/core/domain/types"
import type { AgentRuntimePort, HealthResult, ResolvedProvider, RuntimeConfig } from "@/core/ports"

type FetchFn = typeof fetch

interface NativeSessionState {
  readonly events: NormalizedAgentEvent[]
}

function normalizeGatewayBase(url: string | null | undefined): string | null {
  const trimmed = url?.trim().replace(/\/+$/, "")
  if (!trimmed) return null
  return trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed
}

/**
 * Vendor-neutral built-in runtime that executes directly against any OpenAI-compatible
 * AI Provider (LiteLLM, OpenRouter, Ollama, OpenAI, etc.) attached to the Agent Role,
 * without requiring an external agent daemon or duplicating gateway credentials.
 */
export class NativeAgentAdapter implements AgentRuntimePort {
  readonly kind = "native" as const
  private readonly sessions = new Map<string, NativeSessionState>()

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  private resolveGateway(
    config: RuntimeConfig,
    provider?: ResolvedProvider,
  ): { readonly baseUrl: string; readonly headers: Record<string, string> } {
    const baseUrl = normalizeGatewayBase(provider?.baseUrl) ?? normalizeGatewayBase(config.endpointUrl)
    if (!baseUrl) {
      throw new Error(
        "Native runtime requires an AI Provider (configure one on the Agent Role) or a gateway endpointUrl",
      )
    }
    const apiKey =
      provider?.apiKey ?? config.credentials?.apiKey ?? config.credentials?.password ?? ""
    return {
      baseUrl,
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
    }
  }

  async checkHealth(config: RuntimeConfig): Promise<HealthResult> {
    const explicitEndpoint = normalizeGatewayBase(config.endpointUrl)
    if (!explicitEndpoint) {
      return {
        ok: true,
        details: "Built-in Native runtime ready (uses each role's configured AI Provider)",
      }
    }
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
    const explicitEndpoint = normalizeGatewayBase(config.endpointUrl)
    if (!explicitEndpoint) return []
    const { baseUrl, headers } = this.resolveGateway(config)
    const res = await this.fetchFn(`${baseUrl}/v1/models`, { headers })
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
    readonly provider?: ResolvedProvider
    readonly workspacePath: string
    readonly title: string
    readonly prompt: string
    readonly timeoutMs: number
  }): Promise<{ readonly sessionId: string }> {
    const sessionId = randomUUID()
    const { baseUrl, headers } = this.resolveGateway(req.runtimeConfig, req.provider)
    const res = await this.fetchFn(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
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
