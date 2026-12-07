# Conviction

Collaborative research for Solana prediction markets. Two people investigate the same pm-AMM market, publish opposing
theses, attach evidence, challenge each other's assumptions, capture a shared on-chain snapshot, fork scenarios from it,
compare deterministic simulations, and check the provenance of everything afterwards. Solana **Devnet** only.

**Live demo:** https://32-198-170-150.sslip.io (Solana Devnet; sign in with Phantom or Solflare set to Devnet).

## What works in this build
- Wallet sign-in (Phantom or Solflare): the wallet signs a text message, never a transaction. Session cookie, CSRF token, Origin checks.
- Discover: live pm-AMM markets read server-side from Devnet (filtered by curated creator and mUSDC collateral), with slot and age.
- Rooms: invite-only, single-use invite links, live updates over WebSocket, ordered and hash-chained event log.
- Dissent board: YES and NO theses with revisions, confidence (shown as a claim), assumptions, challenges and replies.
- Evidence in three classes: observed (from a snapshot), sourced (quoted text + URL, hash computed by the server), claim.
- Snapshots: fresh chain read, raw 443-byte account kept, SHA-256 over a canonical preimage, identity fields cross-checked on a second RPC operator.
- Scenario Lab: hypothetical price, liquidity scale and one simulated trade, run with the real pm-AMM curve (time-decaying liquidity, 2% fee); forks keep lineage; compare view; identical inputs give identical hashes (checked on Node 22 and 24).
- Verification: snapshot integrity, market identity against the chain, scenario lineage recompute, event-chain recompute. Each result says what it does and does not show.

## What does not work yet (stated, not hidden)
- **Trading is not enabled.** The safe execution path (server-built transaction, review decoded from the message bytes, byte-for-byte check before relay, durable relay, verification against the intent) is specified in `docs/g2` and not built. The app shows no trade button rather than a weaker one.
- Markets are resolved by their creator. There is no oracle and no dispute process. Conviction does not verify outcomes.
- The demo markets come from an existing third-party Devnet creator (`ECNYh6fy…`), labeled as such. Their pools are tiny (about 0.5 mUSDC), so prices move on very small trades.
- Simulations are float64 estimates of the on-chain fixed-point math; only one trade per scenario (multi-trade post-states are not validated).
- Snapshot volatile fields (reserves, accrual) cannot be re-verified later from public RPC; the hash shows only that Conviction's record is unchanged.
- Contributions and wallet addresses are visible to room members and kept permanently (no deletion in this version).

## Run locally
Requirements: Node 22+, pnpm 9, Docker. Secrets live in `.env` (gitignored) and `~/conviction-secrets/`.
```
pnpm install
./scripts/dev.sh          # Postgres container, migrations, API on :8787, web on :5173
open http://localhost:5173
```
Tests: `pnpm -r test` (engine: 224 tests; API journey: 13 tests against real Devnet reads). UI smoke: `node apps/api/scripts/ui-smoke.mjs`.

## Layout
- `packages/pmamm` pinned pm-AMM engine: decoder, curve, simulation, hashing (SDK `@pm-amm/sdk@0.2.0`, IDL from `sparkfun-labs/pm-amm@d5b407b`).
- `apps/api` Fastify + PostgreSQL + WebSocket.
- `apps/web` React + Vite + Solana wallet adapter.
- `docs/g2` architecture, data model, API, security, terminology. `docs/g3` readiness evidence and screenshots.
