# agent-ops on Dokploy

The agents move off the owner's computer onto the agents' server, managed from the same Dokploy
panel as production. This first step runs only the **runner**: an OpenCode server with the tools to
build and test the repositories, reachable only through Tailscale. The dispatcher still runs on the
owner's computer until the next step.

```
OpenCode Desktop / opencode --server (owner's computer, on the tailnet)
  -> http://agent-ops:4096  (Tailscale, no public port)
  -> [compose.dokploy.yaml] tailscale  <- runner shares its network
                            runner: opencode serve, claude, gh, pnpm, Chromium libraries
                            volumes: home (sessions, logins, caches), work, workspace
```

## Where it runs

On the Dokploy server **VPN**, not on the production server. On 2026-11-24 the production server
had 0.7 GiB of its 11.7 GiB memory and 26 GB of its 415 GB disk free; VPN had about 8 GiB and
115 GB free on the same 6 cores. The runner is limited to 5 CPUs and 6 GiB, and runs one job at a
time. With 4 CPUs one coralworks test timed out under the full `pnpm check`.

Rules that keep production safe:

- No container of agent-ops mounts `/var/run/docker.sock`.
- No port is published on the server; only the tailnet reaches the OpenCode server.
- agent-ops joins no network or secret of another Dokploy project.

## Setup (once)

1. **Tailscale auth key.** Admin console → Settings → Keys → Generate auth key: reusable off,
   ephemeral off, pre-approved, tagged (for example `tag:agent-ops`, defined in the policy). The key
   is needed only for the first start; the state volume keeps the login. Without it the container
   prints a new login link and restarts every minute, so do not deploy before the key is set. The
   runner shares the network of the `tailscale` container and restarts with it.
2. **Claude login.** On the owner's computer run `claude setup-token` and keep the token it prints.
   It lets the runner use the owner's Claude subscription without a browser. OpenCode lists the
   `claude-agent` models only once `claude` is signed in. Without the token, sign in once from the
   Dokploy terminal of the `runner` container with `claude auth login`; the login stays in the home
   volume.
3. **OpenCode password.** `openssl rand -base64 32`.
4. **GitHub token.** For now a fine-grained token of the owner limited to the repositories the
   agents work on (contents, issues, pull requests: read and write). A GitHub App replaces it in a
   later step.
5. **Dokploy.** Create the project `agent-ops`, then a Docker Compose service in it:
   - Server: **VPN**.
   - Provider: GitHub `twomodo/agent-ops`, branch `main`, compose path `./compose.dokploy.yaml`.
   - Environment:

     ```
     TS_AUTHKEY=
     OPENCODE_PASSWORD=
     CLAUDE_CODE_OAUTH_TOKEN=
     GH_TOKEN=
     GIT_NAME=
     GIT_EMAIL=
     ```

   - No domain. Deploy.
6. **Connect.** With Tailscale on the owner's computer:

   ```sh
   OPENCODE_PASSWORD=... opencode --server http://agent-ops:4096
   ```

   In OpenCode Desktop, add the server `http://agent-ops:4096` with the username `opencode` and the
   same password. MagicDNS must be on in the tailnet (Admin console → DNS) for the name to resolve.
7. **Connect Claude Agent.** Once per home volume, in OpenCode Desktop on this server:
   `/connect` → Claude Agent → Claude Code login. Until then OpenCode lists no `claude-agent` model,
   and an agent whose model is missing silently runs on OpenCode's free default model instead. The
   same through the API:

   ```sh
   curl -u opencode:$OPENCODE_PASSWORD -H 'content-type: application/json' \
     -d '{"methodID":"claude-login"}' http://agent-ops:4096/api/integration/claude-agent/connect/external
   ```

## Acceptance of this step

1. OpenCode Desktop connects through Tailscale; nothing answers on the server's public address.
2. In a session in `/workspace`, `gh repo clone twomodo/coralworks` works.
3. A session with `claude-agent/opus` answers.
4. In that clone `pnpm install`, `pnpm check` and one Playwright test pass
   (`pnpm --filter @coralworks/web exec playwright install chromium` first).
5. Production stays responsive meanwhile.

If step 3 fails, the fallback is the LiteLLM gateway with a dedicated consumer key and a spend cap;
creating that key needs the owner's approval.

## Working by hand

Clones for the owner's own work go in `/workspace`; `/work` belongs to the dispatcher. A
development server that binds only to `127.0.0.1` is not reachable on the tailnet; bind it to
`0.0.0.0` and open `http://agent-ops:<port>`.
