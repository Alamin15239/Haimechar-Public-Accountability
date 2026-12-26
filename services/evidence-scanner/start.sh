#!/bin/sh
set -eu

# Refresh signatures when the container starts. A failed update is non-fatal:
# /health and /scan remain fail-closed unless a recent database is present.
freshclam --stdout || echo "WARNING: freshclam update failed; scanner health will enforce signature freshness" >&2

# Node must bind Vercel's assigned port (80) before dropping privileges.
# server.js switches to the scanner user in the listen callback.
exec node /app/server.js
