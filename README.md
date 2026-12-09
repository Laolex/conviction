# Conviction

Collaborative research for Solana prediction markets. Two people investigate the same pm-AMM market, publish opposing
theses, attach evidence, challenge each other's assumptions, capture a shared on-chain snapshot, fork scenarios from it,
compare deterministic simulations, and check the provenance of everything afterwards. Solana **Devnet** only.

**Live demo:** https://clearcrew.xyz (Solana Devnet; sign in with Phantom or Solflare set to Devnet).

## What works in this build
- Wallet sign-in (Phantom or Solflare): the wallet signs a text message, never a transaction. Session cookie, CSRF token, Origin checks.
- Discover: live pm-AMM markets read server-side from Devnet (filtered by curated creator and mUSDC collateral), with slot and age.
- Rooms: invite-only, single-use invite links, live updates over WebSocket, ordered and hash-chained event log.
- Dissent board: YES and NO theses with revisions, confidence (shown as a claim), assumptions, challenges and replies.
- Evidence in three classes: observed (from a snapshot), sourced (quoted text + URL, hash computed by the server), claim.
- Snapshots: fresh chain read, raw 443-byte account kept, SHA-256 over a canonical preimage, identity fields cross-checked on a second RPC operator.
- Scenario Lab: hypothetical price, liquidity scale and one simulated trade, run with the real pm-AMM curve (time-decaying liquidity, 2% fee); forks keep lineage; compare view; identical inputs give identical hashes (checked on Node 22 and 24).
- Verification: snapshot integrity, market identity against the chain, scenario lineage recompute (including grounding hashes), event-chain recompute. Each result says what it does and does not show.

### Evidence-driven research (G5; in the code, not yet on the live demo)
- Grounded scenarios: an author can record why each scenario input was chosen (thesis revision, assumption, evidence, reason). Recorded as a claim with its own hash; it never changes the simulation hashes. Others can ask about it, and it is flagged if cited evidence is later disputed or retracted.
- Sensitivity sweep: re-runs a grounded scenario across a starting-price band the author states, same trade and snapshot. Simulated preview; nothing stored.
- Stated likelihood updates: participants state, per piece of evidence, how many times more likely it is under YES than NO. Conviction multiplies these into the thesis's stated confidence with exact arithmetic and shows each step. Every input and the result are claims, not a market probability, and the evidence is treated as independent, which Conviction cannot check.
- Outcome scorecard: after the market's creator resolves it, each thesis gets a Brier score from the confidence stated before Conviction first saw the resolution. Per thesis, no ranking of people; one market is one data point.

## What does not work yet (stated, not hidden)
- **Trading is not enabled.** The safe execution path (server-built transaction, review decoded from the message bytes, byte-for-byte check before relay, durable relay, verification against the intent) is specified in `docs/g2` and not built. The app shows no trade button rather than a weaker one.
- Markets are resolved by their creator. There is no oracle and no dispute process. Conviction does not verify outcomes.
- The demo markets come from an existing third-party Devnet creator (`ECNYh6fy…`), labeled as such. Their pools are tiny (about 0.5 mUSDC), so prices move on very small trades.
- Simulations are float64 estimates of the on-chain fixed-point math; only one trade per scenario (multi-trade post-states are not validated). A trade too large for the float curve solve is flagged `trade_exceeds_modeled_range` in the output.
- Snapshot volatile fields (reserves, accrual) cannot be re-verified later from public RPC; the hash shows only that Conviction's record is unchanged.
- Contributions and wallet addresses are visible to room members and kept permanently (no deletion in this version).

## Run locally
Requirements: Node 22+, pnpm 9, Docker. Secrets live in `.env` (gitignored) and `~/conviction-secrets/`.
```
pnpm install
./scripts/dev.sh          # Postgres container, migrations, API on :8787, web on :5173
open http://localhost:5173
```
Tests: `pnpm -r test` (engine: 231 tests; API: 58 tests in 4 files, which read real Devnet state and need a database you own). Golden simulation hashes match on Node 22 and 24. UI smoke: `node apps/api/scripts/ui-smoke.mjs`.

## Layout
- `packages/pmamm` pinned pm-AMM engine: decoder, curve, simulation, hashing (SDK `@pm-amm/sdk@0.2.0`, IDL from `sparkfun-labs/pm-amm@d5b407b`).
- `apps/api` Fastify + PostgreSQL + WebSocket.
- `apps/web` React + Vite + Solana wallet adapter.
- `docs/g2` architecture, data model, API, security, terminology. `docs/g3` readiness evidence and screenshots.
