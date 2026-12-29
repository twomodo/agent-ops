#!/bin/sh
# 12-Factor entrypoint for OpenCode HTTP server (`opencode serve`).
# Providers, models, and role prompts are governed dynamically by AgentOps.
set -eu

if [ -z "${OPENCODE_SERVER_PASSWORD:-}" ] && [ -n "${OPENCODE_PASSWORD:-}" ]; then
  export OPENCODE_SERVER_PASSWORD="$OPENCODE_PASSWORD"
fi

: "${OPENCODE_SERVER_PASSWORD:?set OPENCODE_SERVER_PASSWORD (or OPENCODE_PASSWORD)}"

exec opencode serve --hostname 0.0.0.0 --port "${OPENCODE_PORT:-4096}"
