#!/bin/sh
set -eu

if [ "${AGENTOPS_ROLE:-web}" = "worker" ]; then
  exec ./node_modules/.bin/tsx src/worker/index.ts
fi

if [ "${AUTO_MIGRATE:-false}" = "true" ] && [ -n "${DATABASE_URL:-}" ]; then
  echo "[web] running Drizzle migrations..."
  ./node_modules/.bin/drizzle-kit migrate
fi

exec node server.js
