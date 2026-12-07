#!/usr/bin/env bash
# Starts the API (127.0.0.1:8787) and the web app (http://localhost:5173). Logs in /tmp/conviction-*.log.
set -euo pipefail
cd "$(dirname "$0")/.."
docker start conviction-postgres >/dev/null
(cd apps/api && pnpm exec tsx src/migrate.ts) >/dev/null
pkill -f "tsx src/server.ts" 2>/dev/null || true
pkill -f "vite --host 127.0.0.1 --port 5173" 2>/dev/null || true
(cd apps/api && nohup pnpm exec tsx src/server.ts > /tmp/conviction-api.log 2>&1 &)
(cd apps/web && nohup pnpm exec vite --host 127.0.0.1 --port 5173 --strictPort > /tmp/conviction-web.log 2>&1 &)
for i in $(seq 1 60); do curl -sf http://127.0.0.1:8787/v1/healthz >/dev/null && curl -sf http://127.0.0.1:5173/ >/dev/null && break; sleep 1; done
echo "API  : $(curl -s http://127.0.0.1:8787/v1/healthz)"
echo "Web  : open http://localhost:5173  (use 'localhost', not 127.0.0.1, so the session cookie origin matches)"
