#!/bin/sh
# Starts the OpenCode server of the runner. The agents come from the image, so a redeploy updates
# them; everything else in the home volume (sessions, logins, caches) survives it.
set -eu

: "${OPENCODE_PASSWORD:?set OPENCODE_PASSWORD}"
# OpenCode offers the claude-agent models only once `claude` is signed in: through
# CLAUDE_CODE_OAUTH_TOKEN, or once by `claude auth login` in this container (kept in the home volume).
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ ! -s "$HOME/.claude/.credentials.json" ]; then
  echo "claude is not signed in; claude-agent models stay unavailable" >&2
fi

agents="$HOME/.config/opencode/agents"
mkdir -p "$agents"
ln -sf /opt/agent-ops/agents/*.md "$agents/"

exec opencode serve --hostname 0.0.0.0 --port "${OPENCODE_PORT:-4096}"
