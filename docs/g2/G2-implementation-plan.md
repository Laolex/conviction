# Conviction G2: Implementation Plan

- Status: **revision 3.1** (closure patch on revision 3; revision 3 was the final consistency and closure pass; see `G2-revision-notes.md`). Security acceptance criteria are part of S0, S1, S3, S5, S7, S8 and S9. Vocabulary follows `G2-canonical-terminology.md` (**TERM §n**).
- Companion to `G2-system-architecture.md` (ARCH), `G2-data-model.md` (DM), `G2-api-contracts.md` (API), `G2-security-and-threat-model.md` (SEC).
- **No implementation is authorized by this document.** It describes slices to be authorized after G2 review, in order, through G3 to G6.
- Sizing uses relative effort (S ≈ half a day, M ≈ one day, L ≈ two days, **XL ≈ three days**, for one engineer who already knows the stack). The team stated the deadline is "the 8th" (**A27**); section 0 records what that implies. Estimates are guesses, not measurements.

## 0. Deadline conflict (escalated; not resolved by this document)

- The team stated the deadline is **"the 8th"**. Month, year and timezone were not given. This plan assumes **8 December 2026**, because the system clock on the machine used for this work reads **7 December 2026** (07:49 UTC at the time of writing), and the G1 and G2 documents are dated 5 to 7 December. If the month or timezone is different, this section changes (**A27**).
- Under that assumption **about one calendar day or less remains** (the 8th is tomorrow). The slice sizes below total **16 to 18 engineer-days** (S0 M = 1, S1 M = 1, S2 L = 2, S3 L = 2, S4 L = 2, S5 M = 1, S6 L = 2, S7 L to XL = 2 to 3, S8 L = 2, S9 M to L = 1 to 2; S10 excluded). S0's M covers setup only; the time boxes of spikes 11 to 13 (0.5 + 1 + 0.5 = 2 days) are not inside it, so the planning figure is **about 18 to 20 engineer-days**. That figure contains **no allowance for integration, debugging, rework or contingency**; any such allowance would add to it. The "20 to 24" figure in revision 3 was not derived from these sizes and is withdrawn. Two team members (**laole**, **ema**) working in parallel supply at most about 2 to 3 engineer-days before the deadline, before any time for G3 setup. Even the candidate minimum below is not reachable in that time with the safeguards intact. **The full plan is not achievable by the 8th, and no schedule in this document should be read as a delivery commitment.**
- This document does **not** choose the cut. The team must decide, before G3 is authorized, which of these it accepts. The cut line in section 8 already orders what to drop first. A *candidate* minimum demonstration for the team to accept, amend or reject (nothing here is decided):
  1. S0 reduced to: repo and toolchain, constants and hash assertions, the two RPC providers, spike 1 (market filters), spike 6 (wallet serialization feasibility) and spike 8 (database roles).
  2. S1, S2 (curated markets only), S3 and S4 with the minimum screens.
  3. S5 (snapshots) and S6 limited to **single-trade** scenarios and two forks.
  4. S7 and S8 for one swap by two wallets, **only if** the S7 acceptance criteria (including durable relay) can be met; otherwise the honest alternative in PRD §12 applies: demonstrate research and verification and state that execution was not completed.
  5. S9 reduced to a recorded rehearsal and the disclosures.
  Cutting S7/S8 safeguards (message validation, approval invalidation, durable relay) to fit the date is **not** an option this plan offers: those are the controls that make execution safe. The option is to not ship execution.
- **Escalation owner:** the team (laole, ema). Required decision before G3: confirm the date and timezone, and choose between the candidate minimum, a different cut, or a deadline extension.

---

## 1. Principles

1. **Demo path first.** Everything on the critical path of the two-participant journey (PRD §5) comes before anything else. Optional items (AI, advanced charts, extra models) come last and are cut first.
2. **Vertical slices.** Each slice ends with something a person can run and a test that proves it.
3. **Honesty gates are acceptance criteria.** Labels, disclosures and guards are tested like features.
4. **Risk early.** Slices that retire the riskiest assumptions (A10 RPC filters, A17 reserve update, A26 two-wallet trade) run as early as possible, and a cheap spike for each runs inside G3.
5. **No new protocol surface.** Binary markets, swaps only, Devnet only (G1 §11).

## 2. Gate mapping

| Gate | Content | Slices |
|---|---|---|
| G3 Environment readiness | Repo, toolchain, DB, RPC providers, wallets, spikes | S0 |
| G4 Core application | Rooms, research, snapshots, scenarios, discover | S1 to S6 |
| G5 Solana integration | Real market flow, quotes vs simulation, two-wallet trades, verification | S7, S8 |
| G6 Showcase | End-to-end, failure paths, disclosure review, deploy, demo script | S9 |

## 3. Dependency graph

```mermaid
flowchart LR
  S0["S0 Environment + spikes (G3)"] --> S1["S1 Foundation, auth, sessions"]
  S1 --> S2["S2 Market adapter + Discover"]
  S1 --> S3["S3 Rooms, membership, event log, WS"]
  S2 --> S3
  S3 --> S4["S4 Theses, evidence, challenges"]
  S2 --> S5["S5 Snapshots"]
  S3 --> S5
  S5 --> S6["S6 Sim engine + scenarios + compare"]
  S4 --> S6
  S2 --> S7["S7 Execution (guards, intents, signing)"]
  S1 --> S7
  S7 --> S8["S8 Verification + Portfolio"]
  S5 --> S8
  S6 --> S8
  S8 --> S9["S9 Showcase hardening"]
  S4 --> S9
  S9 --> S10["S10 P1: AI, invite polish, extras (optional)"]
```

Parallelism: after S1, one engineer can take S2 then S5/S6 (data + engine) while another takes S3/S4 (collaboration) and the frontend shell; S7 can start once S2 exists and the shared guard module is in place.

## 4. Slice definitions

Each slice lists deliverables, dependencies, acceptance criteria, automated tests, manual verification and known risks. Every protocol-specific item cites G1.

### S0. Environment readiness and risk spikes (G3)

**Deliverables**
- Isolated repo (new Git repo outside Civilization-0 and Market Worlds), pnpm workspace, TypeScript strict, lint/format, CI skeleton.
- Pinned toolchain (Node 22 LTS, pnpm) in `.nvmrc`/`engines`; Docker Compose for Postgres 16.
- `packages/pmamm` skeleton: constants (network, genesis hash, program ID, collateral mint), vendored helper (hash asserted), IDL pinned with hash assertion, lookalike-ID test.
- Two Devnet RPC providers configured (labels `primary`, `secondary`); the team named Helius and OrbitFlare (**A8**). Keys are provided by the team as environment variables and are never committed, logged or pasted into documents or chat.
- Builder wallet **address** recorded for the allow-list (**A11**); two participant test wallets funded by their owners. Wallet creation and key custody are done by the wallet owners on their own machines; no document, repository, CI system or chat holds a private key. (The documentation task that produced revision 3 created no wallets.)
- Reproducible evidence pack re-run (`~/conviction-g2/evidence-repro/run.sh`) as the first CI-like check.
- **Bounded feasibility spikes.** These are time-boxed experiments, **not** all read-only. Each belongs to exactly one category:
  - **RPC reads only** (no local state beyond files): spikes 1, 2, 7.
  - **Local environment changes** (installs into the *new* G3 workspace, a local Postgres, a local reverse proxy, local test runs and generated reports; no network writes): spikes 4, 5, 8, 9, 10, 11, 12, 13. They create files, databases and roles inside the isolated G3 environment only.
  - **Wallet interaction** (needs the separate written authorization and the safety rules below): spike 3 (a `signMessage` of the sign-in text with throwaway wallets) and spike 6 (signing a never-broadcast transaction message). Nothing is submitted by either.
  No spike writes to a chain, deploys a program, or touches a project outside the G3 workspace.
  - Spike 1 *(RPC reads)*: `getProgramAccounts` with `dataSize=443` + `memcmp` at offsets 8 and 48 returns the expected markets (**A10**).
  - Spike 2 *(RPC reads)*: confirm Devnet genesis hash from a second published source (**A1**).
  - Spike 3 *(wallet interaction)*: wallet-adapter version and raw-byte `signMessage` support in the demo wallets, and acceptance of the auth message's Chain ID line (**A2**, **A25**, **A45**). The wallet signs only the sign-in text; safety rules 1, 2 and 5 below apply.
  - Spike 4 *(local)*: drizzle/raw-SQL migration with triggers and a restricted role works (**A3**, **A33**).
  - Spike 5 *(local)*: confirm `curveOut` export strategy (**A15**).
  - Spike 6 *(wallet interaction)*, **wallet serialization feasibility** (**A36, A37, A38**), bounded and safe (rules below). Goal: learn whether each demo wallet supports `signTransaction`, returns the message bytes it was given, and does not add instructions. It does **not** validate trading, quoting, fees, balances or on-chain behavior; those belong to G5.
  - Spike 7 *(RPC reads)* (**A8, A39**): configure Helius and OrbitFlare, write `docs/rpc-providers.md`, and compare `getTransaction` content (message hash, err, slot, fee, token balances, loaded addresses) from both for ten old finalized Devnet transactions (**A43**). Record any difference. Record the operators and what is known about their infrastructure; do not claim independence.
  - Spike 8 *(local)* (**A3, A33**): create the five DB roles with the grants in DM §1 and run the permission and actor-context tests (including the documented limit).
  - Spike 9 *(local)*: reverse-proxy single-origin setup with WebSocket upgrade and the `__Host-` cookie (**A6**).
  - Spike 10 *(local)* (SEC §18): re-run `npm audit` on the pinned tree and produce `G3-dependency-reachability.md` with one row per finding F01 to F13: bundle (browser, api, worker, tooling-only), whether attacker-influenced data can reach the vulnerable function, exploitability assessment, disposition.
  - Spike 11 *(local)* (**A16**, bounded): property test that scaling `(x, y, L_eff)` by `k` leaves `priceFromReserves` unchanged, using the vendored curve code on at least 30 `(P, L, k)` combinations, tolerance 1e-9, plus `oracle/test_vectors.json` `reserves` cases. Output: pass/fail table. If any combination fails, the `liquidity_scale` assumption type is removed from V1 and recorded as such. Time box: half a day. Needs no network and no wallet.
  - Spike 12 *(local)* (**A17**, bounded): derive the post-trade reserve update for each of the six directions from the vendored `curveOut` structure and compare with the oracle `swap` vectors. The `oracle/test_vectors.json` keys other than `reserves.l_eff_1000` have not been inspected (**A18**); the first step is to read them and record their shape. Output: a table of directions validated, not validated and not applicable. **Decision rule:** if all six directions are not validated within the time box, V1 simulates a **single trade per scenario** and the API rejects more than one `trade` assumption. Time box: one day. No network, no wallet.
  - Spike 13 *(local)* (**A19**, bounded): run the golden suite (the quote values recorded in `evidence-repro/output/q.out.txt` and the spike 11 and 12 cases) on two Node major versions available on the team's machines (for example 22 and 24) and compare outputs byte for byte after the fixed rounding in ARCH §8.4. Output: identical or the list of differing values. **Decision rule:** if outputs differ, `engine_version` includes the Node major and recompute checks compare only against the same version; the doc states the limitation (`engine_unavailable` result). Time box: half a day.

**Wallet-signing spike safety rules (spike 6; all mandatory, otherwise the spike does not run):**
1. Separate authorization. The spike runs only after the team authorizes it in writing for that session; G3 authorization alone does not cover it.
2. **Throwaway Devnet wallets only**, created for the spike by their owner on their own machine. Never a wallet that has ever held real assets, never a mainnet-enabled profile. The wallet's network is set to Devnet, and the wallet extension profile used has no mainnet accounts.
3. **Nothing is submitted.** The spike code has no `sendTransaction`, `sendRawTransaction`, `signAndSendTransaction` or `sendAndConfirm` call and no RPC send path; a static check over the spike script asserts this and the script is read by the second team member before it runs.
4. **No value at risk.** The message is a real swap message built from the pinned SDK against a Devnet market, but it is never broadcast. To keep a signed message from ever being usable, the recent blockhash is a **deliberately stale blockhash** (an old, already-expired value), so the transaction cannot land even if leaked. The message therefore cannot pass `simulateTransaction` with `replaceRecentBlockhash:false`; step 6 uses `replaceRecentBlockhash:true` with `sigVerify:false` for the simulation instead.
5. No private key, seed phrase or keystore is read, copied, logged or pasted by the spike code; only public keys and the wallet's returned signed bytes are handled. Results are written as hashes and booleans, not as raw signed transactions.
6. Recorded output per wallet: wallet name and version, `signTransaction` supported (yes/no), message bytes equal (yes/no and the byte offsets if not), extra instructions added (list), compute-budget changes, lookup tables added, any prompt text the wallet shows. The spike signs only messages whose summary the user reads in the wallet before approving.
7. Scope limit: this establishes **wallet serialization feasibility only**. It does not establish that a trade works, that quotes are accurate, that fees and balances behave as designed (A23), that the wrong-network negative holds (A34), or that two wallets can trade one market (A26). Those are **G5** and require a separate authorization, funded Devnet wallets and real submission through the S7 relay.

**Dependencies:** none.

**Acceptance criteria**
- `pnpm install --frozen-lockfile && pnpm test` passes on a clean checkout.
- Constants test: program ID equals `GV1FMGH…N16y`; collateral mint equals `3WQ8…UEWZ`; IDL hash equals the recorded value; `8V872c…` appears nowhere.
- Spike results written into a short `G3-readiness.md`; each of A1, A2, A3, A6, A8, A10, A11, A15, A16, A17, A18, A19, A25, A33, A36 to A44 marked resolved or escalated. An assumption that a spike could not settle stays **open and escalated**; it is never recorded as resolved by inference.
- `evidence-repro/run.sh` fails when `expected.sha256` is not matched (already true); CI runs the hash assertion.
- Residual-risk owner roles assigned to **laole** and **ema** (**A40**).
- Banned-phrase copy lint (TERM §7) runs in CI and fails the build on a match in `apps/web`, API schemas and error messages.

**Automated tests:** constants and hash assertions; DB connectivity; migration up/down.

**Manual verification:** run the spike scripts and read the output; the wallet-interaction spikes run only under the separate authorization.

**Known risks:** RPC provider availability/keys; memcmp filters rejected by a provider (fallback: full scan by the worker, G1 §5).

**Size:** M for setup (1 day), plus the time boxes of spikes 11 to 13 (2 days) and whatever the wallet-interaction spikes need once authorized.

### S1. Foundation, auth, sessions

**Deliverables**
- DB migrations: `users`, `wallets`, `auth_nonces`, `sessions`, `security_events`, roles and the immutability trigger helper (DM §1, §3).
- API server skeleton (Fastify), config loader, structured logging with redaction, error format (API §1.3), CSRF/Origin middleware, rate-limit middleware.
- Endpoints: `/auth/nonce`, `/auth/verify`, `/auth/logout`, `/me`, `/config/public`, `/healthz`.
- Web shell: Next.js app, navigation rail, wallet provider, `NetworkGuard`, sign-in flow, public-config consistency check.
- Typed API client from shared Zod contracts.

**Dependencies:** S0.

**Acceptance criteria**
- Auth follows API §2 exactly: the server stores and verifies the rendered message text; the client sends only address, nonce and a base64 signature; one atomic consume; the nonce dies after 5 failures; sign-in issues a new session, revokes the presented one, and caps live sessions at 5 (SEC §3.1).
- Single origin via reverse proxy; session cookie is `__Host-cv_session` with the flags in SEC §3.3; the CSRF token is session-bound (not a static value) and returned by `/me`.
- A wallet signs a server-issued message and receives the session cookie.
- Replayed nonce, wrong domain, expired nonce, and bad signature each fail with the right code.
- Mismatch between client constants and `/config/public` blocks the app with an explanation.

**Automated tests:** unit tests for message rendering/verification (using a generated test keypair, never a real wallet); API tests for the auth matrix; **CSRF tests per SEC §3.3 (missing/`null`/foreign Origin, missing/static/foreign-session token, sibling-subdomain request)**; cookie flags and host-only behavior; session expiry; log-redaction test; DB role/permission tests from G3 promoted into CI; static check for key material in browser storage.

**Manual verification:** sign in with each of the two real test wallets; check cookie in browser tools; log out.

**Known risks:** wallets without `signMessage` (**A25**); cookie behavior across web/api origins (**A6**).

**Size:** M.

### S2. Market adapter and Discover

**Deliverables**
- `apps/api/src/market`: RPC client with token bucket, retries, two-provider config; discovery by authority-filtered `getProgramAccounts` (fallback full scan); batched refresh via `getMultipleAccounts`; decode with the pinned coder; filters (owner, size, discriminator, mint, group); `market_authorities` seeding; `markets` and `market_cache` migrations (DM §4).
- Endpoints: `GET /markets`, `GET /markets/{pda}`, `GET /markets/{pda}/state?fresh=1` (API §3).
- Discover UI with trust attributes, truncated-name marker, cache age, stale banner, room counts.
- `marketState` wrapper to compute `probability_yes` and liquidity from cache.

**Dependencies:** S1.

**Acceptance criteria**
- Discover lists real curated Devnet markets with source, slot, retrieval time (PRD §4.1).
- Markets with other mints, groups or authorities are never stored or are flagged `unlisted`; foreign-mint accounts are rejected (fixture based on G1's 332 mismatches).
- With the RPC blocked, the API serves cache with `stale: true`; `?fresh=1` returns `503`, not cached data.
- No endpoint returns a description or category field the protocol does not provide.
- No browser code performs `getProgramAccounts` (lint/grep test).

**Automated tests:** decode golden test using a stored raw account (443 bytes) from the evidence run; filter tests (wrong owner, wrong size, wrong discriminator, wrong mint, group set); fake-RPC tests for 429, timeouts and stale fallback; rate-limit bucket test; `probability_yes` vs `marketState` golden.

**Manual verification:** compare three markets' PDA, authority, reserves and `end_ts` on Solscan (Devnet) with the Discover card.

**Known risks:** A10; poller load on public RPC (R4); the builder wallet may have no markets until created (market creation happens outside the app, per scope). **Dependency:** the team must create at least two demo markets with 50 mUSDC liquidity from the builder wallet before S5/S7 tests (a manual step outside this plan's code).

**Size:** L.

### S3. Rooms, membership, event log, WebSocket

**Deliverables**
- Migrations: `rooms`, `memberships`, `room_invites`, `room_events` (DM §5).
- Room create/list/get/patch, invites create/accept/revoke, member removal (API §4).
- Event append with per-room `seq`, hash chain, idempotency (ARCH §5.4, §5.5).
- WebSocket hub: subscribe/replay/resync, presence, ordered fan-out, membership re-check (API §9).
- UI: Rooms index, Room shell, member strip, invite dialog, live Timeline tab, connection status banner.

**Dependencies:** S1, S2.

**Acceptance criteria**
- Two browsers (two wallets) join one room via an invite; both see each other, and both see the same timeline in the same order (PRD §4.2).
- Killing and restoring the connection replays missed events with no duplicates and no gaps.
- Non-member requests return `404`; removed members stop receiving events.
- The `retention_and_visibility` notice must be acknowledged before a room is created or an invite accepted; the composer shows "Posting as <wallet>, visible to room members, kept permanently" (API §1.7).
- Duplicate `client_request_id` creates one event.
- Invites: token in the URL fragment, accepted via request body, atomic accept (exactly `max_uses` succeed under concurrency; accept vs revoke consistent); token absent from logs, `Referer` and the URL after load; `Referrer-Policy: no-referrer`.
- WebSocket: exact Origin, `hello` + CSRF token required before subscribe; cross-origin and sibling-subdomain upgrades rejected.
- A room can only be created for an eligible curated market.

**Automated tests:** concurrency test (N parallel writes → gap-free `seq`, valid hash chain); idempotency test; WS tests (ordering, replay, resync_required, drop on removal, origin rejection); authorization matrix for room endpoints; Playwright two-context test.

**Manual verification:** two real wallets, two browser profiles; invite, join, refresh, check persistence.

**Known risks:** WS behind a proxy/host (**A6**); in-process hub assumes one instance (**A5**).

**Size:** L.

### S4. Theses, evidence, challenges

**Deliverables**
- Migrations: `theses`, `thesis_revisions`, `assumptions`, `evidence`, `thesis_evidence`, `challenges`, `challenge_responses` with CHECKs and triggers (DM §5.2 to §5.4).
- Endpoints (API §5), derived `disputed` flag, retraction, revision flow.
- UI: Dissent board (YES/NO columns), thesis editor with assumptions, evidence composer per class, challenge drawer, responses, badges, struck-through retractions.

**Dependencies:** S3.

**Acceptance criteria**
- Participant A submits a YES thesis and B a NO thesis in one room; each sees the other's within a second; both survive refresh (PRD §4.2).
- Evidence of each class renders its badge; invalid field combinations are rejected by API and DB.
- B challenges A's assumption; A responds; the item shows "answered" without any edit to A's content.
- B cannot revise or retract A's thesis (API and DB).
- Marking evidence disputed shows the derived disputed flag, and only the challenger can clear it.

**Automated tests:** DB CHECK tests for evidence classes (DM §13); authorship tests; challenge-pair validity matrix; reducer tests replaying event logs; Playwright journey steps 5 to 7.

**Manual verification:** run steps 5 to 7 of the PRD journey with two real wallets.

**Known risks:** UI scope creep (rich annotations are P1); text sanitization.

**Size:** L.

### S5. Snapshots

**Deliverables**
- Migration `market_snapshots` with hash recompute trigger and immutability (DM §4.2).
- Snapshot capture: fresh RPC read, guards, optional second-provider cross-check, hash per ARCH §8.2, `snapshot_captured` event.
- Endpoints (API §6): create/list/get/raw; verification endpoint for snapshots (hash recompute + identity checks + "not checkable" list).
- UI: capture button, pinned snapshot in the room, Snapshot Inspector (raw bytes, preimage, hash).

**Dependencies:** S2, S3. S4 for evidence of kind `observed`.

**Acceptance criteria**
- Both participants inspect the same snapshot, with slot, retrieval time, provider label, raw bytes and hash (PRD §12.3).
- A third party can recompute the hash from `GET /snapshots/{id}/raw` using a documented 10-line script (included in the repo docs).
- UPDATE/DELETE on snapshots fails for the app role; a forged hash insert fails.
- Capture when the RPC is down fails with `503`; no cache copy is stored as a snapshot.
- Market must be the room's market.
- Snapshot records `corroboration` (`two_provider` or `single_source`) computed over **immutable identity fields only** (TERM §3.2). A disagreement on identity fields fails the capture with `409 identity_disagreement`; differing slots with equal identity fields are expected and are **not** a disagreement.
- The snapshot page separates integrity (hash recompute), identity consistency (current read) and authenticity (not established for volatile fields) (TERM §5). The word "authentic" does not appear in the UI.
- **A41** is resolved by a source search before S5 completes: every instruction that can write `authority`, `market_id`, mints, `vault`, `start_ts` or `end_ts`; any field found mutable moves to the volatile list.

**Automated tests:** hash vector test (fixed bytes + slot → fixed hash); trigger tests; immutability test; fake-RPC failure test; decode-after-capture equality.

**Manual verification:** capture a snapshot of a real demo market and compare `authority`, `market_id`, mints and `end_ts` to Solscan; recompute hash with the script.

**Known risks:** A14 (historical re-verification impossible); A29 decode semantics.

**Size:** M.

### S6. Simulation engine, scenarios, comparison

**Deliverables**
- `packages/pmamm`: `reservesFromPrice`, state-at-`as_of`, quote adapter over the vendored curve code, reserve update per trade (A17), canonical serialization/hashing, engine version string.
- Migrations: `scenarios`, `scenario_revisions`, `simulations` with triggers (DM §6).
- Endpoints (API §6): create, revise, fork, list, get, compare, preview.
- UI: Scenario tree, typed assumption editor, simulation panel with badges and disclosures, compare view with diff.

**Dependencies:** S5, S4 (for linking scenarios to theses via evidence/assumptions, optional), S2 (decode).

**Acceptance criteria**
- Two forks from one snapshot; changing one (new revision) leaves the other, and the snapshot, byte-identical (PRD §4.3).
- Every fork records its parent; lineage is displayed from root.
- The same inputs run twice give identical `output_hash`; recomputation after restart matches.
- Hypothetical, observed and simulated values appear under distinct keys and badges everywhere; there is no way to enter a probability that is displayed as market price.
- Simulations list their assumptions and limitations (ARCH §8.4).
- Compare shows deltas for two or three forks and refuses mixed-snapshot comparison without an explicit flag.

**Automated tests (the gate for this slice):**
1. `reservesFromPrice` against `oracle/test_vectors.json` `reserves` (tolerance 1e-9), invariant residual, round trip, live-snapshot consistency (ARCH §8.4 gates 1 to 4).
2. Quote adapter equals vendored `quoteSwap` on stored snapshots for all six directions; G1 values (1,000,000 → 1,474,901; 10,000,000 → 10,297,662; 100,000,000 → 19,533,168; `yesToUsdc` 1,000,000 → 42,472) reproduce on the stored snapshot of market `3wW37b…` taken at the same `now` (note: the snapshot used must be re-captured in S5 and the expected values re-derived from the helper at that capture, because the live pool state may have changed since G1).
3. Property tests: `liquidity_scale` keeps price and scales output linearly in depth where expected (**A16**); trades monotonic (more input, more output, higher average price); price stays within `(0,1)`.
4. Reserve update per direction vs `oracle` `swap` vectors (**A17**); if not validated, multi-trade is disabled and the test asserts the API rejects more than one trade.
5. Determinism: run on two Node majors in CI (**A19**); identical `output_hash`.
6. Independence test: mutate scenario A through every API path; B and snapshot unchanged.
7. Input hash: key order and whitespace differences do not change `input_hash` (canonical JSON).

**Manual verification:** create the PRD example: snapshot at current price, Fork A with a hypothetical probability 72%, Fork B with a liquidity assumption; compare; re-run after refresh and confirm identical hashes.

**Known risks:** A15, A16, A17, A18, A19 (all in-slice gates); modeling hypothetical states may be misread by users; mitigated by badges and disclosures.

**Size:** L (the highest-risk slice; start the `reservesFromPrice` and golden tests first).

### S7. Execution (server-derived terms, canonical message, durable relay, individual signing) (revision 3)

**Deliverables**
- Migrations: `execution_intents`, `intent_preparations`, `transactions`, `relay_outbox`, `signature_attachments` with the CHECKs, the partial unique index and the role-based transition trigger (DM §7, §1).
- `packages/txspec`: `TransactionSpec` builder, canonical message compiler, and the **independent** `validateTransaction` implementing every rule in SEC §17.2 (serialization, signatures, header, account keys and metas, lookup tables, instructions, programs, token program, equality) with its own test suite; shared guard module.
- API endpoints (API §7): intents create, **prepare** (re-read, re-quote, compile, server simulation), submissions (full validation, approval re-check, one-transaction outbox insert), abandon, attach-signature, get/list, intent links. The API **never sends to the chain**.
- `apps/worker` relay loop: claim with lease, send exact stored bytes, rebroadcast identical bytes, reconcile interrupted sends, honor `approval_expires_at`, dead-letter with reason (ARCH §9.6).
- Client: `TradeReview` showing server terms and a **summary decoded from the message bytes** (`decodeMessage.ts`), wallet `signTransaction`, status UI (`queued → submitted → confirmed → finalized | failed | rejected | expired`), the wallet-review-limits notice (TERM §10). No client-side quote authority.
- Lint/static rules: execution code only under `features/execution`; no signing code in `apps/api` or `apps/worker`; `client_advisory` never read by decisions; the summary component does not import `spec_summary`.
- Frontend delivery integrity: CSP, no third-party scripts, build hash published as release evidence only (ARCH §9.8).

**Dependencies:** S1, S2, S0 spikes 6, 7, 8 (S5/S6 only for provenance links). G5 authorization for any real submission.

**Acceptance criteria**
- Participant A and Participant B each trade the same market from different wallets; each signature, wallet and intent belongs to its own user (PRD §4.4). (G5, real Devnet.)
- The server alone derives `terms` and `min_output`; there is no request field that sets them; a fabricated client quote changes nothing (test).
- `prepare` re-reads the market and re-quotes; ineligible, near-expiry, resolved, blocked-authority, stale (> 60 s) and materially moved quotes (beyond tolerance or below the reviewed minimum) invalidate the intent and require a new review. No silent re-quote (tests).
- A signed transaction is stored for relay only if it passes **every** rule of SEC §17.2, including the whole-transaction checks (signature count and validity, header, writable set, Token-2022 rejection, lookup-table rejection, canonical serialization). The unexpected-instruction test and the rest of §17.4 pass at the server and in the browser decoder.
- At `submissions`, an expired approval, a resolved or blocked market, a balance below `amount_in`, a missing input ATA, or a quote below the reviewed minimum each returns `409 approval_invalid` and nothing is stored for relay.
- **Durable relay recovery (all required):**
  1. Killing the API after the database commit and before the HTTP response leaves exactly one `queued` transaction and outbox row; retrying the same signed bytes returns `200` with the existing row.
  2. Killing the worker after the RPC send and before recording `sent` leaves a `sending` row with an expired lease; on restart the worker queries both providers, finds the signature, and marks it `sent`. It sends no second, different transaction.
  3. Killing the worker before the send leads, after lease expiry, to a single send of the identical stored bytes.
  4. A row whose `approval_expires_at` has passed is never sent: outbox `dead` (`approval_expired`), transaction `expired`.
  5. Rate limits and timeouts (429) retry with backoff and never change the stored bytes.
  6. `signed_tx` cannot be updated by any runtime role (permission test).
  7. At most one transaction per intent is in `queued`, `submitted` or `confirmed` (unique-index test under concurrent submissions).
- A trade cannot be started from a room event; supporting a thesis creates no intent or transaction rows (test).
- The review screen shows market, outcome, amount, fee, `min_output`, slippage, network, accounts and the message fingerprint, derived from the decoded bytes, before the wallet prompt.

**Automated tests:** SEC §17.4 and §17.5 suites; relay recovery tests above (fake RPC and fault injection by killing processes in a test harness); guard unit tests with a fake RPC (server-side mainnet genesis); intent state-machine and role-transition tests; DB CHECK, unique-index and grant-matrix tests; route lint; static tests for no server signing and no key storage; client tests with a mock wallet adapter and generated test keys only.

**Manual verification (G5, Devnet, real test wallets, separate authorization):** swap 1 mUSDC YES from wallet A and wallet B; confirm both on Solscan; confirm each wallet's signed bytes equal the approved bytes (**A38**); wrong-network wallet with a throwaway empty wallet (**A34**); force a slippage failure and confirm `6007` is recorded as `failed`; confirm fee and balance deltas (**A23**) and extend or confirm the landed-transaction allow-list in SEC §17.2 rule 13 under review.

**Known risks:** A21, A23, A26, A35 to A38, A42, faucet availability (G1 R8), wallet-specific behavior, ATA rent, compromised-frontend residual (RR-2, RR-3, RR-17), worker as authority (RR-16).

**Size:** L to XL (2 to 3 days; the message validator, prepare, outbox and worker add about two days over revision 1).

### S8. Verification and Portfolio (revision 3)

**Deliverables**
- Worker: level-triggered reconciler (select-pending with `SKIP LOCKED`, restart-safe, startup reconciliation), the check list and result states of ARCH §10.2, generic observation (§10.2a), identity and snapshot integrity checks (§10.3), nightly integrity job; `verifications` migration with its CHECKs (DM §7).
- Endpoints (API §8) and Verification UI (intent transaction, generic signature observation, snapshot, market, scenario lineage); Portfolio endpoint and UI.
- Copy: the standing sentence "Conviction verifies only transactions linked to a Conviction intent" (TERM §6) and the `verified` definition (TERM §4.2).

**Dependencies:** S7, S5, S6.

**Acceptance criteria** (terms are TERM §3 to §6; each result name below is a database value)
- A transaction moves `queued → submitted → confirmed → finalized` (or `rejected`, `failed`, `expired`) only by worker observation; `queued` means persisted and waiting, `submitted` means sent; failed transactions show the decoded error (PRD §4.4).
- **`verified` exists only for `intent_transaction`** and only with `corroboration = two_provider` at `finalized` (all checks in ARCH §10.2). One provider → `single_source`; disagreement → `unverifiable`; no answer → `unavailable`; contradicting the intent → `mismatch`; landed with an error → `failed`. The database rejects any other combination (DM test 17).
- A signature that is not linked to an intent receives only `observed`, `observed_single_source`, `not_found`, `unverifiable` or `unavailable`, and the page says it makes no claim about intent (API §12 item 12).
- The landed transaction is re-validated with `validateTransaction`, including the landed-only rule 13; an inserted inner instruction gives `mismatch`.
- **Verification recovery:** restarting the worker mid-polling resumes every non-terminal transaction from the database without losing or duplicating results; a provider outage leaves transaction state unchanged and appends at most one `unavailable` row per 5 minutes; a recheck with the same inputs appends a row and the latest-row rule picks it up; a backlog older than 120 s raises an operator alert.
- The snapshot page separates integrity, identity consistency and authenticity (TERM §5), and lists the fields that cannot be re-verified. A market-identity check returns `identity_unverifiable` (not `identity_mismatch`) when the two providers return different identity fields (test with fake providers: agree-and-match, agree-and-differ, disagree, one down, both down). The lineage page shows `consistent` or `inconsistent` with label `RECORDED`.
- No UI or API text contains a banned phrase (TERM §7); the copy lint passes.
- The Verification page shows each check with observed versus expected and provider and slot, a Solscan link, the three-axis legend (provenance, corroboration, verification result) and the meaning text of TERM §4.2.
- Portfolio shows only the caller's balances (with slot and corroboration) and intents.

**Automated tests:** verifier against recorded RPC responses for success, failure (`6007`), expiry, one provider down, both down, content disagreement, and a signature not linked to an intent; kill-and-restart reconciliation test; landed transaction with an inserted instruction → `mismatch`; the DB CHECK matrix; copy/label lint; lineage and simulation recompute tests; integrity job detects a deliberately corrupted row; `purge_operational()` removes only expired operational rows.

**Manual verification (G5):** verify the two S7 transactions on the page and independently with Solscan and a manual `getTransaction` call; check balance deltas by hand (resolves **A23**).

**Known risks:** A23, A24, A43 (provider content comparability), RPC disagreement noise.

**Size:** L.

### S9. Showcase hardening (G6)

**Deliverables**
- Scripted demo (steps 1 to 13 of the PRD journey) with prepared demo markets (builder wallet), pre-funded participant wallets, pre-created room state option for recovery.
- Failure-path demonstrations: RPC outage banner, stale quote, failed transaction, reconnect.
- Disclosure review against SEC §16 (items 1 to 12, including wallet confirmation, retention, observation versus verification, snapshot authenticity and evidence limits); copy audit for overclaims; allow-list CLI dry run (SEC §10a); dependency disposition re-check (SEC §18).
- Deployment (single host), daily backup and one restore test, health checks, load test of two participants plus ten spectators.
- README with run, test, verification and limitation sections; evidence pack for judges (hash recompute script, simulation reproduction script).

**Dependencies:** S4 to S8.

**Acceptance criteria:** the PRD §12 showcase list passes, each item with a recorded check:
1. Two separate participants access the same room.
2. Contradictory theses.
3. Both inspect the same immutable snapshot.
4. They independently create and compare forks.
5. Scenario outputs reproducible (rerun and hash compare).
6. At least one on-chain transaction demonstrated (if the protocol/environment allows).
7. The transaction checked against its intent by the verifier and cross-checked by hand on Solscan (PRD wording "independently verified"; the product term is `verified`, TERM §4.2).
8. Research history inspectable.
9. No unsupported protocol capability represented as functional (explicitly: no oracle, no resolution, no market creation UI).

**Automated tests:** full Playwright run of the journey with mocked wallet adapter + a Devnet run with real wallets recorded manually; backup/restore script.

**Manual verification:** rehearsal twice with fresh browser profiles; offline fallback plan (screenshots are not a substitute; the recorded verification and reproducible scripts are).

**Known risks:** external dependencies on the day (RPC, faucet); mitigated by pre-funding and a second RPC.

**Size:** M to L.

### S10 (P1, optional). AI assistant, invite polish, extras

Only after S9 passes. Items in order: AI drafts per ARCH §11 (evidence suggestions with sources, contradiction/assumption finder, activity summary); polished invite links UI; liquidity visualization; additional simulation model. Each requires its own mini-spec and must not weaken any acceptance criterion above. **Cut first when time is short.**

## 5. Test strategy summary

| Layer | Tooling | Scope |
|---|---|---|
| Unit | Vitest | Hashing, canonical JSON, math (`pmamm`), reducers, guards, validators |
| Contract | Vitest + supertest | Every endpoint against API §12 |
| Database | Vitest + real Postgres | Constraints, triggers, role permissions, concurrency |
| Property | fast-check | Simulation invariants, idempotency |
| Fake RPC | Local mock | 429, timeouts, wrong genesis, wrong mint, stale |
| Fault injection | Test harness that kills api and worker processes | Durable relay and verification recovery (S7, S8) |
| Copy lint | Static scan | Banned phrases (TERM §7) |
| E2E | Playwright, two contexts | Journey steps with a mock wallet adapter |
| Devnet manual (G5) | Real wallets | Two-wallet trades, wrong network, failure recording, verification |
| Security | Static checks + negative tests | SEC §14 |

CI rules: tests run on a clean database; golden files are checked in and updated only with a reviewed diff; the evidence-repro script is run on demand, not in CI (it hits public RPC).

## 6. Traceability: PRD → slices

| PRD requirement | Slice(s) |
|---|---|
| Unified shell | S1, S3 |
| Wallet connection | S1, S7 |
| Real market discovery | S2 |
| Persistent rooms, two-participant collaboration | S3 |
| Competing theses, evidence, challenges | S4 |
| Immutable snapshots | S5 |
| Scenario forks, deterministic comparison | S6 |
| Individual transaction workflow | S7 |
| Transaction verification | S8 |
| Research provenance | S5, S6, S8 |
| Showcase criteria | S9 |

## 7. Recommended order and what runs in parallel

1. S0 (G3), with all spikes.
2. S1.
3. In parallel: **Track A** S2 then S5 then S6; **Track B** S3 then S4; **Track C** (after S2) S7.
4. S8 once S5 to S7 are demoable.
5. S9.
6. S10 only if S9 is green.

For a single engineer: S0, S1, S2, S3, S4, S5, S6, S7, S8, S9 in that order, keeping `reservesFromPrice` and the golden tests (S6) and a first manual two-wallet swap (S7 spike) as early checkpoints so that A17 and A26 are known by the middle of the plan.

## 8. Cut line (if time is short)

Never cut: S1 to S5, S7, S8 (core), S9.
Cut in order:
1. S10 entirely.
2. Compare view for three forks (keep two).
3. Multi-trade simulations (single trade only; already the fallback if A17 fails).
4. Portfolio beyond ATA balances.
5. Nightly integrity job (keep the on-demand check).
6. Presence indicators (keep persistence and live events).
7. Second-provider cross-check at snapshot time (keep it in the verifier).

Items that must **not** be cut because they carry the product's honesty claims: provenance badges, corroboration labels, resolution disclosure, guard checks, snapshot/immutability triggers. If the S7 and S8 controls cannot be built in time, execution is not shipped (section 0).

## 9. Definition of done for each slice

- Acceptance criteria demonstrated; automated tests green on a clean checkout.
- Every new assumption marked and resolved or recorded in ARCH §13.
- No label in the UI implies a stronger claim than the data supports (TERM §7) (copy review).
- No new secret or key handling beyond SEC §11.
- A short demo note (what was run, on which data, with which wallets) saved with the slice.

## 10. Implementation dependencies (checklist for G3)

- [ ] Helius and OrbitFlare accounts, keys as environment variables only, and `docs/rpc-providers.md` (**A8**).
- [ ] Builder wallet address and at least two demo markets (50 mUSDC liquidity) created by the team outside the app (**A11**; G1 §11 item 4).
- [ ] Two participant test wallets with Devnet SOL and mUSDC (funded by their owners; the faucet is third-party, G1 R8).
- [ ] Hosting target for web, api and Postgres (single host acceptable).
- [ ] RPC exposure: decided in rev 2 (all submissions via the API relay; **A7** closed).
- [ ] Hackathon deadline and submission requirements (**A27**).
- [ ] Product confirmations: slippage bounds (A20), `PREPARE_TOLERANCE_BPS` and `QUOTE_MAX_AGE` (A35), intent privacy default (A32). Retention (A31) is decided for V1 in DM §8.
- [ ] Owner roles for residual risks RR-1 to RR-18 assigned to laole and ema (**A40**).
- [ ] Official deadline, month, year and timezone; and the team's decision on the section 0 conflict (**A27**).
