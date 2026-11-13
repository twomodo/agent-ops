## Agent dispatcher

`scripts/agents/dispatch.mjs` runs the local coding agents on the owner's Mac with the owner's own
subscription logins; no API keys and no paid GitHub features are involved. Each pass gives every
enabled agent in `scripts/agents/agents.json` at most one job, in this order:

1. **Fix**: an open pull request with its `agent:*` label and `review:changes`. The agent addresses
   the latest review on the same branch.
2. **Review**: an open pull request by another agent whose current commit has no review yet. Each
   agent has a fixed reviewer (`reviewer` in `agents.json`), never itself. The review is a comment
   with `VERDICT: approve` or `VERDICT: changes` and sets `review:approved` or `review:changes`.
   After `maxReviewRounds` rounds of changes, the pull request gets `needs-owner`.
3. **Implement**: only for agents whose `jobs` in `agents.json` include it; the oldest `status:ready` issue with its `agent:*` label, whose **Depends on**
   issues are closed and which does not add a migration while another open task does.

The agent works in a fresh clone under `.local/agents/work/` and only edits files. The dispatcher
commits, pushes the task branch and opens the pull request, and refuses to push `main`. An agent
that finds the issue unclear stops with `BLOCKED:`, and the issue gets `status:blocked` with its
questions. Job logs are in `.local/agents/logs/`; the scheduled dispatcher logs to
`~/Library/Logs/coralworks-agents.log`, because launchd may not write to an external volume.

| Command                | Effect                                                           |
| ---------------------- | ---------------------------------------------------------------- |
| `pnpm agents:start`    | Run a pass every `intervalSeconds` while the owner is logged in. |
| `pnpm agents:stop`     | Stop the schedule and the agents that are running now.           |
| `pnpm agents:status`   | Show whether it is scheduled, and the latest log lines.          |
| `pnpm agents:dispatch` | Run one pass now; add `-- --dry-run` to only list the jobs.      |

Codex implements by hand (`"jobs": ["review"]`): the owner gives it the task in the Codex app or
extension, as in "Taking a task", and the dispatcher only uses Codex to review Claude's pull
requests. Fixes after a review are then also asked for in that session. The dispatcher keeps Codex
review sessions, so `codex resume --include-non-interactive` can reopen one.

To add an agent, add a label `agent:<name>` and an entry with its implement and review commands to
`agents.json`. Only agents that run on a subscription the owner already pays for are enabled.

