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

interface OpenCodeMessageError {
  readonly name?: string
  readonly message?: string
  readonly data?: {
    readonly message?: string
  }
}

interface OpenCodeMessageRecord {
  readonly info: {
    readonly id: string
    readonly role: "user" | "assistant"
    readonly providerID?: string
    readonly modelID?: string
    readonly cost?: number
    readonly error?: OpenCodeMessageError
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
  readonly attempt?: number
  readonly message?: string
}

type FetchFn = typeof fetch

const DEFAULT_SESSION_TIMEOUT_MS = 30 * 60_000
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000

export class OpenCodeAdapter implements AgentRuntimePort {
  readonly kind = "opencode" as const
  private readonly sessionDirectories = new Map<string, string>()
  private readonly sessionTimeouts = new Map<string, number>()

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly pollIntervalMs = 3_000,
    private readonly requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  ) {}

  private dirQuery(sessionId: string, workspacePath?: string): string {
    const dir = workspacePath ?? this.sessionDirectories.get(sessionId)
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
      signal: AbortSignal.timeout(this.requestTimeoutMs),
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
    if (Number.isFinite(req.timeoutMs) && req.timeoutMs > 0) {
      this.sessionTimeouts.set(session.id, req.timeoutMs)
    }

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
    options?: { readonly timeoutMs?: number; readonly workspacePath?: string },
  ): AsyncIterable<NormalizedAgentEvent> {
    const seen = new Set<string>()
    const dq = this.dirQuery(sessionId, options?.workspacePath)
    const configuredTimeout = options?.timeoutMs ?? this.sessionTimeouts.get(sessionId)
    const timeoutMs =
      configuredTimeout !== undefined && Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : DEFAULT_SESSION_TIMEOUT_MS
    const deadline = Date.now() + timeoutMs
    let failures = 0
    let sawBusy = false
    let sawCompletedAssistant = false
    let idlePollsBeforeActivity = 0
    let lastRetryMessage: string | null = null

    yield { type: "status", status: "running", at: new Date().toISOString() }

    try {
      for (;;) {
        if (Date.now() >= deadline) {
          await this.interrupt(runtimeConfig, sessionId, options?.workspacePath).catch(() => {})
          yield {
            type: "error",
            message: `OpenCode session timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s`,
            recoverable: false,
            at: new Date().toISOString(),
          }
          return
        }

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
          const waitMs = Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now()))
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
          continue
        }

        for (const msg of messages ?? []) {
          if (msg.info.role !== "assistant") continue
          if (msg.info.time?.completed) sawCompletedAssistant = true
          const at = msg.info.time?.created
            ? new Date(msg.info.time.created).toISOString()
            : new Date().toISOString()

          const errorKey = `${msg.info.id}:error`
          if (msg.info.error && !seen.has(errorKey)) {
            seen.add(errorKey)
            const errMsg =
              msg.info.error.data?.message ??
              msg.info.error.message ??
              msg.info.error.name ??
              "OpenCode assistant error"
            yield {
              type: "error",
              message: errMsg,
              recoverable: false,
              at,
            }
          }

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
          if (status.type === "retry") {
            const retryMsg = status.message
              ? `OpenCode retrying (attempt ${status.attempt ?? "?"}): ${status.message}`
              : "OpenCode session is retrying after a transient error"
            if (retryMsg !== lastRetryMessage) {
              lastRetryMessage = retryMsg
              yield {
                type: "error",
                message: retryMsg,
                recoverable: true,
                at: new Date().toISOString(),
              }
            }
          }
        }
        if (!status || status.type === "idle") {
          if (sawBusy || sawCompletedAssistant || ++idlePollsBeforeActivity >= 5) {
            yield { type: "status", status: "idle", at: new Date().toISOString() }
            return
          }
        }

        const waitMs = Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now()))
        if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
      }
    } finally {
      this.sessionDirectories.delete(sessionId)
      this.sessionTimeouts.delete(sessionId)
    }
  }

  async sendMessage(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
    text: string,
    workspacePath?: string,
  ): Promise<void> {
    await this.api(
      runtimeConfig,
      "POST",
      `/session/${encodeURIComponent(sessionId)}/prompt_async${this.dirQuery(sessionId, workspacePath)}`,
      { parts: [{ type: "text", text }] },
    )
  }

  async interrupt(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
    workspacePath?: string,
  ): Promise<void> {
    const dq = this.dirQuery(sessionId, workspacePath)
    this.sessionDirectories.delete(sessionId)
    this.sessionTimeouts.delete(sessionId)
    await this.api(runtimeConfig, "POST", `/session/${encodeURIComponent(sessionId)}/abort${dq}`)
  }
}
