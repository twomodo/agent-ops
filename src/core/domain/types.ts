export type RoleKind = "owner" | "admin" | "member" | "viewer"

export type RuntimeKind = "opencode" | "openhands" | "claude-cli" | "codex-cli" | "acp" | "native"

export type ProviderKind =
  | "litellm"
  | "openrouter"
  | "anthropic_api"
  | "openai_api"
  | "claude_sub"
  | "openai_sub"
  | "ollama"

export type VcsKind = "github_app" | "github_pat" | "gitlab" | "linear"

export type TunnelKind = "direct" | "cloudflare" | "ngrok" | "tailscale"

export type ObservabilityKind = "langfuse" | "otel" | "composite" | "noop"

export type WorkspaceMode = "shared" | "remote"

export type JobKind = "implement" | "fix" | "review" | "plan" | "custom"

export type RunStatus =
  | "queued"
  | "running"
  | "wrapping_up"
  | "succeeded"
  | "failed"
  | "interrupted"
  | "salvaged"

export interface ModelRef {
  readonly providerId: string
  readonly modelId: string
}

export type FallbackPolicy =
  | { readonly mode: "fail_fast" }
  | { readonly mode: "fallback"; readonly target: ModelRef }

export interface Organization {
  readonly id: string
  readonly slug: string
  readonly name: string
  readonly createdAt: Date
}

export interface User {
  readonly id: string
  readonly email: string
  readonly name: string
  readonly avatarUrl: string | null
  readonly locale: string
  readonly createdAt: Date
}

export interface Project {
  readonly id: string
  readonly organizationId: string
  readonly vcsConnectionId: string
  readonly slug: string
  readonly repoFullName: string
  readonly defaultBranch: string
  readonly maxConcurrentJobs: number
  readonly maxReviewRounds: number
  readonly timeoutMinutes: number
  readonly enabled: boolean
}

export interface AgentRole {
  readonly id: string
  readonly organizationId: string
  readonly projectId: string | null
  readonly slug: string
  readonly name: string
  readonly runtimeId: string
  readonly providerId: string | null
  readonly modelId: string
  readonly fallbackPolicy: FallbackPolicy
  readonly systemPrompt: string
  readonly permissions: ReadonlyArray<Record<string, unknown>>
  readonly triggers: ReadonlyArray<string>
  readonly enabled: boolean
}

export interface WorkItem {
  readonly ref: string
  readonly title: string
  readonly body: string
  readonly labels: ReadonlyArray<string>
  readonly state: "open" | "closed"
  readonly createdAt: string
}

export interface ChangeRequest {
  readonly ref: string
  readonly title: string
  readonly body: string
  readonly labels: ReadonlyArray<string>
  readonly headBranch: string
  readonly headSha: string
  readonly isDraft: boolean
  readonly checksGreen: boolean
  readonly mergeable: boolean
}

export type NormalizedAgentEvent =
  | {
      readonly type: "status"
      readonly status: "starting" | "thinking" | "running" | "idle" | "wrapping_up"
      readonly at: string
    }
  | {
      readonly type: "message"
      readonly role: "assistant" | "system"
      readonly text: string
      readonly model?: ModelRef
      readonly at: string
    }
  | {
      readonly type: "tool_call"
      readonly tool: string
      readonly summary: string
      readonly input?: unknown
      readonly at: string
    }
  | {
      readonly type: "tool_result"
      readonly tool: string
      readonly ok: boolean
      readonly summary: string
      readonly at: string
    }
  | {
      readonly type: "file_changed"
      readonly path: string
      readonly change: "created" | "modified" | "deleted"
      readonly at: string
    }
  | {
      readonly type: "usage"
      readonly inputTokens?: number
      readonly outputTokens?: number
      readonly costUsd?: number
      readonly at: string
    }
  | {
      readonly type: "error"
      readonly message: string
      readonly recoverable: boolean
      readonly at: string
    }
