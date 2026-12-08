#!/usr/bin/env bash
# Review snapshot: tracked files at HEAD plus a REVISION.txt that identifies exactly what was archived.
# Untracked and ignored files (node_modules, .env, deploy/.env.deploy, dist) are never included, because `git archive` only
# reads the commit. Reviewers reinstall with `pnpm install --frozen-lockfile` (pnpm 9.15.4, Node 22+).
set -euo pipefail
cd "$(dirname "$0")/.."
stamp=$(date -u +%Y%m%d-%H%M)
out=${1:-"$HOME/conviction-snapshot-$stamp.tar.gz"}
rev=$(git rev-parse HEAD)
dirty=$(git status --porcelain)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
{
  echo "commit: $rev"
  echo "branch: $(git rev-parse --abbrev-ref HEAD)"
  echo "commit date: $(git log -1 --format=%cI)"
  echo "archived at: $(date -u +%FT%TZ)"
  if [ -n "$dirty" ]; then echo "working tree: DIRTY (uncommitted changes are NOT in this archive):"; echo "$dirty" | sed 's/^/  /'; else echo "working tree: clean"; fi
  echo "reproduce: pnpm install --frozen-lockfile && (cd packages/pmamm && pnpm exec vitest run) && (cd apps/web && pnpm run build)"
  echo "api tests need a PostgreSQL database and RPC keys in .env (see .env.example)"
} > "$tmp/REVISION.txt"
git archive --format=tar --prefix=conviction/ HEAD > "$tmp/src.tar"
tar -rf "$tmp/src.tar" -C "$tmp" --transform 's#^#conviction/#' REVISION.txt
gzip -9 < "$tmp/src.tar" > "$out"
echo "wrote $out ($(du -h "$out" | cut -f1)) at $rev${dirty:+ (working tree dirty; see REVISION.txt)}"
