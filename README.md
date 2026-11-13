# agent-ops

Infrastructure that develops repositories with local coding agents (Claude Code, Codex, …) driven by
GitHub issues and labels. It lives outside the repositories it works on; a repository only keeps its
own rules (`AGENTS.md`, issue and pull request templates, CI).

## Status

Not runnable yet. `dispatcher/` is the first version, moved out of `twomodo/coralworks` on
2026-11-13 as it was (`scripts/agents/` on branch `fix/agent-schedule-log`, commit `f129362`).
It still assumes it sits inside the target repository:

- `dispatch.mjs` clones from the local checkout two levels up (`root`), not from GitHub.
- `agents.json` names a single `repository`.
- Logs and clones go under `<root>/.local/agents/`.
- `schedule.mjs` installs the launchd job `com.twomodo.coralworks.agents`.

There are no start scripts on purpose. The next step is to design agent-ops itself: a list of target
repositories, clones from GitHub, its own logs and schedule.

## Contents

- `dispatcher/`: dispatcher, launchd scheduler, prompts, config and tests (`npm test`).
- `history/coralworks-dispatcher-notes.md`: how the dispatcher worked in coralworks.
- `history/coralworks-logs/`: job logs of the runs on coralworks (issue #45, PR #48).

## Lessons from the coralworks runs

- launchd cannot open a log file on an external volume (exit 78, `EX_CONFIG`); log under `~/Library/Logs`.
- `launchctl bootout` returns before the job is gone; wait before `bootstrap`.
- Cloning from the owner's checkout copies its current branch; clone from GitHub instead.
- Codex's `workspace-write` sandbox cannot listen on localhost, so server tests fail unattended.
- Codex runs started by `codex exec` are not shown live in the Codex app or VS Code extension.
- A reviewer finds something new in most rounds; three rounds was too few for small PRs.
