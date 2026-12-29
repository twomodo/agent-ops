# ADR 0001: OpenCode as a Pluggable Autonomous Coding Runtime

- **Status:** Accepted
- **Date:** 2026-12-29
- **Issue:** `#8`

## 1. Context

AgentOps is a **vendor-neutral control plane** that manages projects, work queues, agent roles, AI providers/subscriptions, observability, and RBAC inside its own UI and PostgreSQL database. All agent execution engines sit behind `AgentRuntimePort` (`src/core/ports/index.ts`).

The built-in `NativeAgentAdapter` executes single-turn OpenAI-compatible completions (ideal for `planner` issue analysis and lightweight summarization), but autonomous `implement` and `fix` runs require a full coding engine capable of reading files, editing code, running shell commands (`pnpm check`, tests), and iterating until checks pass inside an isolated repository checkout under `/work`.

## 2. Decision

We adopt **OpenCode** (`opencode serve`) as our first pluggable autonomous coding runtime via `OpenCodeAdapter` (`src/adapters/runtimes/opencode/adapter.ts`), under strict **AgentOps-as-Single-Source-of-Truth** rules:

- **Execution Engine Only (No Lock-in):** OpenCode is never mandatory or hardcoded. Operators can run `Native`, `OpenCode`, `OpenHands`, or future runtimes side-by-side and bind each `AgentRole` to any runtime in `/agents`.
- **Optional Compose Profile:** The `opencode` profile in `compose.yaml` (`COMPOSE_PROFILES=opencode`) is purely an optional local convenience sidecar. All runtime adapters (`Native`, `OpenCode`, `OpenHands`) remain active inside `web` and `worker` regardless of which compose profiles are enabled, and AgentOps can equally connect to an external OpenCode instance.
- **Centralized LLM & Prompt Control (Single Source of Truth):**
  - OpenCode MUST NOT rely on static per-repo agent prompt files or unmanaged direct LLM credentials.
  - All LLM gateways/providers (LiteLLM, OpenRouter, Ollama, subscriptions) are configured and encrypted exclusively in AgentOps (`/providers`, `providers` table).
  - When a role executes, `worker` resolves the role's configured `provider` and `systemPrompt` from PostgreSQL and injects them per session through `AgentRuntimePort.startSession({ role, model, provider })`.
  - `OpenCodeAdapter` verifies the requested `providerId/modelId` is offered before starting a session and aborts immediately on any silent model fallback.
- **Event Streaming:** `OpenCodeAdapter.streamEvents()` normalizes assistant messages, tool calls (`tool_use`/`tool`), tool results (`tool_result`), token usage, and `idle`/error transitions into `NormalizedAgentEvent` for both the Live Run Inspector (`/runs/[id]`) and **Langfuse v4 OTLP** tracing.
- **12-Factor Compliance:** Neither `web` nor `worker` mounts `/var/run/docker.sock` or hardcodes OpenCode hostnames; runtime endpoint URLs and credentials are stored encrypted in PostgreSQL (`runtimes` table).

## 3. Alternatives Considered

- **OpenHands (`OpenHandsAdapter`):** Strong containerized sandbox isolation, but heavier resource footprint for a single-server Coolify deployment. Remains supported as a first-class pluggable runtime via `AgentRuntimePort`.
- **Extending `NativeAgentAdapter` with bespoke file/shell tools:** Avoids an extra container, but duplicates battle-tested coding harness capabilities (context compaction, AST/ripgrep search, multi-step edit recovery) already maintained by OpenCode and OpenHands.
- **Host-only OpenCode Desktop service:** Works on a single macOS laptop, but breaks 12-Factor portability across Coolify, Dokploy, and Kubernetes.

## 4. Consequences

- **Positive:** Immediate autonomous file-editing, shell verification (`pnpm check`), and real MR creation while keeping 100% of LLM provider credentials, routing, and system prompts governed inside AgentOps.
- **Trade-off:** In `shared` workspace mode, `agent-ops-worker` and `opencode-runner` must mount the same `/work` volume path so clones prepared by `LocalCloneWorkspaceAdapter` are directly visible to OpenCode.
- **Follow-up:** Provision `opencode-runner` alongside `agent-ops-worker` on Coolify (configured to route through AgentOps's LiteLLM gateway) when ready to run autonomous coding issues in production, and register it in `/providers` (`kind: opencode`).
