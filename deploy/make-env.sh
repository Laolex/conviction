#!/usr/bin/env bash
# Writes deploy/.env.deploy (mode 600) from the local .env. Generates fresh DB and CSRF secrets. Never overwrites.
set -euo pipefail
cd "$(dirname "$0")"
[ -e .env.deploy ] && { echo "deploy/.env.deploy exists; not overwriting"; exit 0; }
umask 077
get() { grep -E "^$1=" ../.env | head -1 | cut -d= -f2-; }
rnd() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
{
  echo "POSTGRES_USER=conviction_migrator"
  echo "POSTGRES_DB=conviction"
  echo "POSTGRES_PASSWORD=$(rnd 32)"
  echo "APP_DB_PASSWORD=$(rnd 32)"
  echo "CSRF_SECRET=$(rnd 43)"
  echo "primary_rpc=$(get primary_rpc)"
  echo "secondary_rpc=$(get secondary_rpc)"
  echo "BUILDER_AUTHORITY=$(get BUILDER_AUTHORITY)"
} > .env.deploy
echo "wrote deploy/.env.deploy (600)"
