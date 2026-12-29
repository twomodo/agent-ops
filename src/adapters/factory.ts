import type { ObservabilityKind, RuntimeKind, VcsKind } from "@/core/domain/types"
import type {
  AgentRuntimePort,
  ObservabilityConfig,
  ObservabilityPort,
  VcsTrackerPort,
} from "@/core/ports"
import { LangfuseAdapter } from "./observability/langfuse"
import { NoopObservabilityAdapter } from "./observability/noop"
import { NativeAgentAdapter } from "./runtimes/native/adapter"
import { OpenCodeAdapter } from "./runtimes/opencode/adapter"
import { OpenHandsAdapter } from "./runtimes/openhands/adapter"
import { AesGcmSecretStore } from "./secrets/aes-gcm"
import { GitHubAdapter } from "./vcs/github/adapter"
import { GitLabAdapter } from "./vcs/gitlab/adapter"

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
  return new NoopObservabilityAdapter()
}
