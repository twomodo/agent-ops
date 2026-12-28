# AGENTS.md — Universal Engineering Rules for AgentOps

This file is the **single source of truth** for all human developers and AI coding agents (Antigravity, Claude Code, Codex, OpenCode, Cursor, etc.) working on `agent-ops`.

Before making changes, read:
- `docs/architecture.md` — Hexagonal architecture, port contracts, PostgreSQL schema, and roadmap.
- `docs/development-process.md` — Issue/PR lifecycle, labels, ADR rules, and dogfooding policy.

---

## 1. Architecture & Dependency Rules (Strictly Enforced)

AgentOps uses **Hexagonal Architecture (Ports & Adapters)** on **Next.js (App Router) + TypeScript + PostgreSQL (Drizzle)**.

1. **`src/core/` MUST stay pure:**
   - Allowed imports: TypeScript standard library, Node built-in pure utilities if strictly needed, and other files inside `src/core/`.
   - **Forbidden** in `src/core/`: `next/*`, `react`, `drizzle-orm`, `pg`, HTTP clients tied to a vendor, Docker/child_process calls, or any file in `src/adapters/`, `src/app/`, or `src/worker/`.
2. **`src/adapters/` implements `src/core/ports/`:**
   - Adapters may depend on `src/core/` and their specific external SDK/driver.
   - Adapters MUST NOT import from `src/app/` or directly from another adapter (compose them in the wiring/container layer).
3. **`src/app/` (Next.js) and `src/worker/` (Orchestrator) are thin driving layers:**
   - Keep business logic out of React components, Route Handlers, and worker loops; delegate to `src/core/use-cases/`.
   - Never couple core logic to Next.js request lifecycles for long-running agent runs.
4. **Deployment-Agnostic (12-Factor):**
   - Never mount `/var/run/docker.sock` or depend on Docker CLI in application code.
   - Never hardcode platform hostnames (e.g., Dokploy/Coolify/Tailscale names) or host-specific filesystem paths in code; read them from environment variables or PostgreSQL settings.
5. **No Vendor Lock-in:**
   - All agent runtimes (OpenCode, OpenHands, Claude CLI, Codex CLI, ACP, Native) go through `AgentRuntimePort`.
   - All tunnels/ingress (Cloudflare, ngrok, Tailscale, Direct) go through `IngressTunnelPort`.
   - All Git/issue platforms (GitHub, GitLab, Linear) go through `VcsTrackerPort`.
   - All monitoring/tracing sinks (Langfuse, OpenTelemetry/OTLP) go through `ObservabilityPort`.
   - Never silently fall back to a different model or provider than configured.

---

## 2. Coding, Security & Data Standards

- **Language & Style:** Strict TypeScript (`strict: true`), ESM, explicit return types on exported port/use-case functions, no `any` unless justified and narrowed immediately.
- **English-First Codebase & Docs:**
  - All code, identifiers, comments, logs, error codes/messages, tests, commit messages, PRs, and canonical documentation (`*.md`) MUST be in **English**.
  - Never hardcode non-English text anywhere in the codebase or default docs.
  - Translated docs are only added when explicitly requested, using a locale suffix before `.md` (e.g., `docs/architecture.fa.md`), while the English file remains the canonical source of truth.
- **UI Internationalization (i18n & RTL/LTR):**
  - All user-facing UI text in `src/app/` and `src/components/` MUST come from i18n translation files (`messages/en.json` as canonical default, plus optional locales such as `messages/fa.json`).
  - Use CSS/Tailwind logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start`, `text-end`) and respect `dir="ltr"` / `dir="rtl"` via Radix `DirectionProvider` so any language renders cleanly.
- **UI Design System (Strictly Enforced):**
  - Use the repository's **shadcn/ui (Radix UI) + Tailwind CSS v4** component library in `src/components/ui/` and icons from `lucide-react`.
  - Use semantic CSS variable tokens defined in `src/app/globals.css` (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, etc.) instead of ad-hoc raw palette colors.
  - Use self-hosted `Inter` + `JetBrains Mono` for LTR/code and `Vazirmatn` for Persian (`fa`) via `@fontsource/*` (no external Google Fonts network dependency at build or runtime).
  - Do not introduce competing UI component libraries (e.g., MUI, Ant Design, Chakra) without an ADR.
- **Multi-Tenant by Default:** Every persisted resource (`projects`, `providers`, `runtimes`, `agent_roles`, `tunnels`, `runs`) must be scoped by `organization_id`. Never query or mutate across organization boundaries.
- **Secrets Hygiene:**
  - Never log, commit, or return plaintext secrets/tokens/passwords in API responses, SSE events, or telemetry/Langfuse traces.
  - All stored credentials use `SecretStorePort` (AES-256-GCM via `ENCRYPTION_KEY`).
- **Database Migrations:**
  - Use Drizzle migrations; never edit a previously merged migration file.
  - Check `- [x] Adds a database migration` in the PR description if the PR includes schema changes.
- **Legacy Code Transition:**
  - While migrating from the legacy `dispatcher/` (v0 Node.js ESM) to the Next.js + Hexagonal architecture, keep existing tests passing (`npm test` / `pnpm check`) and do not break live deployments without an explicit migration step.

---

## 3. Testing & Verification

Every change must be verified before finishing:
- **Core (`src/core/`):** Fast unit tests with in-memory/mock ports (no network, no real DB required).
- **Adapters (`src/adapters/`):** Contract tests verifying the adapter obeys its port interface (including error handling, retries, and no-silent-fallback guarantees).
- **Commands:**
  - Current legacy suite: `npm test`
  - Target Next.js suite (once Phase 1 is scaffolded): `pnpm check` (runs `typecheck`, `lint`, `test`, and architecture boundary check).
- Never claim tests pass without actually running them and observing the output.

---

## 4. Autonomous Agent & Git Boundaries

- Never commit or push directly to `main`.
- Keep changes tightly scoped to the issue's **Acceptance Criteria** and **Layers & Files**; respect **Out of Scope**.
- Do not introduce new external dependencies without justification in the PR description.
- If an architectural decision is ambiguous or conflicts with `docs/architecture.md`, stop and ask or propose an ADR in `docs/adr/` rather than guessing.
