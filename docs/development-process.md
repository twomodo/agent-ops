# Development Process & AI-Native Workflow

This document defines how **AgentOps** is planned, built, reviewed, and released. It is intentionally **tool-agnostic** so humans and any coding agent (Antigravity, Claude Code, Codex, OpenCode, Cursor, or AgentOps itself) follow the exact same process.

---

## 1. Core Workflow (Issue → MR/PR → Review → Merge)

Every non-trivial change follows a strict, auditable lifecycle driven by **GitLab Issues & Milestones** (with dual-mirror sync to **GitHub**), Merge/Pull Requests, and Labels:

1. **Plan & Specify (Human + Planner Agent)**
   - Group work into **Milestones** (`M1`, `M2`, ...) and break goals into small, vertical, independently testable issues using `.gitlab/issue_templates/task.md` (or `.github/ISSUE_TEMPLATE/task.md`).
   - Every issue must state: **Goal**, **Acceptance Criteria**, **Layers & Files**, **Out of Scope**, **Test Plan**, and **Dependencies** (`- #123`).
   - If a change introduces a new port, alters the database schema significantly, or changes an architectural boundary, label it `needs-adr` and write an ADR in `docs/adr/` first.
2. **Ready for Implementation**
   - Once approved by the owner, apply `status:ready` (and optionally `agent:coder` when delegating to an autonomous agent).
   - Issues with open dependencies under **Depends on** must wait until all listed issues are closed.
3. **Implement (Human or Coder Agent)**
   - Work in a dedicated feature branch (never commit or push directly to `main`).
   - Follow `AGENTS.md` and `docs/architecture.md` strictly.
   - Run all local verification checks (`pnpm check && pnpm build`) before opening or updating an MR/PR.
   - Open an MR/PR using `.gitlab/merge_request_templates/Default.md` (or `.github/pull_request_template.md`) linked to the issue (`Closes #123`).
4. **Automated CI + Code Review**
   - All CI checks (`pnpm check`: typecheck, lint, architecture boundary check, unit/adapter tests) must be green.
   - A reviewer (human or `reviewer` agent) validates the diff against the issue's acceptance criteria and `AGENTS.md`.
   - If changes are requested (`review:changes`), address every comment in a follow-up commit.
   - After 5 review rounds without approval, escalate to the owner (`needs-owner`).
5. **Merge & Mirror Sync**
   - Only the repository owner (or an explicitly approved human maintainer) merges into `main`.
   - PRs/MRs labeled `needs-adr` are reviewed by the planner/owner rather than automated code reviewers.
   - Keep `main` synchronized across mirrored remotes (GitLab and GitHub).

---

## 2. Label State Machine

These labels form the shared contract between humans, external agents, and AgentOps itself (dogfooding):

| Label | Meaning |
| :--- | :--- |
| `status:ready` | Issue is well-specified and ready to be picked up. |
| `status:in-progress` | Currently being worked on (prevents duplicate assignment). |
| `status:blocked` | Blocked by an error, missing decision, or external dependency. |
| `agent:planner` | Eligible for automated issue analysis/planning by a planner agent. |
| `agent:coder` | Eligible for automated implementation by a coding agent. |
| `agent:reviewer` | Eligible for automated MR/PR review by a reviewer agent. |
| `review:changes` | PR requires fixes based on review or collaborator comments. |
| `needs-adr` | Requires an Architecture Decision Record before implementation. |
| `needs-owner` | Requires human owner decision or merge (e.g., review limit reached). |

---

## 3. Architecture Decision Records (ADRs)

Significant architectural choices live in `docs/adr/NNNN-short-title.md` with four short sections:
1. **Context** — What problem or constraint triggered this decision.
2. **Decision** — What we chose and why.
3. **Alternatives Considered** — What we rejected and why.
4. **Consequences** — Trade-offs, migration impact, and follow-up work.

---

## 4. Database Migration Discipline

- Only one PR adding a PostgreSQL migration should be in flight at a time (flag with `- [x] Adds a database migration` in the PR template).
- Migrations must be backward-compatible where possible (expand-and-contract) so `web` and `worker` can roll out cleanly in Kubernetes, Coolify, or Dokploy.
- Never edit an already-merged migration file; always create a new migration.

---

## 5. Dogfooding Rules (AgentOps Building AgentOps)

Once Phase 2 reaches parity, AgentOps can be configured to develop its own repository under strict guardrails:
- **Never deploy untested self-edits automatically:** AgentOps only opens PRs; the owner reviews and merges.
- **No secret exposure:** Autonomous agents working on `agent-ops` run with zero access to production credentials or `ENCRYPTION_KEY`.
- **Single source of truth:** Keep `AGENTS.md` concise and accurate. When a recurring review mistake happens twice, encode the rule into a lint/test check first, and into `AGENTS.md` second.
