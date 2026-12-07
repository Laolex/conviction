#!/usr/bin/env bash
# Ships the committed HEAD to the Lightsail host and rebuilds. Keeps deploy/.env.deploy and data volumes on the server.
set -euo pipefail
cd "$(dirname "$0")/.."
K=~/conviction-secrets
SSHO=(-i "$K/conviction-deploy-ed25519" -o IdentitiesOnly=yes -o UserKnownHostsFile="$K/deploy-known_hosts" -o StrictHostKeyChecking=yes -o BatchMode=yes)
H=ubuntu@32.198.170.150
git diff --quiet && git diff --cached --quiet || { echo "commit your changes first"; exit 1; }
git archive --format=tar.gz -o /tmp/conviction-src.tgz HEAD
scp "${SSHO[@]}" -q /tmp/conviction-src.tgz $H:/tmp/conviction-src.tgz
ssh "${SSHO[@]}" $H 'set -e; cd ~/conviction && find . -mindepth 1 -maxdepth 1 ! -name deploy -exec rm -rf {} + && find deploy -mindepth 1 ! -name .env.deploy ! -name .env -exec rm -rf {} + 2>/dev/null; tar xzf /tmp/conviction-src.tgz -C ~/conviction && rm /tmp/conviction-src.tgz && cd deploy && docker compose up -d --build 2>&1 | tail -3'
echo "deployed $(git rev-parse --short HEAD)"
