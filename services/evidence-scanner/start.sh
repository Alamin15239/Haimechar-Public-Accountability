#!/bin/sh
set -eu
freshclam --stdout || echo "WARNING: freshclam update failed; scanner health will enforce signature freshness" >&2
exec node /app/server.js
