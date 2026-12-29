# AgentOps Architecture & Design Specification

This document defines the target architecture for **AgentOps**: a self-hosted, vendor-neutral control plane for orchestrating autonomous coding agents across multiple repositories and product development workflows.

AgentOps is designed to be **dogfooded** — it must be able to orchestrate the development of its own repository using the same issue, PR, review, and governance flows it manages for other projects.

---

## 1. Architectural Principles

1. **Hexagonal Architecture (Ports & Adapters)**
   - The domain core (`src/core`) contains pure TypeScript business logic, domain entities, policies, and port interfaces.
   - `src/core` has **zero** imports from Next.js, Drizzle/ORM, HTTP servers, Docker, OpenCode, GitHub, or any external SDK.
   - Every external system (agent runtimes, AI gateways/subscriptions, Git/issue trackers, tunnels, workspaces, auth, persistence, event buses) is an interchangeable adapter in `src/adapters`.
2. **Zero Vendor Lock-in**
   - No single coding agent runtime (OpenCode, OpenHands, Claude Code CLI, Codex CLI, ACP, or a native custom agent) is baked into the core.
   - No single LLM provider or billing model is assumed: both API/Gateway providers (LiteLLM, OpenRouter, direct APIs, Ollama) and OAuth/Subscription runtimes (Claude Pro/Max, ChatGPT Plus/Pro) are first-class citizens.
   - No single tunnel/ingress provider is assumed: Cloudflare Tunnel, ngrok, Tailscale Funnel, or direct reverse-proxy ingress (Coolify/Dokploy/Traefik/Kubernetes Ingress) are all pluggable.
3. **12-Factor & Deployment-Agnostic**
   - Application code never inspects or depends on Docker, `/var/run/docker.sock`, host paths, or platform-specific container hostnames.
   - The exact same OCI container image runs identically on local Docker Compose, Coolify, Dokploy, or Kubernetes.
   - Configuration comes strictly from standard environment variables (`DATABASE_URL`, `ENCRYPTION_KEY`, `APP_URL`, etc.) and database-stored settings managed via the UI.
4. **PostgreSQL as the Single Operational Backbone**
   - Multi-replica safe from day one (no SQLite file locking across pods/containers).
   - Provides relational state, transactional job queueing (`SELECT ... FOR UPDATE SKIP LOCKED`), and real-time pub/sub (`LISTEN/NOTIFY`) for live UI streaming without requiring Redis on day one.
5. **Multi-User & Enterprise Auth Ready**
   - Multi-tenant schema (`organizations`, `users`, `memberships`, `audit_logs`) from day one.
   - Pluggable authentication (`AuthPort`) supporting local admin bootstrap immediately and Generic OIDC / SSO (Keycloak, Authentik, Google Workspace, GitHub, Okta, Entra ID) without schema or domain rewrites.
6. **Human-in-the-Loop Safety**
   - Agents never push directly to protected branches (`main`).
   - Explicit fallback policies: never silently downgrade a model when a subscription or provider is unavailable.
   - Live visibility and immediate operator controls (`Interrupt`, `Wrap-up`, `Retry`, `Salvage PR`, `Approve`).

---

## 2. System Topology & Hexagonal Boundaries

```text
                  ┌──────────────────────────────────────────┐
                  │         Driving Adapters (Inbound)       │
                  │  • Next.js App Router (UI + REST + SSE)  │
                  │  • Webhook Ingress (/api/webhooks/:vcs)  │
                  │  • Worker Scheduler (catch-up passes)    │
                  │  • CLI (dry-run, salvage, migrate)       │
                  └────────────────────┬─────────────────────┘
                                       ▼
          ┌──────────────────────────────────────────────────────────┐
          │                DOMAIN CORE (src/core)                    │
          │  Entities: Organization, Project, AgentRole, WorkItem,   │
          │            ChangeRequest, Run, NormalizedEvent, Secret   │
          │  Policies: JobPriority, DependencyGraph, ReviewLimit,    │
          │            ConcurrencyLimit, FallbackPolicy              │
          │  UseCases: DispatchPass, ExecuteRun, ReviewChange,       │
          │            InterruptRun, WrapUpRun, SalvageRun           │
          └─┬────────┬─────────┬──────────┬──────────┬─────────┬─────┘
            ▼        ▼         ▼          ▼          ▼         ▼
       ┌─────────┬────────┬─────────┬──────────┬─────────┬──────────┐
       │ Agent   │  VCS & │ Model & │ Workspace│ Ingress │ Storage, │
       │ Runtime │ Tracker│ Gateway │ Isolation│ Tunnel  │ Queue &  │
       │  Port   │  Port  │  Port   │   Port   │  Port   │ Telemetry│
       └────┬────┴───┬────┴────┬────┴────┬─────┴────┬────┴────┬─────┘
            ▼        ▼         ▼         ▼          ▼         ▼
        OpenCode   GitHub   LiteLLM   GitClone  Cloudflare  Postgres
        OpenHands  GitLab   OpenRouter Worktree   ngrok     PG Notify
        ClaudeCLI  Linear   ClaudeSub  RemoteAPI  Tailscale Langfuse
        CodexCLI   Gitea    OpenAISub  Container  DirectURL OpenTel
        ACP/Native          Ollama                          (+Redis)
```

### Runtime Processes (Single OCI Image, Two Entrypoints)

| Process | Entrypoint | Responsibility |
| :--- | :--- | :--- |
| **`web`** | `next start` | Web UI (Mission Control, Settings, Role Studio, Auth), REST APIs, Webhook ingestion, SSE live event streaming. Stateless and horizontally scalable. |
| **`worker`** | `node dist/worker/index.js` | Long-running orchestrator: consumes job queue, runs periodic catch-up passes, manages workspaces, invokes `AgentRuntimePort`, normalizes and publishes live `RunEvent`s, performs git commit/push/PR operations. |

Both `web` and `worker` share the exact same `src/core` and `src/adapters` TypeScript code.

---

## 3. Repository Structure (Next.js + TypeScript)

```text
agent-ops/
├── AGENTS.md                        # Universal AI coding agent rules (single source of truth)
├── CLAUDE.md                        # Thin pointer to AGENTS.md
├── docs/
│   ├── architecture.md              # This specification
│   ├── development-process.md       # Issue/PR/Label/ADR workflow & dogfooding guide
│   ├── dokploy.md                   # Legacy / platform-specific notes
│   └── adr/                         # Architecture Decision Records (0001-*.md)
├── .github/
│   ├── ISSUE_TEMPLATE/task.md       # Standardized issue template
│   └── pull_request_template.md     # Standardized PR template
├── messages/                        # i18n translation files (en.json canonical default, fa.json, ...)
├── src/
│   ├── core/                        # PURE DOMAIN — zero framework/SDK imports
│   │   ├── domain/                  # Entities, value objects, normalized events, errors
│   │   ├── policies/                # Priority sorting, dependency checks, fallback rules
│   │   ├── ports/                   # TypeScript interfaces for all driven & driving ports
│   │   └── use-cases/               # Application orchestration logic
│   ├── adapters/                    # Pluggable implementations of core ports
│   │   ├── runtimes/                # opencode/, openhands/, claude-cli/, codex-cli/, acp/, native/
│   │   ├── vcs/                     # github/ (Octokit / GitHub App), gitlab/, linear/
│   │   ├── providers/               # litellm/, openrouter/, anthropic-sub/, openai-sub/, ollama/
│   │   ├── workspaces/              # local-clone/, git-worktree/, remote-managed/
│   │   ├── tunnels/                 # cloudflare/, ngrok/, tailscale/, direct/
│   │   ├── persistence/             # postgres/ (Drizzle schema, migrations, repositories)
│   │   ├── events/                  # postgres-notify/, memory/ (for tests), redis/
│   │   ├── queue/                   # postgres-queue/ (SKIP LOCKED)
│   │   ├── secrets/                 # aes-gcm-db/ (encrypted at rest via ENCRYPTION_KEY)
│   │   ├── observability/           # langfuse/, otel/, composite/, noop/
│   │   └── auth/                    # better-auth/ (local + OIDC/SSO)
│   ├── app/                         # Next.js App Router (UI + API routes + SSE)
│   │   ├── (dashboard)/             # Mission Control, Projects, Agents, Providers, Tunnels, Settings
│   │   ├── api/
│   │   │   ├── auth/[...all]/       # Auth / OIDC callbacks
│   │   │   ├── webhooks/[provider]/ # Inbound VCS webhooks
│   │   │   ├── events/              # SSE live stream endpoint
│   │   │   └── v1/                  # Versioned control plane REST API
│   ├── worker/                      # Standalone orchestrator process
│   └── cli/                         # Operator CLI (dry-run, salvage, bootstrap)
├── compose.yaml                     # Turnkey Docker Compose with modular profiles
├── Dockerfile                       # Multi-stage OCI image (web + worker)
└── package.json
```

---

## 4. Core Port Contracts

All adapters implement strictly typed interfaces in `src/core/ports/`.

### 4.1 `AgentRuntimePort` (Eliminates OpenCode Lock-in)

```ts
export type NormalizedAgentEvent =
  | { type: "status"; status: "starting" | "thinking" | "running" | "idle" | "wrapping_up"; at: string }
  | { type: "message"; role: "assistant" | "system"; text: string; model?: string; at: string }
  | { type: "tool_call"; tool: string; summary: string; input?: unknown; at: string }
  | { type: "tool_result"; tool: string; ok: boolean; summary: string; at: string }
  | { type: "file_changed"; path: string; change: "created" | "modified" | "deleted"; at: string }
  | { type: "usage"; inputTokens?: number; outputTokens?: number; costUsd?: number; at: string }
  | { type: "error"; message: string; recoverable: boolean; at: string }

export interface AgentRuntimePort {
  readonly kind: "opencode" | "openhands" | "claude-cli" | "codex-cli" | "acp" | "native"
  checkHealth(config: RuntimeConfig): Promise<{ ok: boolean; details?: string }>
  listModels(config: RuntimeConfig): Promise<Array<{ providerId: string; modelId: string; available: boolean }>>
  syncRole?(config: RuntimeConfig, role: AgentRole): Promise<void>

  startSession(req: {
    runtimeConfig: RuntimeConfig
    role: AgentRole
    model: { providerId: string; modelId: string }
    workspacePath: string
    title: string
    prompt: string
    timeoutMs: number
  }): Promise<{ sessionId: string }>

  streamEvents(runtimeConfig: RuntimeConfig, sessionId: string): AsyncIterable<NormalizedAgentEvent>
  sendMessage(runtimeConfig: RuntimeConfig, sessionId: string, text: string): Promise<void>
  interrupt(runtimeConfig: RuntimeConfig, sessionId: string): Promise<void>
}
```

* **OpenCode Adapter:** Talks HTTP to an OpenCode server, checks `/api/model`, enforces no silent fallback, and translates session messages into `NormalizedAgentEvent`.
* **OpenHands Adapter:** Talks to the OpenHands REST/WebSocket API and maps OpenHands actions/observations to `NormalizedAgentEvent`.
* **CLI Adapters (`claude-cli`, `codex-cli`):** Spawns the CLI with structured JSON streaming (`--output-format stream-json`), scoped permissions, and workspace cwd.
* **Native Agent Adapter:** Runs an in-process tool-calling loop directly against any `ModelProviderPort` (LiteLLM, OpenRouter, Ollama, direct APIs).

### 4.2 `VcsTrackerPort`

```ts
export interface VcsTrackerPort {
  readonly kind: "github" | "gitlab" | "gitea" | "linear"
  verifyWebhook(headers: Record<string, string>, rawBody: Buffer, secret: string): boolean
  parseWebhook(headers: Record<string, string>, payload: unknown): WebhookSignal | null
  listOpenWorkItems(project: Project, labels?: string[]): Promise<WorkItem[]>
  listOpenChangeRequests(project: Project): Promise<ChangeRequest[]>
  getWorkItem(project: Project, ref: string): Promise<WorkItem>
  setLabels(project: Project, target: TargetRef, add: string[], remove: string[]): Promise<void>
  postComment(project: Project, target: TargetRef, body: string): Promise<void>
  createChangeRequest(project: Project, input: CreateChangeRequestInput): Promise<ChangeRequest>
}
```

### 4.3 `IngressTunnelPort`

```ts
export interface IngressTunnelPort {
  readonly kind: "cloudflare" | "ngrok" | "tailscale" | "direct"
  validateConfig(config: TunnelConfig): Promise<{ ok: boolean; error?: string }>
  getPublicBaseUrl(config: TunnelConfig): Promise<string | null>
  checkHealth(config: TunnelConfig): Promise<{ ok: boolean; publicUrl?: string; details?: string }>
}
```

* When deployed behind Coolify/Dokploy/Kubernetes Ingress with a public domain, `DirectIngressAdapter` simply uses `APP_URL` with zero tunnel container overhead.
* When running locally or on a private server without public ports, `CloudflareTunnelAdapter`, `NgrokAdapter`, or `TailscaleFunnelAdapter` supplies the webhook ingress URL.

### 4.4 `ModelProviderPort` & Subscription Management

Supports two auth modes unified in the UI:
* **API / Gateway Mode:** `baseUrl`, encrypted `apiKey`, model catalog discovery, optional budget/spend cap (e.g., LiteLLM virtual keys, OpenRouter, Ollama).
* **Subscription / OAuth Mode:** External auth status check, OAuth/device-flow trigger or token paste (e.g., `CLAUDE_CODE_OAUTH_TOKEN`, Codex OAuth), live health indicator (`connected` / `expired` / `rate_limited`), and explicit **Fallback Policy** (`fail_fast` vs `fallback_to_provider_id`).

### 4.5 `ObservabilityPort` (Monitoring, Tracing & Langfuse)

```ts
export interface TraceContext {
  traceId: string
  runId: string
  organizationId: string
  projectSlug: string
  agentRole: string
  runtimeKind: string
  workItemRef?: string
}

export interface ObservabilityPort {
  readonly kind: "langfuse" | "otel" | "composite" | "noop"
  checkHealth(config: ObservabilityConfig): Promise<{ ok: boolean; details?: string }>
  startRunTrace(ctx: TraceContext, metadata?: Record<string, unknown>): Promise<{ externalUrl?: string }>
  recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void>
  recordScore(ctx: TraceContext, score: { name: string; value: number | string; comment?: string }): Promise<void>
  endRunTrace(ctx: TraceContext, outcome: { status: string; error?: string; durationMs: number }): Promise<void>
}
```

* **Langfuse Adapter (`langfuse/`):** Maps each AgentOps `Run` to a Langfuse v4 **Trace** via native OTLP JSON (`POST /api/public/otel/v1/traces` with 32-hex OTel `traceId`, tagged by org, project, role, runtime, and issue/PR), LLM steps/usage to **Generations** (`gen_ai.request.model`, `gen_ai.usage.*`), tool calls to child **Spans**, and reviewer verdicts (`approved` / `changes_requested` / `failed`) to Langfuse **Scores** (`POST /api/public/scores`). Supports both self-hosted Langfuse v4+ and Langfuse Cloud.
* **OpenTelemetry Adapter (`otel/`):** Exports standard OTLP traces and metrics to Grafana Tempo, Jaeger, Prometheus, SigNoz, or Datadog.
* **Composite Adapter (`composite/`):** Fans out telemetry to multiple sinks simultaneously (e.g., Langfuse for LLM/agent traces + OTLP for infrastructure metrics).
* **Privacy & Secret Redaction:** All telemetry payloads pass through a redaction filter before leaving `worker`/`web` so credentials and tokens are never exported.

### 4.6 Supporting Ports

* **`WorkspacePort`:** `prepareClone`, `prepareBranch`, `commitAndPush` (hard-blocks `main`), `discard`, `diffSummary`.
* **`EventBusPort`:** `publish(channel, event)` and `subscribe(channel)` (Postgres `LISTEN/NOTIFY` default; Redis optional).
* **`JobQueuePort`:** `enqueue`, `claimNext`, `heartbeat`, `complete`, `fail` (Postgres `SKIP LOCKED` default).
* **`SecretStorePort`:** AES-256-GCM encryption/decryption using `ENCRYPTION_KEY`, never returning plaintext secrets in API list responses.
* **`AuthPort`:** Session resolution, RBAC checks (`owner | admin | member | viewer`), OIDC/SSO provider registration.

---

## 5. PostgreSQL Database Schema (Multi-Tenant from Day One)

Managed via **Drizzle ORM** with versioned SQL migrations (`drizzle/`).

### Identity & Governance
* `users` (`id`, `email`, `name`, `avatar_url`, `locale` [default `'en'`], `created_at`)
* `organizations` (`id`, `slug`, `name`, `created_at`)
* `memberships` (`id`, `organization_id`, `user_id`, `role`, `created_at`)
* `sso_providers` (`id`, `organization_id`, `kind` [`oidc` | `oauth2`], `issuer_url`, `client_id`, `client_secret_enc`, `enabled`)
* `audit_logs` (`id`, `organization_id`, `actor_user_id`, `action`, `target_type`, `target_id`, `metadata_json`, `created_at`)

### Infrastructure & Integrations
* `providers` (`id`, `organization_id`, `name`, `kind` [`litellm` | `openrouter` | `anthropic_api` | `openai_api` | `claude_sub` | `openai_sub` | `ollama`], `base_url`, `credentials_enc`, `config_json`, `status`, `last_checked_at`)
* `runtimes` (`id`, `organization_id`, `name`, `kind` [`opencode` | `openhands` | `claude_cli` | `codex_cli` | `acp` | `native`], `endpoint_url`, `credentials_enc`, `workspace_mode` [`shared` | `remote`], `config_json`, `enabled`)
* `tunnels` (`id`, `organization_id`, `name`, `kind` [`direct` | `cloudflare` | `ngrok` | `tailscale`], `public_url`, `config_enc`, `enabled`)
* `vcs_connections` (`id`, `organization_id`, `name`, `kind` [`github_app` | `github_pat` | `gitlab` | `linear`], `credentials_enc`, `webhook_secret_enc`, `config_json`)
* `observability_sinks` (`id`, `organization_id`, `name`, `kind` [`langfuse` | `otel`], `endpoint_url`, `credentials_enc`, `config_json`, `enabled`)

### Projects, Roles & Workflows
* `projects` (`id`, `organization_id`, `vcs_connection_id`, `slug`, `repo_full_name`, `default_branch`, `max_concurrent_jobs`, `max_review_rounds`, `timeout_minutes`, `workflow_config_json`, `enabled`)
* `agent_roles` (`id`, `organization_id`, `project_id` [nullable = org-wide], `slug`, `name`, `runtime_id`, `provider_id`, `model_id`, `fallback_provider_id`, `fallback_model_id`, `system_prompt`, `permissions_json`, `triggers_json`, `enabled`)

### Execution & Live Observability
* `runs` (`id`, `organization_id`, `project_id`, `agent_role_id`, `runtime_id`, `kind` [`implement` | `fix` | `review` | `plan` | `custom`], `work_item_ref`, `pr_ref`, `external_session_id`, `trace_url`, `workspace_path`, `status` [`queued` | `running` | `wrapping_up` | `succeeded` | `failed` | `interrupted` | `salvaged`], `verdict`, `error_message`, `started_at`, `finished_at`)
* `run_events` (`id`, `run_id`, `seq`, `type`, `payload_json`, `created_at`)
* `job_queue` (`id`, `organization_id`, `project_id`, `kind`, `dedupe_key`, `payload_json`, `status`, `locked_by`, `locked_until`, `attempts`, `run_after`, `created_at`)

---

## 6. Next.js Live UI & Control Plane

Built with **Next.js App Router, React, TypeScript, Tailwind CSS, and `next-intl` (i18n + LTR/RTL)**:

* **Internationalization (i18n) by Default:**
  - Canonical default locale is **English (`en`)**; all UI copy lives in structured translation files (`messages/en.json`, `messages/fa.json`, etc.) — never hardcode user-facing strings in components.
  - Automatic `dir="ltr"` / `dir="rtl"` handling per locale and Tailwind logical spacing/alignment utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, `text-end`) so RTL and LTR languages work seamlessly.
  - Locale preference is stored per user (`users.locale`) with cookie/browser fallback.

1. **Live Mission Control (Paperclip-style):**
   - Real-time grid of active runs across all projects powered by SSE (`/api/events`).
   - Live activity feed per agent: current phase, tool calls, edited files, model in use, elapsed time, and token/cost telemetry.
   - Instant operator actions: **Send Steering Message**, **Wrap-up Now**, **Interrupt**, **Salvage PR**, **Retry**, plus a direct **Open in Langfuse** trace link when enabled.
2. **Projects & Work Queue:**
   - Multi-repo overview, open issues/PRs synced from `VcsTrackerPort`, dependency graph indicators (`Depends on`), manual `Dry-run` preview, and `Trigger Pass`.
3. **Agents & Roles Studio:**
   - Create and edit roles (`planner`, `coder`, `reviewer`, `architect`, `qa`) with runtime selection, model + fallback picker, permission toggles (e.g., read-only, no git push), system prompt editor, and label-to-role workflow rules.
4. **Providers & Runtimes Hub:**
   - Configure AI Gateways (LiteLLM, OpenRouter, Ollama) and Subscription logins (Claude Code, ChatGPT/Codex) with one-click health checks and live model discovery.
   - Connect and test agent runtimes (OpenCode, OpenHands, CLI, Native).
5. **Ingress & Tunnels:**
   - Select active ingress adapter (Direct URL, Cloudflare, ngrok, Tailscale), verify webhook reachability, and auto-register/check repository webhooks.
6. **Monitoring & Observability:**
   - Built-in operational metrics (success rate, review rounds, latency, token/cost breakdown by project, role, and provider).
   - Connect and test external sinks (self-hosted or cloud **Langfuse**, **OpenTelemetry/OTLP**) with redaction/sampling toggles.
7. **Organization, Users & SSO:**
   - User/membership management, RBAC roles, OIDC/SSO configuration, and audit log viewer.

---

## 7. Turnkey Docker Compose & Portability

A single root `compose.yaml` provides a zero-friction startup while keeping every integration optional via **Docker Compose Profiles**:

```yaml
# Core services (always started):
#   postgres, web (Next.js UI + API), worker (orchestrator)
#
# Optional adapter profiles (enable via COMPOSE_PROFILES in .env):
#   opencode           -> OpenCode agent runner
#   openhands          -> OpenHands agent runtime
#   litellm            -> LiteLLM AI Gateway
#   langfuse           -> Self-hosted Langfuse LLM observability stack
#   tunnel-cloudflare  -> cloudflared webhook tunnel
#   tunnel-ngrok       -> ngrok webhook tunnel
#   tunnel-tailscale   -> Tailscale private tailnet ingress
```

* **Local Mac/Linux:** `COMPOSE_PROFILES=opencode,tunnel-cloudflare docker compose up -d` → open `http://localhost:3000` → configure projects/providers in UI.
* **Coolify / Dokploy:** Deploy the same single OCI image (`Dockerfile`) as two services controlled by `AGENTOPS_ROLE=web` (default, HTTP `:3000` + `GET /api/health`) and `AGENTOPS_ROLE=worker` (background orchestrator with persistent `/work` volume), connected to a shared PostgreSQL database (`DATABASE_URL`).
* **Kubernetes:** Deploy the exact same `web` and `worker` OCI image as two `Deployment`s pointing to managed Postgres (`DATABASE_URL`), with zero code changes.

---

## 8. Implementation Roadmap

| Phase | Scope | Exit Criteria |
| :--- | :--- | :--- |
| **Phase 0: Governance & Blueprint** | `docs/architecture.md`, `docs/development-process.md`, `AGENTS.md`, `CLAUDE.md`, GitHub issue/PR templates. | All AI-native development standards and architectural boundaries are documented and agreed upon. |
| **Phase 1: Core + Postgres Foundation** | Scaffold Next.js (App Router + TS), Drizzle + Postgres schema/migrations, `src/core` (entities, policies, ports), `worker` skeleton, turnkey `compose.yaml`. | `pnpm check` & unit tests pass; `docker compose up` boots `postgres`, `web`, and `worker` with `/api/health`. |
| **Phase 2: Parity Adapters (V1 Parity)** | Implement `GitHubAdapter`, `OpenCodeAdapter`, `LocalCloneWorkspaceAdapter`, `CloudflareTunnelAdapter`, `DirectIngressAdapter`, `PostgresQueueAdapter`, `PostgresNotifyEventBus`. | Full feature parity with legacy `dispatcher/` across multiple projects, verified with tests and dogfooding on `agent-ops`. |
| **Phase 3: Live Mission Control UI** | Auth bootstrap (Better Auth + OIDC schema), SSE live event stream, Mission Control dashboard, Projects view, and `Interrupt / Wrap-up / Salvage` controls. | Live agent activity streams in the browser in real time with working operator controls. |
| **Phase 4: Role Studio, Providers & Monitoring** | UI for dynamic `agent_roles`, `providers` (LiteLLM, OpenRouter, Claude/OpenAI subscriptions), fallback policies, `tunnels`, and `ObservabilityPort` (`LangfuseAdapter` + `OtelAdapter`). | New projects, roles, providers, and Langfuse/OTLP tracing can be configured entirely from the UI without editing files or restarting containers. |
| **Phase 5: Multi-Runtime & Enterprise SSO** | Add `OpenHandsAdapter`, `ClaudeCliAdapter` / `NativeAgentAdapter`, `NgrokAdapter`, and full OIDC/SSO UI + multi-user RBAC & audit logs. | Multiple runtimes operate side-by-side on different projects under multi-user OIDC authentication. |
