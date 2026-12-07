# Conviction G2: API Contracts

- Status: **revision 3.1** (see `G2-revision-notes.md`). Provenance, corroboration and verification vocabulary: `G2-canonical-terminology.md` (**TERM §n**).
- Companion to `G2-system-architecture.md` (ARCH) and `G2-data-model.md` (DM). Protocol facts cite G1.
- Base path `/v1`. JSON over HTTPS, UTF-8. WebSocket at `/v1/ws`.
- This is a contract specification. Field names are normative; Zod schemas in `packages/domain` are generated from it in S1.

## 1. Conventions

### 1.1 Authentication, cookies and CSRF (revision 2; sessions updated in revision 3)
- **Single origin.** The browser talks to one origin; the web host reverse-proxies `/v1/*` and `/v1/ws`. No CORS is configured (cross-origin requests are not supported), so there is no wildcard or credentialed-CORS surface.
- Session cookie `__Host-cv_session`: opaque random token; `HttpOnly; Secure; SameSite=Lax; Path=/`; **no `Domain` attribute** (host-only; the `__Host-` prefix makes browsers enforce this), so sibling subdomains cannot set or read it. Only its SHA-256 is stored (DM §3).
- **CSRF defense is two independent mechanisms, both required** on every state-changing request (`POST/PUT/PATCH/DELETE`):
  1. **Strict Origin check:** `Origin` must be present and equal to the configured web origin. Missing, `null`, or any other value → `403 csrf`. `Referer` is not used as a fallback.
  2. **Session-bound CSRF token:** header `X-Conviction-CSRF: <token>` where `token = base64url(HMAC-SHA256(csrf_secret, session_id))`, returned by `GET /v1/me` and `POST /auth/verify`. Compared in constant time. A static value is not accepted.
  SameSite=Lax is defense in depth, not relied on alone. Unauthenticated endpoints (`/auth/nonce`, `/auth/verify`) apply the Origin check and are protected by the single-use nonce; `/invites/accept` requires a session and the CSRF token.
- **WebSocket:** the upgrade requires the exact `Origin` and the session cookie; a missing/`null` Origin is rejected with `403`. Because the browser sends cookies on a cross-site WebSocket handshake regardless of SameSite=Lax in some contexts, the Origin check is the control; additionally the first client message after upgrade must be `{ "t": "hello", "csrf": "<token>" }` and no subscription is honored before it (**tests: cross-origin and untrusted-sibling-subdomain upgrade attempts**).
- Wallet identity is **only** the session's wallet. No endpoint accepts a "user id" or "wallet" field as the actor; where a wallet appears in a body it is compared with the session wallet and rejected on mismatch (`403 wallet_mismatch`).

### 1.2 Ids, amounts, times
- Ids: UUID strings. Solana addresses: base58 strings. Signatures: base58.
- All token/raw amounts and slots are **decimal strings** (`"10000000"`), never JSON numbers.
- Times: RFC 3339 UTC strings. Unix seconds are integers only where the chain defines them (`end_ts`, `as_of_unix`).
- Hashes: lowercase hex, 64 chars.

### 1.3 Errors
Problem-details style:

```json
{ "type": "https://conviction.dev/errors/guard_failed",
  "code": "guard_failed", "status": 409,
  "title": "Cluster guard failed",
  "detail": "Wallet RPC genesis hash does not match Devnet.",
  "request_id": "…", "fields": [{"path":"amount_in_raw","message":"must be > 0"}] }
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `validation_error` | Schema/semantic validation failed (`fields` present) |
| 401 | `unauthenticated` | No/expired session |
| 403 | `forbidden`, `csrf`, `wallet_mismatch`, `not_member`, `not_author` | Authorization failed |
| 404 | `not_found` | Also used when a non-member probes a room (no existence leak) |
| 409 | `idempotency_conflict`, `room_closed`, `guard_failed`, `intent_state`, `market_not_eligible`, `live_attempt_exists`, `notice_required`, `stale_terms`, `terms_changed`, `ineligible`, `approval_invalid`, `approval_expired`, `message_mismatch`* | State conflict (*`message_mismatch` is returned as `403`) |
| 422 | `unsupported` | Valid shape but unsupported operation (for example multi-outcome market) |
| 429 | `rate_limited` | `Retry-After` header set |
| 502/503 | `rpc_unavailable`, `rpc_inconsistent` | Chain data unavailable; never replaced with fabricated values |

### 1.4 Idempotency
Write endpoints in rooms require `client_request_id` (UUID) in the body. Replays return the stored response with `200` (original `201` becomes `200` + header `Idempotent-Replay: true`) and the same `seq`. Same id with a different body hash: `409 idempotency_conflict`. Intent creation uses `request_id` (DM §7).

### 1.5 Pagination
Cursor pagination: `?limit=50&cursor=<opaque>`; response `{ "items": [...], "next_cursor": "…"|null }`. Max `limit` 100.

### 1.6 Provenance envelope (vocabulary: TERM §2, §3)
Anything derived from chain, simulation or Conviction records carries a `provenance` object so the UI cannot render a value without its class:

```json
{ "class": "observed | hypothetical | simulated | recorded | claim | sourced",
  "ai_assisted": false,
  "slot": "529772389", "retrieved_at": "2026-12-05T14:24:33Z", "source": "solana-devnet rpc:primary",
  "corroboration": "two_provider | single_source | none",
  "snapshot_id": "…", "hash": "…" }
```
`corroboration` is present only on chain observations (TERM §3). No provenance class carries a verification claim; verification results are a separate axis (TERM §4). `ai_assisted` is a modifier, never set on `observed` content.

### 1.7 Notices (retention and visibility; Devnet and resolution)
- `GET /v1/me/notices` → `{ "required": [ {"kind":"retention_and_visibility","version":"1","text":"…","acknowledged":false}, {"kind":"devnet_and_resolution","version":"1","text":"…","acknowledged":false} ] }`.
- `POST /v1/me/notices/{kind}/ack` `{ "version": "1" }` → `204`; stored in `notice_acknowledgements` (DM §3).
- `retention_and_visibility` must be acknowledged before `POST /rooms` and before `POST /invites/accept`; `devnet_and_resolution` before the first `POST /execution/intents`. Otherwise `409 notice_required` with `{kind, version}`.
- The `retention_and_visibility` text states: contributions and the wallet address that made them are visible to all members of the room and are kept permanently; there is no deletion in V1; do not post personal data. The UI also shows "Posting as <wallet>, visible to room members, kept permanently" beside every composer (acceptance test, plan S3/S4).

## 2. Auth

### Message format and encoding (normative)
The signed text is exactly the following, UTF-8, LF line endings, no trailing newline, fields in this order, with `<…>` replaced by the server:
```
<domain> wants you to sign in with your Solana account:
<address>

Sign in to Conviction (Devnet). This signature does not authorize any transaction or transfer.

URI: <origin>
Version: 1
Chain ID: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1
Nonce: <nonce>
Issued At: <RFC 3339 UTC, whole seconds, Z>
Expiration Time: <Issued At + 5 minutes>
```
- The Chain ID line uses the first 32 characters of the Devnet genesis hash (CAIP-2 style) and is a constant. **[A45]** the exact line format is checked against the wallet-adapter sign-in helper in G3.
- The server stores the rendered text in `auth_nonces.message_text`. **The client never sends the message back.** It sends the `nonce` and the signature; the server reads the stored text and verifies against it, so the client cannot influence what was signed.
- `address`: base58 text that decodes to exactly 32 bytes. `signature`: **standard base64 (RFC 4648, padded) only**, decoding to exactly 64 bytes. Anything else → `400 validation_error`.
- Verification: ed25519 detached verification of the stored message's UTF-8 bytes under the 32-byte public key (`tweetnacl`). The wallet signs the raw bytes it was given by `signMessage`; wallets that wrap or prefix the message (some hardware-wallet off-chain message formats) are unsupported in V1 (**A25**).

### `POST /v1/auth/nonce`
Request `{ "address": "<base58>" }`. Rate limits: 10/min/IP, 5/min/address. Response `{ "nonce": "<22-char base64url>", "message": "<the text above>", "expires_at": "…" }`. Any caller may request a nonce for any address; the nonce is useless without that address's signature. No transaction is requested (D16).

### `POST /v1/auth/verify`
Request `{ "address": "…", "nonce": "…", "signature": "<base64>" }`. In **one database transaction**:
1. `SELECT … FOR UPDATE` the nonce row; require it exists, is bound to `address`, `consumed_at IS NULL`, `expires_at > now()`, `failed_attempts < 5`. Otherwise `401 nonce_invalid` (identical response for all causes).
2. Verify the signature over `message_text`. On failure increment `failed_attempts` (the nonce dies at 5) and return `401 invalid_signature`.
3. On success: `UPDATE auth_nonces SET consumed_at = now() WHERE nonce = $1 AND consumed_at IS NULL` must affect exactly one row (the row lock already serializes concurrent attempts); upsert `users` and `wallets`; create a **new** session with a fresh random token; revoke the session presented in any existing cookie (`replaced_session_id`, fixation defense) and revoke the oldest session if the user would exceed 5.
Response `200 { "user": {"id","display_name"}, "wallet": "<address>", "expires_at": "…", "csrf_token": "…" }` + `Set-Cookie: __Host-cv_session=…`. The verification failure path never reveals which check failed. Per-IP limit 10/min.

### `POST /v1/auth/logout` → `204`; revokes the session and clears the cookie.
### `GET /v1/me` → `{ user, wallet, session: {expires_at}, csrf_token }`.
### `PATCH /v1/me` `{ "display_name" }` → updated user. Display names are cosmetic; every contribution shows the wallet.

### Session security summary
Opaque 256-bit random token; only SHA-256 stored; `HttpOnly; Secure; SameSite=Lax; Path=/`, `__Host-` prefix, no `Domain`; 12 h absolute and 1 h idle expiry; new token at every sign-in; old session revoked; at most 5 live sessions per user; logout revokes server-side; wallet change in the browser blocks write and execute controls until the user signs in again (SEC §3.2). Execution does not require a fresh signature in V1 (step-up authentication is deferred, D-6).

## 3. Markets (read-only)

### `GET /v1/markets`
Query: `status=open|expired|resolved|all` (default `open`), `trust=curated|all` (default `curated`), `q` (substring of name), `cursor`, `limit`.
Response item:
```json
{
  "pda": "…", "market_id": "148887192403815",
  "question": "Will Alexandria Ocasio-Cortez win the 2028 Democratic presidenti",
  "question_truncated": true,
  "protocol": { "name": "pm-AMM", "program_id": "GV1F…N16y", "network": "solana-devnet", "collateral_mint": "3WQ8…UEWZ" },
  "status": { "resolved": false, "winning_side": null, "expired": false, "end_ts": 1857…, "seconds_left": 0 },
  "trust": { "authority": "…", "authority_status": "curated", "authority_label": "…",
             "resolution_control": "market_authority_only", "resolution_verified": false,
             "note": "Outcome is set by the market authority. Conviction does not verify resolution correctness." },
  "state": {
    "probability_yes": "0.1705", "liquidity": { "reserve_yes_raw": "497663", "reserve_no_raw": "43491", "l_eff": "476975" },
    "provenance": { "class": "observed", "slot": "…", "retrieved_at": "…", "source": "solana-devnet rpc:primary", "stale": false, "age_seconds": 12, "tier": "cache" }
  },
  "rooms": { "count": 2 }
}
```
Notes: `probability_yes` is computed by the pinned `marketState` at `retrieved_at`'s time basis and labeled `cache` tier; it is **not** a snapshot. If the RPC is unavailable, items are returned from the last cache with `stale: true` and the true `retrieved_at`. Fields the protocol does not provide (description, category, resolution source) are **absent**, never defaulted.
`question_truncated` is true when the name is exactly 64 bytes (G1 §5).

### `GET /v1/markets/{pda}` → single market (same shape) plus `rooms: { count, mine: [ {id, title} ] }` where `mine` lists only rooms the (optional) session belongs to.

### `GET /v1/markets/{pda}/state?fresh=1`
Fresh read for pre-trade quoting (ARCH §9.3). Rate limited (10/min/user, shared per-market cache of ≤ 2 s).
```json
{ "market_pda": "…", "raw_account_b64": "…", "slot": "…", "retrieved_at": "…",
  "genesis_hash": "…", "guards": { "owner_is_program": true, "collateral_ok": true, "binary": true, "authority_status": "curated", "resolved": false, "expired": false },
  "provenance": { "class": "observed", "tier": "live" } }
```
`503 rpc_unavailable` if no fresh read can be made. Never served from the 60 s cache.

### `GET /v1/config/public`
Returns the compile-time constants the client must use: `network`, `genesis_hash`, `program_id`, `collateral_mint`, `sdk_version`, `idl_sha256`, `engine_version`, `slippage_bounds`, `limits`. The client **compares** these with its own bundled constants and refuses to operate on mismatch (a consistency check, not a source of truth; guards also run server-side).

## 4. Rooms

### `POST /v1/rooms`
```json
{ "client_request_id": "…", "market_pda": "…", "title": "Is AOC the favourite?" }
```
Requires the `retention_and_visibility` notice (`409 notice_required` otherwise; §1.7). Checks: market exists in cache, authority eligible (`curated` unless `ALLOW_UNLISTED_MARKET_ROOMS`), binary, not resolved. Response `201`:
```json
{ "id": "…", "market_pda": "…", "title": "…", "status": "open", "role": "owner", "created_at": "…", "last_seq": "1" }
```

### `GET /v1/rooms`
Returns the rooms the caller belongs to. `?market_pda=…` filters to that market. Rooms are invite-only (D9): non-members never see titles or members. Discover shows only a per-market room **count** (`rooms.count` on `/markets`), and a user opens a room only through an invite.

### `GET /v1/rooms/{id}`
Room header, membership list (`user_id`, `display_name`, `wallet`, `role`, `status`), market summary.

### `GET /v1/rooms/{id}/state`
Hydration snapshot for the UI: `{ "as_of_seq": "123", "room", "members", "theses": [ {thesis, current_revision, assumptions[], evidence_links[]} ], "evidence": [...], "challenges": [ {challenge, responses[]} ], "snapshots": [...], "scenarios": [ {scenario, revisions[], latest_simulation} ], "intent_links": [...] }`. The client then subscribes with `after_seq = as_of_seq`.

### `PATCH /v1/rooms/{id}` (owner) `{ "title"?, "status"?: "open"|"closed", "client_request_id" }`.

### Invites
- `POST /v1/rooms/{id}/invites` (owner) `{ "expires_in_hours": 48, "max_uses": 1 }` → `201 { "invite_id", "url": "https://app/invite#<token>", "expires_at" }`. The token is returned **once**; only its hash is stored. **The token lives in the URL fragment** (`#…`), which browsers do not send to servers, proxies or logs and do not put in `Referer`.
- `DELETE /v1/rooms/{id}/invites/{invite_id}` (owner) → `204` (revocation takes effect immediately; an accept racing a revoke is decided by the atomic statement below).
- `POST /v1/invites/accept` (requires the `retention_and_visibility` notice) body `{ "token": "…" }` (token in the **body**, never the path or query) → `200 { "room_id", "role": "participant" }`. Atomic: one SQL statement `UPDATE room_invites SET uses = uses + 1 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() AND uses < max_uses RETURNING room_id`, then membership insert and event in the same transaction; at most `max_uses` accepts can ever succeed under concurrency. Errors `404 not_found` (unknown/expired/revoked/used up; indistinguishable), `409 already_member`.
- The invite page JavaScript reads the fragment, immediately calls `history.replaceState` to remove it, posts the token, and then redirects to the room. The invite page loads no third-party resources and is served with `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. The token is redacted by name from all logs and error reports (`token`, `invite`).
- `DELETE /v1/rooms/{id}/members/{user_id}` (owner removes, or self leaves) → `204`.

### `GET /v1/rooms/{id}/events?after_seq=N&limit=200` → ordered events (the same objects delivered over WebSocket).

## 5. Research

All endpoints below require active membership and an `open` room (`409 room_closed` otherwise) and a `client_request_id`. Each commits the entity and its `room_event` in one transaction and returns `{ ..., "seq": "k" }`.

### Theses
- `POST /v1/rooms/{id}/theses`
```json
{ "client_request_id": "…", "side": "YES",
  "title": "Name recognition keeps her on top",
  "body": "…", "confidence_bps": 6500,
  "snapshot_id": "…",
  "assumptions": [ {"text": "Primary calendar unchanged"} ] }
```
`confidence_bps` is the author's estimate that **their stated side** is correct (100..9900); it is not a market probability and is rendered with the `CLAIM` badge.
- `POST /v1/rooms/{id}/theses/{thesis_id}/revisions` (author only) → new revision; body same fields except `side`; may add assumptions and withdraw own assumptions (`withdraw_assumption_ids`).
- `POST /v1/rooms/{id}/theses/{thesis_id}/retract` (author only).
- `GET /v1/rooms/{id}/theses/{thesis_id}` → thesis, all revisions, assumptions per revision.

### Evidence
- `POST /v1/rooms/{id}/evidence`
```json
{ "client_request_id": "…", "kind": "sourced",
  "title": "Poll aggregate", "summary": "…",
  "source_url": "https://example.org/poll", "author_stated_retrieved_at": "2026-12-05T10:00:00Z",
  "quoted_content": "The text the author is quoting from the source (1 to 20,000 characters)" }
```
For `sourced` evidence the author submits the **quoted text**; the server computes `source_content_sha256` over its NFC-normalized UTF-8 bytes and returns it with `content_hash_origin: "author_submitted"` and `recorded_at`. The request carries no hash field (an author-supplied hash is rejected as an unknown field). The stored hash shows only what text was submitted; it does not show that the URL serves that text or that the text is true (TERM §9).
`observed`: `{ kind, title, summary, snapshot_id, observed_field }`. `claim`: `{ kind, title, summary }`. Any evidence, thesis revision, challenge, response or scenario revision published from an AI draft additionally carries `ai_draft_id` (P1); the server fills `ai_assisted`, `draft_content_hash` and `published_content_hash`, and rejects `ai_draft_id` with `kind: observed` (TERM §8). The server validates the exact field set per kind (DM §5.3); extra fields are rejected.
- `POST /v1/rooms/{id}/theses/{thesis_id}/evidence` `{ "evidence_id", "stance": "supports|contradicts" }`.
- `POST /v1/rooms/{id}/evidence/{evidence_id}/retract` (author only).

### Challenges
- `POST /v1/rooms/{id}/challenges`
```json
{ "client_request_id": "…", "kind": "challenge_assumption",
  "target_kind": "assumption", "target_id": "…", "body": "Calendar already changed in 3 states.",
  "evidence_id": null }
```
Allowed `(kind, target_kind)` pairs per DM §5.4. `contradictory_evidence` requires an existing `evidence_id` in the room.
- `POST /v1/rooms/{id}/challenges/{challenge_id}/responses` `{ "body" }`.
- `POST /v1/rooms/{id}/challenges/{challenge_id}/withdraw` and `/close` (challenge author only).

Derived field on evidence in all responses: `disputed: true|false` (open dispute challenges) with the list of challenge ids.

## 6. Snapshots and scenarios

### Snapshots
- `POST /v1/rooms/{id}/snapshots` `{ "client_request_id", "label"? }` → captures the room's market **fresh from RPC**. `201`:
```json
{ "id": "…", "market_pda": "…", "program_id": "GV1F…N16y", "network": "solana-devnet",
  "genesis_hash": "EtWT…ZBG", "slot": "529772389", "retrieved_at": "…", "block_time": null,
  "rpc_label": "primary", "commitment": "confirmed",
  "corroboration": "two_provider",
  "secondary_observation": { "label": "secondary", "answered": true, "slot": "529772391", "identity_fields_match": true },
  "assurance": { "integrity": "hash_recorded", "identity": "corroborated_at_capture", "authenticity": "not_established_for_volatile_fields" },
  "hash": "…hex…", "hash_version": 1, "label": "…",
  "decoded": { … }, "captured_by": {"user_id","wallet"},
  "provenance": { "class": "observed", "slot": "529772389" }, "seq": "57" }
```
Errors: `503 rpc_unavailable`, `409 market_not_eligible`, `409 identity_disagreement` (the two providers returned different immutable identity fields; nothing is stored). `corroboration` covers immutable identity fields only; the secondary slot normally differs from `slot`, which is expected (TERM §3.2). Rate limit: 6/min/user, 30/hour/room.
- `GET /v1/rooms/{id}/snapshots`, `GET /v1/snapshots/{id}` (member). `GET /v1/snapshots/{id}/raw` → `{ "raw_account_b64", "preimage": {…}, "hash" }` so a third party can recompute.

### Scenarios
- `POST /v1/rooms/{id}/scenarios`
```json
{ "client_request_id": "…", "name": "Poll shift to 72%",
  "parent": { "kind": "snapshot", "id": "…" },
  "assumptions": [ {"type":"hypothetical_price","price":"0.72","note":"…"},
                   {"type":"trade","direction":"usdcToYes","amount_in_raw":"10000000"} ],
  "config": { "as_of_unix": 1796480000, "slippage_bps": 100 } }
```
`parent.kind` is `snapshot` or `scenario_revision`. Server validates assumption ranges (DM §6.1), computes `input_hash`, runs the simulation, stores scenario + revision 1 + simulation, emits `scenario_created` (or `scenario_forked`) and `simulation_computed` in one transaction. `201`:
```json
{ "scenario": {"id","name","author","parent":{…},"root_snapshot_id"},
  "revision": {"id","rev_no":1,"assumptions":[…],"config":{…},"engine_version":"pmamm-sim/1.0.0+sdk0.2.0+node22","input_hash":"…"},
  "simulation": { "output": {…as DM §6.2…}, "output_hash": "…",
                  "provenance": { "class": "simulated", "inputs_observed_ref": {"snapshot_id","hash"} },
                  "limitations": ["float64_estimate","no_solvency_check","no_other_traders","authority_resolution"] },
  "seq": "58" }
```
`hypothetical_state` and `state_at_as_of` are separate keys; hypothetical values carry `"class":"hypothetical"` provenance.
- `POST /v1/rooms/{id}/scenarios/{scenario_id}/revisions` (author only) → new revision (+ new simulation). Same body minus `parent`.
- `POST /v1/rooms/{id}/scenarios/{scenario_id}/fork` (any member) `{ "client_request_id", "name", "revision_id"?, "assumptions"? }` → creates a **new** scenario whose parent is the chosen revision; assumptions default to a copy of the parent revision's.
- `GET /v1/rooms/{id}/scenarios` (tree), `GET /v1/scenarios/{id}` (all revisions, simulations, lineage).
- `GET /v1/rooms/{id}/scenarios/compare?ids=<rev_id>,<rev_id>[,<rev_id>]` →
```json
{ "snapshot": {"id","hash","slot"},
  "items": [ {"revision_id","scenario_name","author","input_hash","output_hash","assumptions":[…],"output":{…}} ],
  "deltas": [ { "against": "<first revision_id>", "revision_id": "…",
                "assumptions_diff": [ {"type":"hypothetical_price","from":null,"to":"0.72"} ],
                "output_diff": [ {"path":"trades[0].out","from":"10297662","to":"…"} ] } ],
  "all_same_snapshot": true }
```
Revisions from different root snapshots are rejected with `422 unsupported` ("compare requires a common snapshot") unless `?allow_mixed=1`, in which case the response sets `all_same_snapshot: false` and the UI shows a warning.
- `POST /v1/simulations/preview` (no persistence; rate limited 30/min): same body as scenario creation without name/parent id (takes `snapshot_id`); returns output labeled `"preview": true`. Not hashed, not linkable.

## 7. Execution (personal, never room-driven; revision 3)

Authorization: authenticated session; the intent belongs to the session user and wallet. No endpoint in this section accepts a room id as authority; `room_id`, `thesis_id` and `scenario_revision_id` are optional provenance links and require the caller's membership in that room.

**Trust rule for this section:** the request bodies below carry the user's *choices* (market, direction, amount, slippage). Everything else that matters (quote, `min_output`, accounts, message, simulation result) is derived by the server. Client-reported quotes, guard results and simulation results are accepted only into `client_advisory`, which no decision reads (DM §7).

### `POST /v1/execution/intents`
```json
{ "request_id": "…", "market_pda": "…", "direction": "usdcToYes",
  "amount_in_raw": "10000000", "slippage_bps": 100,
  "client_advisory": { "genesis_hash": "EtWT…ZBG", "wallet_pubkey": "…", "quote_out_raw": "10297662" },
  "provenance": { "room_id": null, "thesis_id": null, "scenario_revision_id": null } }
```
Server steps: (1) server RPC genesis hash equals the constant (G-2); (2) fresh market read and eligibility (G-5: curated authority, binary, not resolved, not expired, ≥ 120 s remaining); (3) `client_advisory.wallet_pubkey == session.wallet` (G-6); (4) user collateral ATA exists with enough balance for `usdcTo*`, or the user's input token balance suffices; (5) quote with the pinned engine at the fresh state; (6) `min_output = floor(out × (10000 − slippage_bps)/10000)`; (7) rate limit 20/hour/user. Any failure: `409 guard_failed` (and a stored `guard_failed` intent for audit).
Response `201`:
```json
{ "id": "…", "status": "draft", "expires_at": "…",
  "terms": { "quote": { "engine_version": "…", "market_slot": "…", "retrieved_at": "…", "out_raw": "10297662", "fee_raw": "200000", "avg_price": "1.0297662" },
             "min_output_raw": "10194685", "slippage_bps": 100,
             "accounts": { "program_id": "…", "collateral_mint": "…", "market": "…", "user_collateral_ata": "…",
                           "user_yes_ata": "…", "user_no_ata": "…", "dao_usdc_ata": "…", "creator_usdc_ata": null },
             "ata_creations": ["yes","no"], "network": { "name": "solana-devnet", "genesis_hash": "…" } },
  "terms_hash": "…hex…", "quote_valid_for_seconds": 60,
  "client_quote_delta_bps": 12 }
```
`client_quote_delta_bps` is informational; a large delta shows a warning in the UI and is logged as a security event (it can indicate a manipulated client or a stale client read) but does not alter the server's terms.

### `POST /v1/execution/intents/{id}/prepare`
```json
{ "reviewed_terms_hash": "…hex…", "client_advisory": { "guards_pre_sign": {…}, "simulation": { "ok": true, "units": 123456 } } }
```
This is the freshness gate at the signing boundary. The server **re-reads the market, re-checks eligibility and re-quotes**, then:
- If `reviewed_terms_hash` is not the intent's current `terms_hash`, or the terms are older than `QUOTE_MAX_AGE` (60 s): `409 stale_terms` (intent returns to a state where the client must re-fetch terms).
- If the market is ineligible, resolved, or within 120 s of expiry: intent → `invalidated`, `409 ineligible` with the reason.
- If the fresh `out` is below the reviewed `min_output_raw`, or differs from the reviewed `out` by more than `PREPARE_TOLERANCE_BPS` (default 50): intent → `invalidated`, `409 terms_changed` with **new terms** (new `terms_hash`) in the body. The client must show them and the user must confirm again. There is no silent re-quote.
- Otherwise the server obtains a recent blockhash, builds the canonical unsigned message per ARCH §9.2, runs `simulateTransaction` on it with `sigVerify:false`, and if it fails, intent → `guard_failed` (`simulation_failed`) with the program error decoded.
Success `200`:
```json
{ "preparation_id": "…", "message_b64": "…", "message_hash": "…hex…", "spec_hash": "…hex…",
  "spec_summary": { "program_id": "…", "market": "…", "direction": "usdcToYes", "amount_in_raw": "10000000", "min_output_raw": "10194685",
                    "fee_payer": "…", "instructions": ["ComputeBudget.setComputeUnitLimit", "ATA.createIdempotent(yes)", "ATA.createIdempotent(no)", "pmAMM.swap"] },
  "blockhash": "…", "last_valid_block_height": "…", "approval_expires_at": "…" }
```
`client_advisory` contents are stored and never used for the decision.

### `POST /v1/execution/intents/{id}/submissions`
```json
{ "signed_transaction_b64": "…" }
```
The client sends the wallet's signed transaction (wire bytes). The server, **before accepting it**:
1. Loads the latest `prepared` row for the intent; requires `approval_expires_at` not passed and `last_valid_block_height` not exceeded.
2. Runs the full wire-format validation (ARCH §9.5, SEC §17.2): serialization round trip, signature array and the wallet's ed25519 signature, account keys and metas, instruction list, token program, byte equality with `approved_message_bytes`.
3. Re-checks, without changing the message: market still eligible (unresolved, curated, not blocked, not within 30 s of expiry); the user's input-token balance still covers `amount_in`; the input ATA still exists; a fresh server quote `out` is not below the reviewed `min_output`. Failure → `409 approval_invalid` `{reason}`, the signed bytes are discarded unrelayed, the intent becomes `invalidated`.
4. In **one database transaction** inserts `transactions` (`queued`, signature derived by the server from the transaction's first signature), inserts `relay_outbox` (`queued`, exact signed bytes), and sets the intent `queued`. Then returns.
The API **does not send to the chain**. The worker relays the stored bytes (ARCH §9.6).
Responses: `201 { "signature", "attempt_no", "status": "queued" }`; the same signed transaction again → `200` with the existing row; a different message → `403 message_mismatch` (security event, intent `guard_failed`, nothing stored for relay); a second live attempt → `409 live_attempt_exists`; expired approval → `409 approval_expired` (call `prepare` again).
No endpoint treats a client-supplied signature string as a record, except `attach-signature`, and that path can only produce verification results through the worker (below).

### `POST /v1/execution/intents/{id}/abandon` → status `abandoned` (only from `draft`/`awaiting_signature`).
### `POST /v1/execution/intents/{id}/attach-signature` `{ "signature" }`
Recovery when the browser was lost after the wallet signed. The server inserts a `signature_attachments` row (`pending`). The worker fetches the landed transaction from both providers and writes an `intent_transaction` verification against the intent's `approved_message_hash` and wallet. Possible outcomes: `verified`, `single_source`, `mismatch`, `failed`, `unverifiable`, `unavailable`, `pending`. A wrong signer, program or message gives `mismatch`. The attachment never alters the intent's approved message and is not shown in room-visible views until the result is `verified` or `single_source`.

### `GET /v1/execution/intents/{id}` / `GET /v1/execution/intents?status=…`
```json
{ "id","market_pda","direction","amount_in_raw","slippage_bps","min_output_raw","terms","terms_hash","status",
  "transactions":[ { "signature","attempt_no","status":"queued|submitted|confirmed|finalized|failed|expired|rejected","reject_reason":null,"relay_state":"queued|sending|sent|retry|dead","slot","err_decoded","approved_message_hash","explorer_url":"https://solscan.io/tx/<sig>?cluster=devnet" } ],
  "latest_verification": { "subject_kind":"intent_transaction","result","corroboration","fact_basis":"chain","label","checks":[…],"providers":[…],"verified_at" },
  "provenance_links": { "room_id","thesis_id","scenario_revision_id" } }
```
`explorer_url` is generated by the server from the constant network.

### `POST /v1/rooms/{id}/intent-links` `{ "client_request_id", "intent_id" }`
The owner of the intent links it to a room, emitting `intent_linked` with chain-public facts (market, direction, amount, signature, status). Display link only; it creates no capability.

**Not provided, by design:** no endpoint creates or approves an intent for another user, executes from a room, accepts a client-chosen `min_output`, accepts a client-chosen quote, accepts a client-reported simulation as authorization, signs anything, or batches several users' trades.

---

## 8. Verification

Vocabulary, subject kinds and allowed result combinations are TERM §3 to §6; the database enforces them (DM §7). Two rules govern every endpoint here:
1. **A signature that is not linked to a Conviction intent can only be `observed`.** The word `verified` appears only on `intent_transaction` results with `corroboration = two_provider`.
2. Conviction's verification claims apply only to transactions linked to a Conviction intent. It does not control or review other wallet transactions.

### 8.1 Intent transactions
- `GET /v1/verification/intents/{intent_id}` (intent owner) → the latest `intent_transaction` result:
```json
{ "subject_kind": "intent_transaction", "signature": "…",
  "result": "verified", "corroboration": "two_provider", "fact_basis": "chain",
  "label": "MATCHES INTENT · 2 PROVIDERS",
  "providers": [ {"label":"primary","answered":true,"commitment":"finalized","slot":"…"},
                 {"label":"secondary","answered":true,"commitment":"finalized","slot":"…"} ],
  "checks": [
    {"name":"signature_found","result":"pass","provider":"primary","commitment":"finalized","slot":"…"},
    {"name":"err_null","result":"pass"},
    {"name":"signature_and_signer","result":"pass","observed":"…","expected":"…"},
    {"name":"message_matches_approved","result":"pass","observed":"…hex…","expected":"…hex…"},
    {"name":"token_balance_deltas","result":"pass","observed":{"collateral":"-10000000","yes":"+10297662"}},
    {"name":"cluster","result":"pass","observed":"EtWT…ZBG"},
    {"name":"provider_corroboration","result":"pass","observed":{"message_hash":"same","err":"same","slot":"same","fee":"same","balances":"same","loaded_addresses":"same"}}
  ],
  "meaning": "The transaction that landed at finalized on two configured providers has the message Conviction approved for this intent. This does not mean the two providers have no shared upstream, that the trade was good, or that the market will resolve correctly.",
  "explorer_url": "https://solscan.io/tx/…?cluster=devnet",
  "disclosure": "Resolution of this market is controlled by its authority; it is not verified." }
```
Results: `pending`, `verified`, `single_source` ("observed on one provider only"), `mismatch`, `failed`, `unverifiable` (providers disagree), `unavailable`. A result never upgrades itself; a later check appends a new row.
- `POST /v1/verification/intents/{intent_id}/recheck` (owner; 6/min) enqueues a worker check; it does not run RPC in the request.

### 8.2 Any signature (generic observation)
- `GET /v1/verification/transactions/{signature}` (authenticated; 20/min/user; cached 30 s) → a `transaction_observation`:
```json
{ "subject_kind": "transaction_observation", "result": "observed", "corroboration": "two_provider", "fact_basis": "chain",
  "label": "CHAIN · 2 PROVIDERS",
  "observed": { "slot": "…", "err": null, "fee_payer": "…", "programs": ["…"], "commitment": "finalized" },
  "providers": [ … ],
  "meaning": "These providers returned this transaction. Nothing is claimed about whether it matches any Conviction intent.",
  "linked_intent_verification": null }
```
Results: `observed`, `observed_single_source`, `not_found`, `unverifiable`, `unavailable`. If the signature belongs to the caller's own intent, `linked_intent_verification` points to the 8.1 endpoint. For a signature not linked to an intent, `verified` is impossible by construction.

### 8.3 Snapshots (integrity, identity, authenticity: TERM §5)
- `GET /v1/verification/snapshots/{id}` →
```json
{ "integrity": { "subject_kind": "snapshot_integrity", "result": "consistent", "fact_basis": "conviction_recorded",
                 "meaning": "The stored bytes and slot still hash to the stored hash. This shows Conviction's record is unchanged, not what the chain held." },
  "identity": { "subject_kind": "market_identity", "result": "identity_match", "corroboration": "two_provider",
                "checked_fields": ["owner","data_length","discriminator","authority","market_id","collateral_mint","yes_mint","no_mint","vault","start_ts","end_ts"],
                "checks": [ {"name":"owner_is_program","result":"pass"}, … ] },
  "authenticity": { "status": "not_established_for_volatile_fields",
                    "not_checkable": ["reserve_yes","reserve_no","l_zero","last_accrual_ts","total_lp_shares","resolved","winning_side"],
                    "text": "OBSERVED @slot. Volatile fields came from one provider read at capture and cannot be re-verified from public RPC." },
  "capture": { "corroboration": "two_provider", "primary_slot": "…", "secondary_slot": "…" } }
```
The identity block is computed on request from a current read (queued to the worker if not cached); it compares immutable fields only. Results: `identity_match`, `identity_mismatch` (provider answer(s) agree and differ from the stored record), `identity_unverifiable` (`corroboration: disagree`; the providers differ from each other, so nothing is compared with the stored record and the UI says "providers disagree", not "mismatch"), `unavailable`. A disagreement at **capture** time is different: the capture fails with `409 identity_disagreement` and writes a `security_events` row, not a verification row. `GET /v1/verification/markets/{pda}` returns the same identity block for a market, with the standing resolution disclosure; if resolved: `resolved_by: "market_authority"`, `authority`, and (if found) `resolution_signature`; always "Resolved by the market authority (not verified)".

### 8.4 Conviction-internal checks
- `GET /v1/verification/scenarios/{scenario_id}/lineage` → chain of `{kind, id, hash}` from root snapshot to the scenario, with `subject_kind: scenario_lineage`, `result: consistent | inconsistent | engine_unavailable`, `fact_basis: conviction_recorded`, label `RECORDED`.
- `GET /v1/verification/simulations/{simulation_id}` → `simulation_recompute` with the same result values.

### 8.5 Portfolio
- `GET /v1/portfolio` → the caller's positions: for each market the caller has an intent in or a room in, the YES/NO/collateral ATA balances read from chain (`getMultipleParsedAccounts`), each with slot, provenance class `observed` and its corroboration (`single_source` unless both providers were read), plus the caller's intents and their statuses. No pooled or room-level aggregate exists.

## 9. WebSocket protocol

Endpoint `GET /v1/ws` (upgrade). Authentication: the session cookie on the upgrade request; the server validates `Origin` against the allow-list and rejects others with `403`. A WebSocket carries **no commands**; all writes use REST.

### 9.1 Client → server messages
```json
{ "t": "hello",       "csrf": "<token from /me>" }     // must be first; nothing else is honored before it
{ "t": "subscribe",   "room_id": "…", "after_seq": "123" }
{ "t": "unsubscribe", "room_id": "…" }
{ "t": "presence",    "room_id": "…", "state": "active|idle", "focus": "thesis:<id>|scenario:<id>|null" }
{ "t": "ping" }
```
`after_seq` is a decimal string; `"0"` replays from the start (capped; see below).

### 9.2 Server → client messages
```json
{ "t": "subscribed",      "room_id": "…", "head_seq": "130", "replay_from": "124" }
{ "t": "event",           "room_id": "…", "event": {
    "seq": "124", "id": "…", "type": "thesis_submitted", "created_at": "…",
    "actor": {"user_id":"…","wallet":"…","display_name":"…"},
    "subject": {"kind":"thesis","id":"…"},
    "payload": { … minimal view … }, "event_hash": "…" } }
{ "t": "replay_done",     "room_id": "…", "head_seq": "130" }
{ "t": "resync_required", "room_id": "…", "reason": "gap_too_large", "state_url": "/v1/rooms/<id>/state" }
{ "t": "presence",        "room_id": "…", "members": [ {"user_id","state","focus","last_seen"} ] }
{ "t": "market",          "room_id": "…", "market_pda": "…", "state": { …same shape as GET /markets state… } }
{ "t": "intent_status",   "intent_id": "…", "status": "queued|submitted|confirmed|finalized|failed|expired|rejected", "signature": "…", "verification": {"subject_kind":"intent_transaction","result","corroboration"} }   // sent only to the intent owner's connections
{ "t": "error",           "code": "forbidden|not_member|rate_limited|bad_message", "detail": "…" }
{ "t": "pong" }
```
- `event` messages for one room are delivered in strictly increasing `seq`; a client that sees a gap closes the room channel and re-subscribes with its last contiguous `seq`.
- `market` messages carry the cache-tier state and are **not** events: they are never written to the timeline. Snapshots are the way to record a market observation.
- `intent_status` is private to the intent owner. Room members see only `intent_linked` and `intent_status_changed` events for intents the owner chose to link.
- Limits: 5 connections/user, 20 messages/s/connection (excess closes with `1008`), max message 4 KB, replay batch 200 events per frame group, `resync_required` when more than 1,000 events are missing.

## 10. Rate limits (defaults, configurable)

| Scope | Limit |
|---|---|
| `POST /auth/nonce` | 10/min/IP, 5/min/address |
| `POST /auth/verify` | 10/min/IP |
| General reads | 120/min/user |
| Market reads (anonymous) | 60/min/IP |
| Room writes | 60/min/user, 300/min/room |
| Snapshot capture | 6/min/user, 30/hour/room |
| `GET /markets/{pda}/state?fresh=1` | 10/min/user (shared 2 s per-market cache) |
| Scenario create/revise/fork | 20/min/user |
| `POST /simulations/preview` | 30/min/user |
| Execution intents | 20/hour/user |
| `prepare` | 12/hour/intent, 30/hour/user |
| Submissions | 6/hour/intent |
| Verification re-check | 6/min/user |
| `GET /verification/transactions/{signature}` (generic observation) | 20/min/user, 30 s cache per signature |
| Notices ack | 10/min/user |
| Invite accept | 10/min/IP |
| WebSocket | see §9.2 |
| Outbound RPC | per-provider token bucket (default 5 rps), shared by all server loops; user-triggered fresh reads draw from the same bucket with priority below verification |

## 11. Authorization matrix (summary)

| Action | Anonymous | Member | Author of item | Owner | Intent owner |
|---|---|---|---|---|---|
| Sign in | yes | | | | |
| Read markets (`GET /markets`, `/markets/{pda}`, `/config/public`; IP rate limited) | yes | yes | | | |
| Read a room | no (404) | yes | | | |
| Submit thesis/evidence/challenge/snapshot/scenario | no | yes (room open) | | | |
| Revise/retract thesis, retract evidence, revise scenario | no | no | yes | no | |
| Withdraw/close a challenge | no | no | challenge author | no | |
| Fork a scenario | no | yes | | | |
| Invite/remove/close | no | no | | yes | |
| Create/prepare/submit/abandon an intent | no | no (not as member) | | | yes |
| Link an intent to a room | no | | | | yes, and must be a member |
| Read an intent and its verification details | no | no | | | yes |
| Read linked-intent public facts | no | yes | | | |

Every row is enforced in the API on each request, using the session identity only. The WebSocket subscription re-checks membership on subscribe and on every `member_removed` event (the connection is dropped from the room channel immediately).

## 12. Contract tests (feed implementation plan)

1. Each write endpoint: replay with the same `client_request_id` returns the original and creates no second event.
2. Non-member requests to any room endpoint return `404`, not `403`.
3. A request carrying another user's wallet in an intent body → `403 wallet_mismatch`.
4. Evidence with the wrong field set per `kind` → `400` with field paths.
5. Scenario compare of two forks from the same snapshot → `all_same_snapshot: true`; mixed → `422`.
6. Intent creation when the **server's** RPC reports a non-Devnet genesis hash → `409 guard_failed` and a stored `guard_failed` intent. A client-reported mainnet hash does not change the server's decision (it is advisory) but is logged.
7. `submissions` with a signed transaction whose message differs in any byte (extra instruction, other program, other market, other amount, other `min_output`, other fee payer, extra signer, address lookup table) → `403 message_mismatch`, nothing relayed, intent `guard_failed`. **Includes a test where the transaction builder inserts an unexpected instruction.**
7a. Two different signed transactions while one attempt is live → `409 live_attempt_exists`.
7b. `prepare` after the market changed: ineligible → `invalidated`; `out` moved beyond tolerance → `409 terms_changed` with new `terms_hash`; resolved/near-expiry → `409 ineligible`; stale terms (> 60 s) → `409 stale_terms`. No request body field can set `min_output_raw` or the quote.
7c. Fabricated `client_advisory.quote_out_raw` with a weak implied minimum has no effect on stored `terms`.
7d. Invite accept: `max_uses` concurrent accepts → exactly `max_uses` succeed; accept racing revoke is consistent; token never appears in access logs, error reports or `Referer`.
7e. CSRF: missing/`null`/foreign Origin, missing or static CSRF header, token of another session → `403`. WebSocket upgrade with foreign or sibling-subdomain Origin → rejected; subscription before `hello` ignored.
8. No route in the OpenAPI document contains `execute`, `approve`, `sign` or `broadcast` actions that act for a room or another user (lint over the generated spec).
9. WebSocket: unauthenticated or wrong-origin upgrade rejected; a removed member stops receiving events; events arrive in `seq` order across a forced reconnect.
10. `GET /markets` never returns a field the protocol does not provide; absent description is absent.
11. **Auth encoding and nonce:** a signature that is not 64 bytes of standard base64, an address that is not 32 decoded bytes, a nonce for another address, an expired nonce, a consumed nonce, and a sixth failed attempt each fail with the right code and **identical** response bodies for `nonce_invalid`; two concurrent verifies of one valid signature produce exactly one session; sign-in revokes the previously presented session; a sixth session revokes the oldest. The client never sends the message text.
12. **Observation vs verification:** `GET /verification/transactions/{signature}` for a signature that is not linked to an intent never returns `verified` or the `MATCHES INTENT` label; `observed_single_source` is returned when one provider is down; the response states it makes no claim about intent.
13. **Durable submission:** kill the API after the database commit and before the HTTP response → a retry of the same signed transaction returns `200` with the existing row; kill the worker mid-send → after lease expiry exactly one distinct transaction exists for the intent; a transaction in `queued` with an expired approval is never sent (`dead: approval_expired`).
14. **Approval invalidation:** at `submissions`, market resolved, authority blocked, balance below `amount_in`, input ATA closed, approval expired, and quote below the reviewed `min_output` each → `409` with the reason, nothing stored for relay, intent `invalidated`.
15. **Evidence hashing:** a request containing `source_content_sha256` is rejected as an unknown field; the returned hash equals SHA-256 of the NFC-normalized `quoted_content`.
16. **Snapshots:** differing identity fields between providers → `409 identity_disagreement` and no row; differing slots with equal identity fields → `two_provider`; one provider down → `single_source`.
17. **Notices:** room creation, invite accept and first intent return `409 notice_required` until the matching notice version is acknowledged.
