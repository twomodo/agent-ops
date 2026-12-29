# AgentOps

**Vendor-neutral, self-hosted control plane for autonomous coding agents.**

AgentOps orchestrates software engineering workflows across **GitLab** and **GitHub** repositories using pluggable agent runtimes (**OpenCode**, **OpenHands**, **Claude CLI**, **Codex CLI**, **ACP**, and **Native OpenAI-compatible**), AI gateways & subscriptions (**LiteLLM**, **OpenRouter**, **Anthropic**, **OpenAI**, **Ollama**), enterprise **OIDC/SSO** (**Keycloak**, **Authentik**, **Okta**), and real-time observability (**Langfuse v4 OTLP**, **OpenTelemetry**).

Built on **Next.js (App Router) + TypeScript + PostgreSQL (Drizzle ORM) + shadcn/ui + Tailwind CSS v4 + `next-intl` (EN/FA with automatic LTR/RTL)** following strict **Hexagonal Architecture (Ports & Adapters)** and **12-Factor** deployment portability.

---

## Architecture

```
GitLab / GitHub Webhooks ──▶ Ingress (Direct URL / Cloudflare / ngrok / Tailscale)
                                    │
                                    ▼
                    ┌───────────────────────────────────┐
                    │  AgentOps Web (Next.js App Router)│
                    │  • Live Mission Control (SSE)     │
                    │  • Live Run Inspector (Markdown)  │
                    │  • Projects / Roles / Providers   │
                    │  • Keycloak / OIDC + PKCE Auth    │
                    └───────────────┬───────────────────┘
                                    │ PostgreSQL (Drizzle)
                                    │ job_queue (SKIP LOCKED) + LISTEN/NOTIFY
                                    ▼
                    ┌───────────────────────────────────┐
                    │  AgentOps Worker (AGENTOPS_ROLE)  │
                    │  • Pure Core Use-Cases            │
                    │  • AgentRuntimePort               │
                    │  • VcsTrackerPort (GitLab/GitHub) │
                    │  • ObservabilityPort (Langfuse v4)│
                    └───────────────────────────────────┘
```

### Hexagonal Layer Boundaries (Enforced by `pnpm check:arch`)

- `src/core/` — Pure domain entities, dispatch policies, port interfaces, and use-cases. Zero framework, DB, or vendor SDK imports.
- `src/adapters/` — Concrete implementations of `src/core/ports/` (PostgreSQL/Drizzle, AES-256-GCM SecretStore, Keycloak OIDC, GitLab, GitHub, OpenCode, OpenHands, Native, Langfuse v4 OTLP, Cloudflare/ngrok/Direct ingress).
- `src/app/` & `src/components/` — Thin Next.js App Router UI and Route Handlers with full EN/FA i18n (`messages/en.json`, `messages/fa.json`).
- `src/worker/` — Standalone autonomous orchestrator loop claiming jobs from PostgreSQL.

See [docs/architecture.md](docs/architecture.md), [docs/development-process.md](docs/development-process.md), and [AGENTS.md](AGENTS.md) for full engineering standards.

---

## Quickstart (Local Docker Compose)

1. Copy the example environment file and set a 32+ character `ENCRYPTION_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL, Web Control Plane (`http://localhost:3000`), and Autonomous Worker:
   ```bash
   docker compose up -d --build
   ```
3. Verify health:
   ```bash
   curl http://localhost:3000/api/health
   ```
4. Open `http://localhost:3000` and configure your Integrations directly in the UI:
   - **Providers & Runtimes (`/providers`)**: Add LiteLLM / OpenRouter / OpenCode / OpenHands / Native runtime and click **Test**.
   - **Agent Roles (`/agents`)**: Define roles (`planner`, `coder`, `reviewer`) with models, fallback policies, system prompts, and label triggers.
   - **Monitoring (`/monitoring`)**: Connect Langfuse v4 (OTLP) and click **Test**.
   - **Projects (`/projects`)**: Register your GitLab or GitHub repository, click **Test**, **Register Webhook**, and **Trigger Pass**.

Optional adapter sidecars can be enabled via Docker Compose profiles:
```bash
COMPOSE_PROFILES=opencode,tunnel-cloudflare docker compose up -d
```

---

## 12-Factor Production Deployment (Coolify, Dokploy, Kubernetes)

AgentOps ships as a **single multi-stage OCI image** (`Dockerfile`) with zero dependency on `/var/run/docker.sock`. Run the same image as two services controlled by `AGENTOPS_ROLE`:

| Service | `AGENTOPS_ROLE` | Port / Healthcheck | Notes |
| :--- | :--- | :--- | :--- |
| **Web Control Plane** | `web` (default) | `:3000` (`GET /api/health`) | Set `AUTO_MIGRATE=true` to apply Drizzle migrations automatically on boot. |
| **Autonomous Worker** | `worker` | None (background loop) | Shares the same `DATABASE_URL` and `ENCRYPTION_KEY`. Mount persistent storage at `/work`. |

### Core Environment Variables

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string shared by `web` and `worker`. |
| `ENCRYPTION_KEY` | 32+ character key for AES-256-GCM encryption of stored credentials. |
| `APP_URL` | Public HTTPS URL of the control plane (used for OIDC redirects and auto-registered webhooks). |
| `AGENTOPS_ROLE` | `web` (default) or `worker`. |
| `AUTO_MIGRATE` | `true` on `web` to run Drizzle migrations on container startup. |
| `AUTH_REQUIRED` | `true` in production to enforce OIDC/SSO login; `false` for local dev or ephemeral previews. |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Keycloak / Authentik / Okta OIDC + PKCE configuration (also configurable in `/settings`). |
| `WORK_DIR`, `WORKER_POLL_INTERVAL_MS`, `WORKER_LEASE_SECONDS` | Optional worker tuning (`WORK_DIR=/work`, poll `5000ms`, lease `300s`). |

---

## Supported Integrations

| Category | Adapters |
| :--- | :--- |
| **Git & Issue Trackers** | GitLab (SaaS & Self-Hosted, one-click auto-webhook), GitHub |
| **Agent Runtimes** | OpenCode, OpenHands, Native (OpenAI-compatible / LiteLLM), plus pluggable `AgentRuntimePort` |
| **AI Gateways & Models** | LiteLLM, OpenRouter, Anthropic API, OpenAI API, Claude/OpenAI subscriptions, Ollama |
| **Observability** | Langfuse v4 (native OTLP `/api/public/otel/v1/traces` + `/api/public/scores`), Noop (with automatic secret redaction) |
| **Ingress / Tunnels** | Direct URL (Coolify/Dokploy/K8s), Cloudflare Tunnel, ngrok |
| **Identity / Auth** | OIDC + PKCE (Keycloak, Authentik, Okta) with signed HttpOnly session cookies |

---

## Local Development & Verification

```bash
pnpm install
pnpm check       # Runs typecheck, eslint, hexagonal architecture check, and all unit/adapter tests
pnpm build       # Production Next.js build
pnpm dev         # Local Next.js dev server
pnpm start:worker # Local autonomous worker
```

---

## Contributing & Governance

All development follows the AI-native workflow documented in [AGENTS.md](AGENTS.md) and [docs/development-process.md](docs/development-process.md):
- Never commit or push directly to `main`.
- Track every task in an Issue linked to a Milestone and close via Merge/Pull Request.
- Keep `src/core/` 100% pure and verify `pnpm check` passes before opening an MR/PR.
