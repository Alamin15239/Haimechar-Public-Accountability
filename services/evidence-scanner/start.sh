#!/bin/sh
set -eu

# Refresh signatures when the container starts. A failed update is non-fatal:
# /health and /scan remain fail-closed unless a recent database is present.
freshclam --stdout || echo "WARNING: freshclam update failed; scanner health will enforce signature freshness" >&2

# Vercel may launch containers with a non-root runtime UID. Only use gosu
# when we actually have root privileges; otherwise keep the provided UID.
if [ "$(id -u)" -eq 0 ]; then
  exec gosu scanner node /app/server.js
fi

exec node /app/server.js
