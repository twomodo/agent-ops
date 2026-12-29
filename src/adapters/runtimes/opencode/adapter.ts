import type { AgentRole, ModelRef, NormalizedAgentEvent } from "@/core/domain/types"
import { isSameModel } from "@/core/policies/dispatch-policy"
import type { AgentRuntimePort, HealthResult, ResolvedProvider, RuntimeConfig } from "@/core/ports"

interface OpenCodeModel {
  providerID: string
  id: string
}

interface OpenCodeContentBlock {
  type: string
  text?: string
  name?: string
  tool?: string
  input?: unknown
  output?: string
  error?: string
  is_error?: boolean
}

interface OpenCodeMessage {
  id?: string
  type: string
  outcome?: string
  model?: OpenCodeModel
  usage?: {
    inputTokens?: number
    outputTokens?: number
    costUsd?: number
  }
  time?: { created: number }
  content?: OpenCodeContentBlock[]
}

type FetchFn = typeof fetch

export class OpenCodeAdapter implements AgentRuntimePort {
  readonly kind = "opencode" as const

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly pollIntervalMs = 5_000,
  ) {}

  private authHeader(config: RuntimeConfig): string {
    const password = config.credentials?.password ?? process.env.OPENCODE_PASSWORD ?? ""
    if (!password) {
      throw new Error("OpenCode runtime requires a password in credentials.password or OPENCODE_PASSWORD")
    }
    return "Basic " + Buffer.from(`opencode:${password}`).toString("base64")
  }

  private endpoint(config: RuntimeConfig): string {
    const base = config.endpointUrl?.replace(/\/+$/, "")
    if (!base) {
      throw new Error("OpenCode runtime requires endpointUrl")
    }
    return base
  }

  private async api<T>(
    config: RuntimeConfig,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.fetchFn(`${this.endpoint(config)}/api${path}`, {
      method,
      headers: {
        authorization: this.authHeader(config),
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error(`OpenCode ${method} ${path}: ${response.status} ${await response.text()}`)
    }
    const text = await response.text()
    return (text ? (JSON.parse(text) as { data: T }).data : undefined) as T
  }

  async checkHealth(config: RuntimeConfig): Promise<HealthResult> {
    try {
      const models = await this.listModels(config)
      return { ok: true, details: `${models.length} models available` }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "OpenCode unreachable",
      }
    }
  }

  async listModels(
    config: RuntimeConfig,
  ): Promise<ReadonlyArray<{ readonly providerId: string; readonly modelId: string; readonly available: boolean }>> {
    const raw = await this.api<OpenCodeModel[] | { items?: OpenCodeModel[] }>(config, "GET", "/model")
    const list = Array.isArray(raw) ? raw : (raw?.items ?? [])
    return list.map((m) => ({
      providerId: m.providerID,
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
    const offered = await this.listModels(req.runtimeConfig)
    const available = offered.some(
      (m) => m.available && isSameModel(req.model, { providerId: m.providerId, modelId: m.modelId }),
    )
    if (!available) {
      throw new Error(
        `Model ${req.model.providerId}/${req.model.modelId} is not available on OpenCode runtime ${req.runtimeConfig.id}`,
      )
    }

    const session = await this.api<{ id: string }>(req.runtimeConfig, "POST", "/session", {
      agent: req.role.slug,
      title: req.title,
      location: { directory: req.workspacePath },
      systemPrompt: req.role.systemPrompt,
      model: { providerID: req.model.providerId, modelID: req.model.modelId },
      provider: req.provider
        ? {
            id: req.provider.id,
            kind: req.provider.kind,
            baseUrl: req.provider.baseUrl,
            apiKey: req.provider.apiKey,
          }
        : undefined,
    })

    await this.api(req.runtimeConfig, "POST", `/session/${session.id}/prompt`, {
      text: req.prompt,
      systemPrompt: req.role.systemPrompt,
    })

    return { sessionId: session.id }
  }

  async *streamEvents(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
  ): AsyncIterable<NormalizedAgentEvent> {
    const seen = new Set<string>()
    let failures = 0

    yield { type: "status", status: "running", at: new Date().toISOString() }

    for (;;) {
      let messages: OpenCodeMessage[]
      try {
        messages = await this.api<OpenCodeMessage[]>(
          runtimeConfig,
          "GET",
          `/session/${sessionId}/message?order=desc&limit=50`,
        )
        failures = 0
      } catch (error) {
        if (++failures >= 5) {
          yield {
            type: "error",
            message: error instanceof Error ? error.message : "OpenCode polling failed",
            recoverable: false,
            at: new Date().toISOString(),
          }
          return
        }
        await new Promise((r) => setTimeout(r, this.pollIntervalMs))
        continue
      }

      const chronological = [...messages].reverse()
      for (const msg of chronological) {
        const key = msg.id ?? `${msg.type}:${msg.time?.created ?? ""}`
        if (seen.has(key)) continue
        seen.add(key)

        const at = msg.time?.created ? new Date(msg.time.created).toISOString() : new Date().toISOString()

        if (msg.type === "assistant") {
          const blocks = msg.content ?? []
          for (const block of blocks) {
            if (block.type === "tool_use" || block.type === "tool") {
              const toolName = block.name ?? block.tool ?? "tool"
              yield {
                type: "tool_call",
                tool: toolName,
                summary: typeof block.text === "string" ? block.text : `Invoked ${toolName}`,
                input: block.input,
                at,
              }
            } else if (block.type === "tool_result") {
              const toolName = block.name ?? block.tool ?? "tool"
              yield {
                type: "tool_result",
                tool: toolName,
                ok: !block.is_error && !block.error,
                summary: block.error ?? block.output ?? block.text ?? "completed",
                at,
              }
            }
          }

          const text = blocks
            .filter((c) => c.type === "text" && c.text)
            .map((c) => c.text)
            .join("\n")
            .trim()
          if (text) {
            yield {
              type: "message",
              role: "assistant",
              text,
              model: msg.model
                ? { providerId: msg.model.providerID, modelId: msg.model.id }
                : undefined,
              at,
            }
          }

          if (msg.usage && (msg.usage.inputTokens || msg.usage.outputTokens)) {
            yield {
              type: "usage",
              inputTokens: msg.usage.inputTokens,
              outputTokens: msg.usage.outputTokens,
              costUsd: msg.usage.costUsd,
              at,
            }
          }
        } else if (msg.type === "idle") {
          yield { type: "status", status: "idle", at }
          if (msg.outcome && msg.outcome !== "succeeded") {
            yield {
              type: "error",
              message: `Session ${sessionId} ended with outcome: ${msg.outcome}`,
              recoverable: false,
              at,
            }
          }
          return
        }
      }

      await new Promise((r) => setTimeout(r, this.pollIntervalMs))
    }
  }

  async sendMessage(runtimeConfig: RuntimeConfig, sessionId: string, text: string): Promise<void> {
    await this.api(runtimeConfig, "POST", `/session/${sessionId}/prompt`, { text })
  }

  async interrupt(runtimeConfig: RuntimeConfig, sessionId: string): Promise<void> {
    await this.api(runtimeConfig, "POST", `/session/${sessionId}/interrupt`)
  }
}
