# AgentOps Operational Runbook (Day-2 Ops)

This runbook defines the standard operating procedures for running, backing up, upgrading, and troubleshooting **AgentOps** in Production (Coolify, Dokploy, or Kubernetes).

---

## 1. Progressive Operational Rollout (4 Maturity Tiers)

Roll out autonomous capabilities incrementally so every stage is verified before expanding blast radius:

| Tier | Scope | Verification Gate |
| :--- | :--- | :--- |
| **Tier 1: Read-Only Planner** | Connect `Native` runtime + AI Gateway (LiteLLM) + Langfuse v4 + GitLab Webhook. Label a test issue `status:ready` + `agent:planner`. | Agent posts Markdown plan comment on GitLab, Run Inspector renders timeline, and OTLP trace lands in Langfuse v4. |
| **Tier 2: Assisted Coding** | Attach `opencode-runner` sharing `/work` with `agent-ops-worker`. Label a scoped issue `status:ready` + `agent:coder`. | Worker clones repo, OpenCode edits files & runs `pnpm check`, worker opens MR (never pushing `main`). Human reviews and merges. |
| **Tier 3: Automated Review Loop** | Enable `reviewer` role. Open an MR with green CI. | Reviewer posts verdict (`VERDICT: approved` / `changes_requested`), records Langfuse `review_verdict` score, and escalates to `needs-owner` after `maxReviewRounds`. |
| **Tier 4: Multi-Project Scale** | Register additional repositories in `/projects` with `maxConcurrentJobs` limits and RBAC roles in `/settings`. | Monitor `/monitoring` KPIs (success rate, duration, tokens) and Langfuse traces daily. |

---

## 2. Backups & Disaster Recovery

### Automated PostgreSQL Backups
- **Schedule:** Daily at `03:00 UTC` (`0 3 * * *`) on `agent-ops-db` with 14-day local retention (configured via Coolify Scheduled Backups).
- **Critical Secret Custody (`ENCRYPTION_KEY`):**
  - All stored VCS tokens, AI Gateway API keys, Langfuse keys, and OIDC client secrets in PostgreSQL are encrypted with **AES-256-GCM** using `ENCRYPTION_KEY`.
  - Store a copy of `ENCRYPTION_KEY` in your organization's password manager / secret vault. **A database backup cannot decrypt stored credentials without the matching `ENCRYPTION_KEY`.**

### Restore Procedure
1. Stop `agent-ops-worker` so no background jobs mutate state during restore.
2. Restore the PostgreSQL dump into `agent-ops-db` (`pg_restore` or Coolify Backup Restore).
3. Verify `ENCRYPTION_KEY` on both `agent-ops` (web) and `agent-ops-worker` matches the key used when the backup was taken.
4. Start `agent-ops` (`AUTO_MIGRATE=true`), verify `GET /api/health` returns `200`, then start `agent-ops-worker`.

---

## 3. Synchronized Deployments (`web` + `worker`)

AgentOps uses a single OCI image (`Dockerfile`) controlled by `AGENTOPS_ROLE`:
- **`agent-ops` (`AGENTOPS_ROLE=web`, `AUTO_MIGRATE=true`):** Serves Next.js UI/API on `:3000` with HTTP healthcheck `/api/health`.
- **`agent-ops-worker` (`AGENTOPS_ROLE=worker`, `AUTO_MIGRATE=false`):** Claims jobs from PostgreSQL (`SKIP LOCKED`) and mounts persistent `/work`.
- **Optional Runtime Containers (`runners/<runtime>/Dockerfile`):** Each coding runtime (e.g., `runners/opencode/Dockerfile`) runs as its own isolated container sharing `/work` with `agent-ops-worker`.

**Rule:** Always deploy `agent-ops` and `agent-ops-worker` from the same `main` commit so schema and worker logic never drift.

---

## 4. Troubleshooting Quick Reference

| Symptom | Check | Resolution |
| :--- | :--- | :--- |
| Jobs stay `queued` in Mission Control | Check `agent-ops-worker` container logs for `starting AgentOps worker`. | Verify `AGENTOPS_ROLE=worker` and matching `DATABASE_URL` + `ENCRYPTION_KEY`. |
| Langfuse shows no traces | Check worker logs for `observability warning`. | Ensure Langfuse v4 is reachable at `/api/public/otel/v1/traces` and Public/Secret keys pass `/monitoring` **Test**. |
| OpenCode run fails to start | Check `opencode-runner` logs and `GET /global/health`. | Verify `OPENCODE_SERVER_PASSWORD`, network reachability from `agent-ops-worker`, and shared `/work` volume mount. |
| Timed-out run has valid code changes | Open `/runs/[id]` and click **Salvage MR**. | Worker commits existing `/work` changes to a feature branch and opens the MR without re-running the agent. |
| `viewer` user gets `403` on edits | Expected when `AUTH_REQUIRED=true`. | Promote user role (`member` or `admin`) in `/settings` → **Team Members & RBAC Roles**. |
