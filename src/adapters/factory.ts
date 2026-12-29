import type { ObservabilityKind, RuntimeKind, VcsKind } from "@/core/domain/types"
import type {
  AgentRuntimePort,
  ObservabilityConfig,
  ObservabilityPort,
  VcsTrackerPort,
  WorkspacePort,
} from "@/core/ports"
import { CompositeObservabilityAdapter } from "./observability/composite"
import { LangfuseAdapter } from "./observability/langfuse"
import { NoopObservabilityAdapter } from "./observability/noop"
import { OtelAdapter } from "./observability/otel"
import { NativeAgentAdapter } from "./runtimes/native/adapter"
import { OpenCodeAdapter } from "./runtimes/opencode/adapter"
import { OpenHandsAdapter } from "./runtimes/openhands/adapter"
import { AesGcmSecretStore } from "./secrets/aes-gcm"
import { GitHubAdapter } from "./vcs/github/adapter"
import { GitLabAdapter } from "./vcs/gitlab/adapter"
import { LocalCloneWorkspaceAdapter } from "./workspaces/local-clone/adapter"

export async function decryptJsonCredentials(
  encrypted: string | null,
): Promise<Record<string, string>> {
  if (!encrypted) return {}
  const key = process.env.ENCRYPTION_KEY
  if (!key || key.length < 16) return {}
  try {
    const raw = await new AesGcmSecretStore(key).decrypt(encrypted)
    return JSON.parse(raw) as Record<string, string>
  } catch {
    return {}
  }
}

export function createRuntimeAdapter(kind: RuntimeKind): AgentRuntimePort {
  if (kind === "opencode") return new OpenCodeAdapter()
  if (kind === "openhands") return new OpenHandsAdapter()
  return new NativeAgentAdapter()
}

export function createVcsAdapter(
  kind: VcsKind,
  token: string,
  apiBaseUrl?: string,
): VcsTrackerPort {
  if (kind === "gitlab") {
    return new GitLabAdapter(token, apiBaseUrl ?? "https://gitlab.com/api/v4")
  }
  return new GitHubAdapter(token, apiBaseUrl ?? "https://api.github.com")
}

export function createObservabilityAdapter(
  config: ObservabilityConfig | null,
): ObservabilityPort {
  if (config && config.kind === ("langfuse" as ObservabilityKind) && config.endpointUrl) {
    return new LangfuseAdapter(config)
  }
  if (config && config.kind === ("otel" as ObservabilityKind) && config.endpointUrl) {
    return new OtelAdapter(config)
  }
  return new NoopObservabilityAdapter()
}

export function createCompositeObservabilityAdapter(
  configs: ReadonlyArray<ObservabilityConfig>,
): ObservabilityPort {
  const sinks = configs
    .map((cfg) => createObservabilityAdapter(cfg))
    .filter((s) => s.kind !== "noop")
  if (sinks.length === 0) return new NoopObservabilityAdapter()
  if (sinks.length === 1) return sinks[0]!
  return new CompositeObservabilityAdapter(sinks)
}

export function createWorkspaceAdapter(rootDir: string): WorkspacePort {
  return new LocalCloneWorkspaceAdapter(rootDir)
}

export function vcsWebBaseUrl(kind: VcsKind, apiBaseUrl?: string | null): string {
  if (kind === "gitlab") {
    const raw = (apiBaseUrl || "https://gitlab.com/api/v4").replace(/\/+$/, "")
    return raw.replace(/\/api\/v4$/, "")
  }
  const raw = (apiBaseUrl || "https://api.github.com").replace(/\/+$/, "")
  if (raw === "https://api.github.com") return "https://github.com"
  return raw.replace(/\/api\/v3$/, "")
}

export function buildRepoCloneUrl(
  kind: VcsKind,
  repoFullName: string,
  apiBaseUrl?: string | null,
): string {
  return `${vcsWebBaseUrl(kind, apiBaseUrl)}/${repoFullName.replace(/^\/+/, "")}.git`
}

export function buildWorkItemUrl(
  kind: VcsKind,
  repoFullName: string,
  ref: string,
  apiBaseUrl?: string | null,
): string {
  const base = `${vcsWebBaseUrl(kind, apiBaseUrl)}/${repoFullName.replace(/^\/+/, "")}`
  return kind === "gitlab" ? `${base}/-/issues/${ref}` : `${base}/issues/${ref}`
}

export function buildChangeRequestUrl(
  kind: VcsKind,
  repoFullName: string,
  prRef: string,
  apiBaseUrl?: string | null,
): string {
  const base = `${vcsWebBaseUrl(kind, apiBaseUrl)}/${repoFullName.replace(/^\/+/, "")}`
  return kind === "gitlab" ? `${base}/-/merge_requests/${prRef}` : `${base}/pull/${prRef}`
}
