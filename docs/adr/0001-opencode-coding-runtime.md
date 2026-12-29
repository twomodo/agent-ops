# ADR 0001: OpenCode as Primary Autonomous Coding Runtime

- **Status:** Accepted
- **Date:** 2026-12-29
- **Issue:** `#8`

## 1. Context

AgentOps supports pluggable agent runtimes through `AgentRuntimePort` (`src/core/ports/index.ts`). The built-in `NativeAgentAdapter` executes single-turn OpenAI-compatible completions (ideal for `planner` issue analysis and lightweight summarization), but autonomous `implement` and `fix` runs require a full coding runtime capable of reading files, editing code, running shell commands (`pnpm check`, tests), and iterating until checks pass inside an isolated repository checkout under `/work`.

## 2. Decision

We adopt **OpenCode** (`opencode serve`) as the primary coding runtime alongside AgentOps, connected through `OpenCodeAdapter` (`src/adapters/runtimes/opencode/adapter.ts`):

- **Topology:** Run `opencode-runner` (built from `runner/Dockerfile`) as a sibling service/container sharing the persistent `/work` volume with `agent-ops-worker` (on local Docker Compose via `COMPOSE_PROFILES=opencode`, on Coolify as a companion service sharing the `/work` mount, or as a sidecar container in a Kubernetes Pod).
- **Model Routing:** OpenCode connects either to **LiteLLM** (OpenAI-compatible gateway) or directly to owner subscriptions (`CLAUDE_CODE_OAUTH_TOKEN` / OAuth). `OpenCodeAdapter` verifies the requested `providerId/modelId` is offered before starting a session and aborts immediately on any silent model fallback.
- **Event Streaming:** `OpenCodeAdapter.streamEvents()` normalizes assistant messages, tool calls (`tool_use`/`tool`), tool results (`tool_result`), token usage, and `idle`/error transitions into `NormalizedAgentEvent` for both the Live Run Inspector (`/runs/[id]`) and **Langfuse v4 OTLP** tracing.
- **12-Factor Compliance:** Neither `web` nor `worker` mounts `/var/run/docker.sock` or hardcodes OpenCode hostnames; the endpoint URL and password are stored encrypted in PostgreSQL (`runtimes` table) via the `/providers` UI.

## 3. Alternatives Considered

- **OpenHands (`OpenHandsAdapter`):** Strong containerized sandbox isolation, but heavier resource footprint for a single-server Coolify deployment. Remains supported as a first-class pluggable runtime via `AgentRuntimePort`.
- **Extending `NativeAgentAdapter` with bespoke file/shell tools:** Avoids an extra container, but duplicates battle-tested coding harness capabilities (context compaction, AST/ripgrep search, multi-step edit recovery) already maintained by OpenCode and OpenHands.
- **Host-only OpenCode Desktop service:** Works on a single macOS laptop, but breaks 12-Factor portability across Coolify, Dokploy, and Kubernetes.

## 4. Consequences

- **Positive:** Immediate autonomous file-editing, shell verification (`pnpm check`), and real MR creation with zero vendor lock-in.
- **Trade-off:** In `shared` workspace mode, `agent-ops-worker` and `opencode-runner` must mount the same `/work` volume path so clones prepared by `LocalCloneWorkspaceAdapter` are directly visible to OpenCode.
- **Follow-up:** Provision `opencode-runner` alongside `agent-ops-worker` on Coolify when ready to run autonomous coding issues in production, and register it in `/providers` (`kind: opencode`).
