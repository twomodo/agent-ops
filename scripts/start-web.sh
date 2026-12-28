#!/bin/sh
set -eu

if [ "${AUTO_MIGRATE:-false}" = "true" ] && [ -n "${DATABASE_URL:-}" ]; then
  echo "[web] running Drizzle migrations..."
  ./node_modules/.bin/drizzle-kit migrate
fi

exec node server.js
