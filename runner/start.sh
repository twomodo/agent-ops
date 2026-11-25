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

opencode serve --hostname 0.0.0.0 --port "${OPENCODE_PORT:-4096}" &
server=$!
trap 'kill -TERM "$server" 2>/dev/null' TERM INT

# The runner shares the network of the tailscale container. When that container restarts, this
# one is left in a network without eth0; exit so the restart policy joins the new network.
while kill -0 "$server" 2>/dev/null; do
  if [ ! -e /sys/class/net/eth0 ]; then
    echo "the network of the tailscale container is gone; restarting" >&2
    kill -TERM "$server"
    wait "$server" || true
    exit 1
  fi
  sleep 10 &
  wait $! || true
done
wait "$server"
