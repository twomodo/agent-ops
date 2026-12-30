#!/bin/sh
set -eu

# Align shared /work ownership with uid=1000 (node, shared with opencode-runner)
# and drop privileges to non-root node before running web or worker.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${WORK_DIR:-/work}"
  chown -R 1000:1000 "${WORK_DIR:-/work}" 2>/dev/null || true
  exec setpriv --reuid=1000 --regid=1000 --init-groups "$0" "$@"
fi

if [ "${AGENTOPS_ROLE:-web}" = "worker" ]; then
  exec ./node_modules/.bin/tsx src/worker/index.ts
fi

if [ "${AUTO_MIGRATE:-false}" = "true" ] && [ -n "${DATABASE_URL:-}" ]; then
  echo "[web] running Drizzle migrations..."
  ./node_modules/.bin/drizzle-kit migrate
fi

exec node server.js
