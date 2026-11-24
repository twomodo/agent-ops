# agent-ops

Develops repositories with coding agents driven by GitHub issues and labels. It lives outside the
repositories it works on; a repository keeps only its own rules (`AGENTS.md`, templates, CI).

```
GitHub webhook -> https://gh-<random>.twomodo.com/github
  -> [compose] tunnel (cloudflared) -> [compose] dispatcher :8790
       signature ok -> one pass after a 20 s quiet period, never two at once
       clones into ./work (same absolute path on host and in the container)
  -> OpenCode service on the host (owner's subscriptions) -> sessions show live in OpenCode Desktop
```

The agents are moving to the Dokploy server, reachable only through Tailscale:
[docs/dokploy.md](docs/dokploy.md). Until that is done, the setup below still applies.

## Agents

OpenCode agents in `opencode/agents/`, linked into `~/.config/opencode/agents/`:

| Agent      | Model                 | Runs                                                     |
| ---------- | --------------------- | -------------------------------------------------------- |
| `planner`  | `claude-agent/opus`   | By hand in OpenCode Desktop; writes issues, never edits. |
| `coder`    | `claude-agent/opus`   | Dispatcher: `status:ready` + `agent:coder`, and fixes.   |
| `reviewer` | `claude-agent/sonnet` | Dispatcher: reviews `agent:coder` pull requests.         |

The dispatcher (`dispatcher/dispatch.mjs`) picks jobs by label: fix (`review:changes`), then review
(new commit without a review, once all its checks have finished green), then implement (oldest
ready issue whose dependencies are closed, one migration at a time). Agents only edit the clone;
the dispatcher commits, pushes, opens the pull request and never pushes `main`. After `maxReviewRounds` the pull request gets `needs-owner`.

A pull request for an issue labeled `needs-adr` gets no agent review: the planner reviews the ADR,
sets `review:changes` with a comment when it needs a change, and then hands it to the owner, who
accepts it by merging.

An issue lists each dependency under **Depends on** as its own line `- #123`; other text there is
ignored. A fix also gets the owner's and collaborators' pull request comments written after the
latest review, so a request left as a comment is done in the next fix round.

## Setup (once)

1. OpenCode service (`opencode-cli` is `/Applications/OpenCode.app/Contents/Resources/opencode-cli`):
   `opencode-cli service set port 49374`, `opencode-cli service set env PATH "<PATH with ~/.local/bin>"`
   so it finds `claude`, then `opencode-cli service restart`.
2. Link the agents: `ln -sf "$PWD"/opencode/agents/*.md ~/.config/opencode/agents/`, then
   `opencode-cli reload`.
3. `npm run setup` writes `.env`: webhook secret, `gh auth token`, git identity, a random webhook host.
4. Cloudflare dashboard → Zero Trust → Networks → Tunnels → Create tunnel `agent-ops` (Cloudflared)
   → public hostname = the host printed by setup, service `http://dispatcher:8790`. Put the tunnel
   token in `.env` as `TUNNEL_TOKEN`.
5. `docker compose up -d`, then `curl https://<host>/health`.
6. `npm run hook -- create` adds the webhook to the repository (`status` and `delete` too).

## Daily use

```sh
docker compose up -d              # start
docker compose logs -f dispatcher
npm run dry-run                   # list the jobs a pass would run (on the host)
docker compose down               # stop everything
```

On the target repository, `agent:coder` on an issue with `status:ready` hands it to the coder.

When an implement job fails (time limit, dropped connection) but its OpenCode session goes on and
ends with a `SUBJECT:` answer, open the pull request from the kept clone instead of starting over:

```sh
docker compose exec dispatcher node salvage.mjs <session id> <issue number>
```

## Lessons from the first version (inside coralworks)

- Clone from GitHub, not from the owner's checkout; run from agent-ops, not from the target repo.
- launchd cannot write logs on an external volume; Docker avoids launchd altogether.
- `codex exec` runs are not visible in the Codex app; OpenCode sessions on the shared service are.
- A reviewer finds something new in most rounds; allow five.

`history/` keeps the notes and logs of the coralworks runs.
