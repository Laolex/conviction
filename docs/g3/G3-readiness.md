# G3 readiness record

Started 2026-12-07 after the team confirmed the deadline (8 December 2026, per the hackathon page: "Submissions close Dec 8, 2026") and that no safeguard is to be weakened. Authorization given in chat: "can we start building now". Wallet-interaction spikes (3 and 6) and any G5 transaction are **not** covered by that authorization and have not been run.

Each line is evidence, not a claim of design. "Open" means no evidence yet.

| Item | Result | Evidence |
|---|---|---|
| Isolated repository | Done: `~/conviction`, new Git repo, pnpm workspace, `ignore-scripts=true`, exact versions | `package.json`, `.npmrc` |
| Pinned artifacts | Helper SHA-256 `9aec1550…a6c6` asserted; oracle vectors and Devnet fixtures hashed and asserted; pinned SDK IDL canonical hash `50a8c9ed…ca4b`; SDK IDL equals the audited repo IDL at `d5b407b` | `packages/pmamm/test/integrity.test.ts` |
| Lookalike program id absent | Pass | same |
| A10 RPC filters (spike 1) | **Resolved.** `getProgramAccounts` with `dataSize=443` + `memcmp` mint at 48 returned 11,506 accounts, all with mUSDC; adding `memcmp` authority at 8 returned 22 accounts in 282 ms, identical to the client-side filter. Offsets also cross-checked against the Anchor decoder | `docs/g3/spike1-output.json`; `decode.test.ts` |
| A1 genesis hash second source (spike 2) | **Resolved.** The public Solana Devnet RPC and Helius Devnet (a different operator) both return `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` (2026-12-07; Helius finalized slot 530434320) | chat log of the check |
| A15 `curveOut` export | **Resolved (option b).** Curve functions ported into `packages/pmamm/src/curve.ts` with attribution; equality with the vendored helper asserted for 3 Devnet accounts × 6 directions × 5 sizes (90 cases) | `curve.test.ts` |
| A16 liquidity_scale (spike 11) | **Resolved for the property:** price unchanged within 1e-9 and depth scales by k, for k in {0.01, 0.5, 2, 100} | `sim.test.ts` |
| A17 multi-trade (spike 12) | **Partly resolved.** Oracle `swap` vectors cover **only usdc→yes** (4 rows); post-trade reserves match within the tolerance below. usdcToNo validated by symmetry. Other four directions: invariant-consistent only. **Decision rule applied: V1 simulates one trade per scenario**; the engine rejects more | `curve.test.ts`, `sim.ts MAX_TRADES = 1` |
| A18 oracle vectors | Read: keys `phi`, `capital_phi`, `capital_phi_inv`, `reserves`, `pool_value`, `lvr`, `swap`, `suggest_l_zero`, `accrual` | fixture |
| A19 cross-Node determinism (spike 13) | **Resolved.** 162 simulation output hashes byte-identical on Node 22.23.5 (container) and Node 24.19.0; stored as a golden fixture checked on every run | `test/golden.test.ts`, `golden-sim-hashes.txt` |
| Gate tolerance vs plan | **Deviation recorded.** The plan targeted 1e-9 against the scipy oracle. Measured: SDK `phi` exact; SDK `capitalPhi` differs by ≤ 6.9e-8; reserves differ by ≤ 2.6e-7 of depth; swap output by ≤ 1.1e-7 relative. Gate set to 1e-6 (depth-relative for reserves). Equality with the vendored helper and the protocol SDK remains exact | `math.test.ts`, `helpers.ts` |
| SDK `phiInv` finding | The SDK's `phiInv` is not an exact inverse of its `capitalPhi` in the tails (price error up to ~5e-4 at p = 0.0005). Not used; `capitalPhiInverse` inverts the SDK `capitalPhi` numerically (error ≤ 1e-9) | `math.test.ts` |
| Copy lint | Built (`pnpm copy-lint`) | `scripts/copy-lint.mjs` |
| A2 wallet-adapter | **Resolved.** `@solana/wallet-adapter-react` 0.15.40, `-phantom` 0.9.30, `-solflare` 0.6.34 in use; Phantom sign-in works (team, 2026-12-07) | `apps/web/package.json` |
| A3 data layer | **Resolved by choice:** raw SQL migrations (`001_init.sql`: 16 triggers, 58 CHECK constraints; `002_roles.sql`) with `pg` 8.23.1 and typed queries. No ORM | `apps/api/migrations/` |
| A6 single origin + WebSocket | **Resolved.** Caddy reverse proxy serves the SPA and proxies `/v1` and `/v1/ws`; live smoke test shows the room WebSocket `live` | `deploy/Caddyfile`; `docs/g3/screens-live/` |
| A8 providers | **Resolved for reads.** Helius primary, OrbitFlare secondary; both `ok` from the server (`/v1/healthz`, 2026-12-08 12:15 UTC); snapshots record `two_provider`. Independence declared, not proven | `docs/rpc-providers.md` |
| A11 builder wallet | **Resolved.** Builder `HsbF…mZmk` created and curated; one third-party Devnet creator (`ECNY…4JTS`) curated and labelled "not Conviction" in the UI | `market_authorities` seed in `deploy/api-entrypoint.sh` |
| A25 wallets without `signMessage` | Accepted as out of scope (as designed) | — |
| A33 database roles | **Partly resolved.** Two roles exist and are enforced: `conviction_migrator` (owner, migrations only) and `conviction_app` (column-level `UPDATE` grants, e.g. `theses(retracted_at, current_rev)` only). The worker, relay and verifier roles of DM §1a are not created because those processes are not built | `002_roles.sql` |
| A36, A37, A38, A43, A44 | **Deferred with execution (S7/S8).** Not run; wallet spikes need separate written authorization | — |
| A39 two providers comparable | **Partly resolved:** identity fields from `getAccountInfo` compare equal across Helius and OrbitFlare. `getTransaction` comparability (needed for S8) not tested | snapshot `secondary_observation` |
| A40 risk-owner roles | **Assigned 2026-12-08:** ema = Security reviewer; laole = engineering and product owner. Not blanket approval, not S7 authorization. Dependency dispositions stay proposals until ema records decisions | `docs/g3/G3-security-review.md` |
| A41 identity fields immutable | **Resolved by source search** of `sparkfun-labs/pm-amm` @ `d5b407b`: `authority`, `market_id`, `collateral_mint`, `yes_mint`, `no_mint`, `vault`, `start_ts`, `end_ts` are assigned only in `initialize_market`, `launch_vault_market`, `launch_vault_group_leg` and `launch_bet_vault`, each of which creates the market PDA with `init`; no `set_inner`, `realloc` or raw data writes. Assumes the deployed program matches this source (G1) | grep over `anchor/programs/pm_amm/src` |
| A42 `swap` account flags | **Resolved.** Pinned IDL: writable = `signer` (also signer), `market`, `yes_mint`, `no_mint`, `vault`, `user_collateral`, `user_yes`, `user_no`, `dao_usdc`, `creator_usdc` (optional); read-only = `collateral_mint`, `token_program` (fixed address). Matches ARCH §9.2 exactly | `@pm-amm/sdk/src/idl/pm_amm.json` |
| Dependency findings F01–F13 (+F14–F16) | **Assessed; dispositions proposed, awaiting ema's review (`G3-security-review.md`).** No finding is reachable from request data in the API or browser today; F03–F05, F08, F09 must be reassessed before S7 | `docs/g3/G3-dependency-reachability.md` |
| Wallet interaction (spikes 3, 6) | Not run; needs separate written authorization | — |

## Environment (2026-12-07)

| Item | State |
|---|---|
| Database | `conviction-postgres` (PostgreSQL 16.15), bound to 127.0.0.1:55441, volume `conviction-pgdata`. Credentials in `~/conviction-secrets/postgres.env` (0600) and `.env` (0600, gitignored). The existing `market-worlds-postgres-1` container was not touched |
| Builder wallet (A11) | Created on the operator's machine at the team's request: public key `HsbFHRNQbvyYfioG9z1ChAYY6vYL8MBkoEyEMUXmZmk`. Secret key in `~/conviction-secrets/builder-devnet.json` (0600, folder 0700), outside the repo, never printed. Unfunded. Devnet only |
| RPC primary (Helius) | Key provided by the team in `.env`; Devnet genesis check passes |
| RPC secondary (OrbitFlare) | Key provided by the team in `.env`; requests from this machine return `-32404 IP not whitelisted` until the license whitelists this IP or switches to API Key Only mode |
| A8 / A39 / A43 | A8 resolved for reads (see above); A39 partly; A43 deferred with S8 |

## Build status (2026-12-07, evening)

| Item | Evidence |
|---|---|
| Engine | `packages/pmamm`: 224 tests pass |
| API | `apps/api`: 13-step two-participant journey test passes against real Devnet reads (auth, CSRF, notices, rooms, invites, theses, idempotency, authorship, snapshots, evidence classes, challenges, forks, compare, verification, DB immutability) |
| UI | Headless Chrome smoke test over all room surfaces with a seeded two-participant room: 0 JS errors; screenshots in `docs/g3/screens/` |
| Bug found by tests | Event replay ordered `seq` as text (`seq::text` alias), so `10` sorted before `2`; fixed in the events endpoint and WebSocket replay |
| Second RPC operator | OrbitFlare still refused (`IP not whitelisted`): this machine's public IP changed from 102.89.34.68 to 102.88.105.51. The public Solana Devnet RPC (different operator) is used as the second provider meanwhile, labeled in every result |
| Not built | Execution (S7/S8), worker process and its DB roles, AI drafts, allow-list CLI. Deviations: Vite SPA instead of Next.js; verification rows written by the API process (no worker yet); authorship triggers not implemented (API checks authorship; immutability triggers are) |
| Real wallet | Phantom sign-in tested by the team on a developer machine (2026-12-07; first attempt cancelled wallet-side, second succeeded). Solflare not tested. A two-wallet run on the live URL is still to do |

| A45 auth Chain ID line | **Resolved by failure in real use.** Phantom refused the genesis-based `Chain ID: solana:EtWT…` with "cannot be shown due to invalid formatting". Changed to the wallet-standard `solana:devnet` (matches `@solana/wallet-standard-chains`) |

## Deployment (2026-12-07)

| Item | State |
|---|---|
| Host | AWS Lightsail `memreda-demo` (us-east-1, 2 vCPU, 2 GB), static IP `32.198.170.150` (attached `memreda-demo-ip`) |
| URL | https://32-198-170-150.sslip.io, Let's Encrypt certificate via Caddy (valid to 2027-03-07) |
| Stack | `deploy/docker-compose.yml`: Postgres 16 (internal), API (internal), Caddy (80/443). Built on the host from commit `5b1521c` |
| Live check | UI smoke over all 8 surfaces against the live URL: 0 JS errors, WebSocket live; screenshots in `docs/g3/screens-live/` |
| memreda | Stopped with `docker compose down` (volumes kept: pgdata, objects, caddy-data, caddy-config). Backup on the operator machine: `~/memreda/var/aws/backup-20261207-1514/` (pg_dumpall, env, objects and caddy volumes) |
| SSH | Lightsail firewall port 22 now allows `102.89.0.0/16` (existing) and `102.88.105.51/32` (added for this deploy). The memreda-demo key (exposed in a chat transcript) was removed from `authorized_keys`; access is by `~/conviction-secrets/conviction-deploy-ed25519` only |
| AWS access used | Profile `civ0-staging` (SSO, account 087355356343), with the team's explicit permission. Only changes made: one Lightsail port-22 rule edit |
| OrbitFlare | Whitelisted for `32.198.170.150`; `ok` from the server since 2026-12-07 (`two_provider` snapshots) |

## Reproducibility (2026-12-08)

Fresh `git clone` of commit `30f94a5` into an empty directory, no cached `node_modules`:

| Step | Result |
|---|---|
| `pnpm install --frozen-lockfile` (pnpm 9.15.4, Node 24.19.0, `ignore-scripts=true`) | Done in 18.6 s |
| `tsc --noEmit` for `packages/pmamm`, `apps/api`, `apps/web` | 0 errors each |
| Engine tests | 7 files, 224 passed |
| API journey tests (local PostgreSQL 16, real Devnet reads) | 1 file, 14 passed |
| Web production build | Built |
| Copy lint | 0 banned phrases |
| UI smoke test (production build, 13 surfaces incl. retired UI) | 0 JS errors, every surface's expected text present |

Review archives: use `scripts/snapshot.sh`. It archives tracked files at `HEAD` only and adds `REVISION.txt` (commit, branch, clean/dirty), so archives carry their commit and never include `node_modules` or env files.

## UI (2026-12-08)

The G3 validation UI is retired to `apps/web/src/legacy/` and remains reachable with `?ui=classic`. The current UI (`apps/web/src/app/`) ports the layout and visual language of the `conviction-frontend` prototype onto the real API. None of the prototype's sample data, illustrative formula or demo buttons were carried over.
