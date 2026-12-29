# ADR 0002: Retire Legacy `dispatcher/` After AgentOps V2 Parity Sign-Off

- **Status:** Accepted
- **Date:** 2026-12-29
- **Issue:** `#15`

## 1. Context

AgentOps began as a single-repository Node.js ESM prototype in `dispatcher/` coupled to GitHub webhooks, Cloudflare Tunnel, and a host-level OpenCode service. Across Milestones `M1`–`M4`, we rebuilt AgentOps into a multi-tenant, vendor-neutral, 12-Factor **Hexagonal Architecture** control plane (`src/core/`, `src/adapters/`, `src/app/`, `src/worker/`) backed by PostgreSQL (Drizzle ORM) and Next.js App Router.

## 2. Decision

We retire and delete the legacy `dispatcher/` directory and its obsolete npm scripts (`node dispatcher/server.mjs`, `node dispatcher/dispatch.mjs --dry-run`), because AgentOps V2 has achieved **100% functional parity and beyond**:

| Legacy `dispatcher/` Capability | AgentOps V2 Replacement |
| :--- | :--- |
| Webhook listener & debounced passes | `/api/webhooks/gitlab`, `/api/webhooks/github` + `PostgresQueueAdapter` (`SKIP LOCKED`) |
| `Depends on` dependency parsing | `extractDependencyRefs` + `planDispatchPass` (`src/core/policies/dispatch-policy.ts`) |
| `fix` → `review` → `implement` priority | `planDispatchPass` + `previewDispatchPass` (`src/core/use-cases/dispatch-pass.ts`) |
| Isolated Git clone & branch protection | `LocalCloneWorkspaceAdapter` (`src/adapters/workspaces/local-clone/adapter.ts`) |
| Automated review rounds & `needs-owner` | `worker/index.ts` (`parseReviewVerdict`, `maxReviewRounds`, Langfuse `review_verdict` score) |
| CLI `--dry-run` | `GET /api/v1/projects/[id]/queue-preview` + `/projects` Dry-Run Preview UI |
| CLI `salvage.mjs` | `POST /api/v1/runs/[id]/control` (`action: "salvage"`) + Live Run Inspector **Salvage MR** UI |
| Silent model fallback guard | `isSameModel` + `executeAgentRun` (`src/core/use-cases/execute-run.ts`) |

## 3. Alternatives Considered

- **Keep `dispatcher/` indefinitely:** Increases maintenance burden, causes CI bloat (24 redundant legacy tests), and confuses contributors and autonomous agents reading the repository.
- **Move to `archive/dispatcher/`:** Unnecessary since full Git history preserves every commit and file of `dispatcher/`.

## 4. Consequences

- **Positive:** Single canonical architecture (`src/`), cleaner `package.json` (`pnpm start` runs `next start`; `pnpm test` runs core + adapter suites), faster CI, and zero legacy code confusion for coding agents.
- **Migration Note:** Any deployment still invoking `node dispatcher/server.mjs` must switch to the standard 12-Factor OCI image (`Dockerfile`) running `AGENTOPS_ROLE=web` and `AGENTOPS_ROLE=worker`.
