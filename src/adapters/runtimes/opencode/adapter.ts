import type { AgentRole, ModelRef, NormalizedAgentEvent } from "@/core/domain/types"
import { isSameModel } from "@/core/policies/dispatch-policy"
import type { AgentRuntimePort, HealthResult, ResolvedProvider, RuntimeConfig } from "@/core/ports"

interface OpenCodeProviderEntry {
  readonly id: string
  readonly models?: Record<string, { readonly id?: string; readonly name?: string }>
}

interface OpenCodePart {
  readonly id?: string
  readonly type: string
  readonly text?: string
  readonly tool?: string
  readonly state?: {
    readonly status?: string
    readonly input?: unknown
    readonly output?: string
    readonly error?: string
  }
}

interface OpenCodeMessageRecord {
  readonly info: {
    readonly id: string
    readonly role: "user" | "assistant"
    readonly providerID?: string
    readonly modelID?: string
    readonly cost?: number
    readonly tokens?: {
      readonly input?: number
      readonly output?: number
    }
    readonly time?: {
      readonly created?: number
      readonly completed?: number
    }
  }
  readonly parts?: ReadonlyArray<OpenCodePart>
}

interface OpenCodeSessionStatus {
  readonly type: "idle" | "busy" | "retry"
}

type FetchFn = typeof fetch

export class OpenCodeAdapter implements AgentRuntimePort {
  readonly kind = "opencode" as const
  private readonly sessionDirectories = new Map<string, string>()

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly pollIntervalMs = 3_000,
  ) {}

  private dirQuery(sessionId: string): string {
    const dir = this.sessionDirectories.get(sessionId)
    return dir ? `?directory=${encodeURIComponent(dir)}` : ""
  }

  private authHeader(config: RuntimeConfig): string {
    const password =
      config.credentials?.password ??
      config.credentials?.token ??
      process.env.OPENCODE_SERVER_PASSWORD ??
      process.env.OPENCODE_PASSWORD ??
      ""
    if (!password) {
      throw new Error(
        "OpenCode runtime requires a password in credentials.password or OPENCODE_SERVER_PASSWORD",
      )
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
    const response = await this.fetchFn(`${this.endpoint(config)}${path}`, {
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
    return (text ? JSON.parse(text) : undefined) as T
  }

  async checkHealth(config: RuntimeConfig): Promise<HealthResult> {
    try {
      const health = await this.api<{ healthy?: boolean; version?: string }>(
        config,
        "GET",
        "/global/health",
      )
      if (!health?.healthy) {
        return { ok: false, details: "OpenCode reported unhealthy" }
      }
      return { ok: true, details: `OpenCode v${health.version ?? "unknown"} healthy` }
    } catch (error) {
      return {
        ok: false,
        details: error instanceof Error ? error.message : "OpenCode unreachable",
      }
    }
  }

  async listModels(
    config: RuntimeConfig,
  ): Promise<
    ReadonlyArray<{
      readonly providerId: string
      readonly modelId: string
      readonly available: boolean
    }>
  > {
    const raw = await this.api<{ providers?: OpenCodeProviderEntry[] }>(
      config,
      "GET",
      "/config/providers",
    )
    const out: Array<{ readonly providerId: string; readonly modelId: string; readonly available: boolean }> = []
    for (const provider of raw?.providers ?? []) {
      const models = provider.models ?? {}
      for (const [key, m] of Object.entries(models)) {
        out.push({
          providerId: provider.id,
          modelId: m.id ?? key,
          available: true,
        })
      }
    }
    return out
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
    if (req.provider?.apiKey) {
      await this.api(req.runtimeConfig, "PUT", `/auth/${encodeURIComponent(req.model.providerId)}`, {
        type: "api",
        key: req.provider.apiKey,
      }).catch(() => {})
    }
    if (req.provider?.baseUrl) {
      const isAnthropic =
        req.provider.kind === "anthropic_api" || req.provider.kind === "claude_sub"
      const trimmedBase = req.provider.baseUrl.trim().replace(/\/+$/, "")
      const baseURL = isAnthropic
        ? trimmedBase
        : trimmedBase.endsWith("/v1")
          ? trimmedBase
          : `${trimmedBase}/v1`

      await this.api(req.runtimeConfig, "PATCH", "/global/config", {
        provider: {
          [req.model.providerId]: {
            npm: isAnthropic ? "@ai-sdk/anthropic" : "@ai-sdk/openai-compatible",
            name: req.model.providerId,
            options: {
              baseURL,
              ...(req.provider.apiKey ? { apiKey: req.provider.apiKey } : {}),
            },
            models: {
              [req.model.modelId]: { name: req.model.modelId },
            },
          },
        },
      })
    }

    const offered = await this.listModels(req.runtimeConfig)
    if (offered.length > 0) {
      const available = offered.some(
        (m) =>
          m.available && isSameModel(req.model, { providerId: m.providerId, modelId: m.modelId }),
      )
      if (!available) {
        throw new Error(
          `Model ${req.model.providerId}/${req.model.modelId} is not available on OpenCode runtime ${req.runtimeConfig.id}`,
        )
      }
    }

    const dirQuery = `?directory=${encodeURIComponent(req.workspacePath)}`
    const session = await this.api<{ id: string }>(req.runtimeConfig, "POST", `/session${dirQuery}`, {
      title: req.title,
      model: { providerID: req.model.providerId, id: req.model.modelId },
    })
    this.sessionDirectories.set(session.id, req.workspacePath)

    await this.api(
      req.runtimeConfig,
      "POST",
      `/session/${encodeURIComponent(session.id)}/prompt_async${dirQuery}`,
      {
        model: { providerID: req.model.providerId, modelID: req.model.modelId },
        system: req.role.systemPrompt,
        parts: [{ type: "text", text: req.prompt }],
      },
    )

    return { sessionId: session.id }
  }

  async *streamEvents(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
  ): AsyncIterable<NormalizedAgentEvent> {
    const seen = new Set<string>()
    const dq = this.dirQuery(sessionId)
    let failures = 0
    let sawBusy = false
    let sawCompletedAssistant = false
    let idlePollsBeforeActivity = 0

    yield { type: "status", status: "running", at: new Date().toISOString() }

    try {
      for (;;) {
        let messages: OpenCodeMessageRecord[]
        let statuses: Record<string, OpenCodeSessionStatus>
        try {
          ;[messages, statuses] = await Promise.all([
            this.api<OpenCodeMessageRecord[]>(
              runtimeConfig,
              "GET",
              `/session/${encodeURIComponent(sessionId)}/message${dq}`,
            ),
            this.api<Record<string, OpenCodeSessionStatus>>(
              runtimeConfig,
              "GET",
              `/session/status${dq}`,
            ),
          ])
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

        for (const msg of messages ?? []) {
          if (msg.info.role !== "assistant") continue
          if (msg.info.time?.completed) sawCompletedAssistant = true
          const at = msg.info.time?.created
            ? new Date(msg.info.time.created).toISOString()
            : new Date().toISOString()

          for (const part of msg.parts ?? []) {
            const partKey = `${msg.info.id}:${part.id ?? part.type}:${part.state?.status ?? ""}`
            if (seen.has(partKey)) continue

            if (part.type === "tool" && part.tool) {
              seen.add(partKey)
              if (part.state?.status === "completed" || part.state?.status === "error") {
                yield {
                  type: "tool_result",
                  tool: part.tool,
                  ok: part.state.status === "completed",
                  summary: part.state.error ?? part.state.output ?? part.state.status,
                  at,
                }
              } else {
                yield {
                  type: "tool_call",
                  tool: part.tool,
                  summary: `Invoked ${part.tool}`,
                  input: part.state?.input,
                  at,
                }
              }
            } else if (part.type === "text" && part.text && msg.info.time?.completed) {
              seen.add(partKey)
              yield {
                type: "message",
                role: "assistant",
                text: part.text.trim(),
                model:
                  msg.info.providerID && msg.info.modelID
                    ? { providerId: msg.info.providerID, modelId: msg.info.modelID }
                    : undefined,
                at,
              }
            }
          }

          const usageKey = `${msg.info.id}:usage`
          if (
            msg.info.time?.completed &&
            !seen.has(usageKey) &&
            msg.info.tokens &&
            (msg.info.tokens.input || msg.info.tokens.output)
          ) {
            seen.add(usageKey)
            yield {
              type: "usage",
              inputTokens: msg.info.tokens.input,
              outputTokens: msg.info.tokens.output,
              costUsd: msg.info.cost,
              at,
            }
          }
        }

        const status = statuses?.[sessionId]
        if (status && status.type !== "idle") {
          sawBusy = true
        }
        if (!status || status.type === "idle") {
          if (sawBusy || sawCompletedAssistant || ++idlePollsBeforeActivity >= 5) {
            yield { type: "status", status: "idle", at: new Date().toISOString() }
            return
          }
        }

        await new Promise((r) => setTimeout(r, this.pollIntervalMs))
      }
    } finally {
      this.sessionDirectories.delete(sessionId)
    }
  }

  async sendMessage(runtimeConfig: RuntimeConfig, sessionId: string, text: string): Promise<void> {
    await this.api(
      runtimeConfig,
      "POST",
      `/session/${encodeURIComponent(sessionId)}/prompt_async${this.dirQuery(sessionId)}`,
      { parts: [{ type: "text", text }] },
    )
  }

  async interrupt(runtimeConfig: RuntimeConfig, sessionId: string): Promise<void> {
    const dq = this.dirQuery(sessionId)
    this.sessionDirectories.delete(sessionId)
    await this.api(runtimeConfig, "POST", `/session/${encodeURIComponent(sessionId)}/abort${dq}`)
  }
}
