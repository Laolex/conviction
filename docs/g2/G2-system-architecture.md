# Conviction G2: System Architecture

- Status: **revision 3.1** (closure patch on revision 3; see `G2-revision-notes.md`; revision 3 text: final consistency and closure pass; see `G2-revision-notes.md`). Draft for formal approval review. Vocabulary is defined once in `G2-canonical-terminology.md` (cited **TERM §n**); this document defers to it. Architecture only; no code, no dependencies installed, no wallets or transactions touched.
- Inputs: PRD V1 (G0), G1 report `~/conviction-g1/G1-protocol-feasibility.md` (cited as **G1 §n**), canonical source `sparkfun-labs/pm-amm` @ `d5b407b`.
- Companion documents: `G2-data-model.md`, `G2-api-contracts.md`, `G2-security-and-threat-model.md`, `G2-implementation-plan.md`.
- Reproducibility fix for the G1 evidence bundle (review item A): `~/conviction-g2/evidence-repro/` (see section 14).

Notation: **[A#]** marks an unresolved assumption (register in section 13). **[D#]** marks a decision (ADR list in section 12).

---

## 1. Scope and constraints carried from G0/G1

| Constraint | Source |
|---|---|
| Solana Devnet only; mainnet prohibited | G1 §1, §11 |
| Program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, collateral mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 dp) | G1 §2 |
| Devnet genesis hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`; mainnet `5eykt4Us…2N9d` (re-read from RPC 2026-12-05) | G1 evidence-repro; **[A1]** the Devnet value is checked again in G3 against an independent source |
| Binary markets only (`group == default pubkey`); no groups, vaults, bet vaults, LP flows | G1 §11 |
| No custom on-chain program | G1 §9 |
| Resolution is controlled by one key per market; no oracle or dispute | G1 §7 |
| Never use `Mattdgn/pm-amm` program ID `8V872c…` or its IDL | G1 §2 |
| No full market scan from a browser | G1 §5, R4 |
| Snapshots cannot be re-derived from chain history later | G1 §5, R14 |

Protocol facts used below were read from source or RPC in G1. Anything not exercised in G1 (for example a real swap from two wallets) is marked as an assumption.

---

## 2. Components and responsibilities

Nine logical components (A to I from the assignment). They are **modules inside three deployables** (web, api, worker) plus the database, not nine services. The worker (relay, verification, integrity job) is a separate process with its own DB credentials (D30). Splitting further would cost time without demo value. **[D1]**

| ID | Component | Where | Owns | Must not |
|---|---|---|---|---|
| A | Frontend workspace | `apps/web` (Next.js) | UI, wallet connection, client-side quote preview, transaction construction and signing request | Hold canonical state, scan markets, trust its own network selector |
| B | Application API | `apps/api` (Node, TypeScript) | REST endpoints, authentication, authorization, validation, rate limits | Hold wallet keys; build transactions on a user's behalf |
| C | Collaboration engine | `apps/api` module | Room lifecycle, WebSocket hub, ordered event log, presence, idempotency, replay | Decide anything about funds |
| D | Research and evidence engine | `apps/api` module | Theses, revisions, assumptions, evidence, challenges, responses, validation of evidence classes | Judge truth of evidence |
| E | Snapshot and scenario engine | `apps/api` module + `packages/pmamm` | Snapshot capture and hashing, scenario tree, deterministic simulation, comparison | Present hypothetical values as observed |
| F | Market data adapter | `apps/api` module + `packages/pmamm` | RPC access, authority-filtered discovery, batched refresh, cache, decode, validity filters | Mix IDLs/program IDs; scan from clients |
| G | Execution adapter | `apps/api` derives terms, builds the canonical **unsigned** message and validates the signed message, then stores it in a durable outbox; `apps/worker` relays the exact stored bytes (section 9.6); `apps/web` shows a message-derived review and asks the wallet to sign | Intent lifecycle, server-authoritative quote, transaction spec, message validation | Sign, hold keys, auto-submit, trust client-reported quotes/guards/simulation, create intents from room events |
| H | Transaction verification service | `apps/worker` | Confirmation against two configured providers, message and token-balance checks, result states, verification records | Write "confirmed" without an RPC observation |
| I | Persistence layer | PostgreSQL 16 | All Conviction-recorded state; append-only and immutable tables enforced in the database | Be described as proof of on-chain facts |

### 2.1 Responsibility boundaries that matter

1. **The server decides who may write to a room. The wallet decides who may move funds.** These are separate authorities and never combined (section 6, G2-security §3).
2. **Market state has three tiers:** cache (mutable, for Discover), snapshot (immutable, for research), live read (fresh, for pre-trade quotes). They live in different tables and are labeled differently in the UI. **[D2]**
3. **Simulation runs on the server and the result is canonical.** The browser may run the same package for a live preview, but only the server's output is stored, hashed and compared. **[D3]**
4. **The server derives the terms and builds the canonical unsigned message; it never signs.** The browser decodes that message independently, shows a summary derived from its bytes, and asks the wallet to sign exactly it. The server relays only a signed message identical to the approved one. **[D4, revised]**

5. **The browser is not a trusted reporter.** Quotes, guard results and simulation results sent by the client are advisory; every decision that matters is re-derived by the server (section 9).

---

## 3. Technology stack (proposed for approval)

| Concern | Choice | Reason / reference |
|---|---|---|
| Monorepo | pnpm workspaces, TypeScript strict | Matches the protocol repo's tooling (pnpm) |
| Frontend | Next.js (App Router), React, Tailwind CSS, Framer Motion | PRD §7; reference app uses Next + wallet-adapter (G1 §8) |
| Wallet | `@solana/wallet-adapter-react` (+ `-react-ui`, `-wallets`) | Used by the protocol's reference app (G1 §8). **[A2]** current-supported-successor check in G3 |
| Server state (client) | TanStack Query | Cache + refetch for REST |
| Live state (client) | Small store (Zustand) with a reducer applying room events by `seq` | Deterministic merge by sequence number (section 5) |
| API/WS server | Node 22 LTS, Fastify, `@fastify/websocket` (ws) | Long-lived WebSocket process; Next route handlers are a poor fit **[D5]** |
| Validation | Zod schemas shared by web and api (`packages/domain`) | Single source for request/event shapes |
| Database | PostgreSQL 16 | PRD §7 |
| Data access | Drizzle ORM with hand-written SQL migrations for constraints and triggers | Triggers/CHECKs are part of the integrity design; ORM does not generate them **[A3]** |
| Chain | `@solana/web3.js@^1.98`, `@anchor-lang/core@^1.0`, `@solana/spl-token@^0.4`, `@pm-amm/sdk@0.2.0` (exact pin) | G1 §4; peer deps need a single copy |
| Signature checks | `tweetnacl` (ed25519) for wallet message and transaction-signature verification | Standard, small |
| Transaction message handling | web3.js message parser + the pinned IDL coder, in `packages/txspec` (shared builder/validator, validator tested independently of the builder) | Section 9.5 |
| CSRF | Session-bound token (HMAC of session id with a server secret) in `X-Conviction-CSRF`, plus strict `Origin` check | API §1.1 |
| Hashing | Node `crypto` SHA-256 + RFC 8785 canonical JSON | Section 7 |
| Tests | Vitest (unit/integration), Playwright (two-browser e2e), Testcontainers or a local Postgres for DB tests | **[A4]** |
| AI (optional) | Provider-agnostic interface behind a separate module and credentials | Section 11 |

Not used: CRDT libraries, Redis, message brokers, GraphQL, microservices, a custom on-chain program. Single API instance means an in-process WebSocket hub is enough. **[A5]** Horizontal scale is out of scope for V1; if needed, Postgres `LISTEN/NOTIFY` is the first step.

---

## 4. Diagrams

### 4.1 System component diagram

```mermaid
flowchart LR
  subgraph Browser["Browser (per participant)"]
    UI["A. Frontend workspace<br/>Next.js UI"]
    WA["Wallet adapter<br/>(user's own wallet)"]
    SDKc["pm-amm SDK<br/>quote + ix builders"]
  end

  subgraph API["apps/api (request process)"]
    B["B. Application API<br/>REST + auth"]
    C["C. Collaboration engine<br/>WS hub + event log"]
    D["D. Research & evidence"]
    E["E. Snapshot & scenario<br/>+ pmamm sim package"]
    F["F. Market data adapter<br/>RPC + cache"]
    G["G. Execution: intents,<br/>prepare, message validation"]
  end
  subgraph WRK["apps/worker (separate process, own DB role)"]
    R["G'. Relay worker<br/>(outbox -> RPC)"]
    H["H. Verification worker"]
  end

  PG[("I. PostgreSQL")]
  RPC1["Devnet RPC (primary)"]
  RPC2["Devnet RPC (secondary provider, verification)"]
  SOL["Solana Devnet<br/>pm-AMM program GV1F…N16y"]
  AI["AI provider (optional)"]

  UI <-->|HTTPS REST| B
  UI <-->|WSS| C
  UI --- WA
  UI --- SDKc
  UI -->|signed tx (bytes)| B
  SDKc -->|fresh market read via API proxy| B
  B --> C & D & E & G
  C & D & E & G & R & H --> PG
  F --> RPC1
  F --> PG
  E --> F
  R -->|exact signed bytes| RPC1
  H --> RPC1
  H --> RPC2
  RPC1 --- SOL
  RPC2 --- SOL
  D -.->|drafts only| AI
```

Key point: the only thing that can authorize a transfer is a signature produced inside the participant's own wallet. Conviction receives the signed bytes, checks them, and relays them unchanged through a durable outbox (section 9.6); it cannot alter them or sign. A compromised frontend could still ask the wallet to sign something else and send it elsewhere; that path is outside Conviction and is never labeled `verified` (TERM §6; SEC RR-3).

### 4.2 Deployment diagram

```mermaid
flowchart TB
  subgraph Client["User devices"]
    BR1["Browser + wallet A"]
    BR2["Browser + wallet B"]
  end
  subgraph Host["Single host or PaaS (hackathon)"]
    WEB["web: Next.js server"]
    APIP["api: Fastify + WS + market poller<br/>(DB role conviction_app)"]
    WRKP["worker: relay + verifier + integrity job<br/>(separate process, DB role conviction_verifier)"]
  end
  DB[("Managed PostgreSQL<br/>daily backup")]
  R1["Devnet RPC provider: primary<br/>(Helius, per team; key in env)"]
  R2["Devnet RPC provider: secondary<br/>(OrbitFlare, per team; key in env)"]
  BR1 & BR2 -->|HTTPS/WSS| WEB
  BR1 & BR2 -->|HTTPS/WSS| APIP
  WEB -->|SSR data| APIP
  APIP --> DB
  APIP --> R1
  WRKP --> DB
  WRKP --> R1
  WRKP --> R2
```

- **Single origin.** The web host reverse-proxies `/v1/*` and `/v1/ws` to the API, so the browser sees one origin. Cookies are host-only (`__Host-` prefix, no `Domain`), CORS is not needed, and sibling subdomains cannot read or set them. **[A6, revised]**
- RPC provider keys exist only in server environment variables. Browsers use the server-provided RPC URL for transaction submission only through the wallet adapter's connection; submission of a signed transaction goes **through the API relay** (section 9.4), so the provider key is never exposed to browsers. Browsers use a public Devnet endpoint or the API only for read-only needs. **[A7, resolved by design]**
- A second RPC provider (`secondary`) is used by the worker. The team named **Helius** and **OrbitFlare**; which is primary is proposed as Helius first and is to be confirmed at G3. Two providers are *configured*; independence is declared in `docs/rpc-providers.md`, not assumed (TERM §3.1, SEC §7.2). API keys are supplied as environment variables at G3 and are never written into documents, the repository or chat. **[A8, A39]**
- **Process separation.** The request process and the worker process are separate OS processes with separate DB credentials. A single process holding both credentials would make the role separation (DM §1) ineffective against code execution in a request handler; role separation protects against SQL injection and handler bugs, not against remote code execution in a process that holds the other role's secret.

### 4.3 Data-flow diagram

```mermaid
flowchart LR
  CH[("Solana Devnet<br/>OBSERVED")]
  F["F. Market adapter"]
  CACHE[("market_cache<br/>mutable, labelled 'cache'")]
  SNAP[("market_snapshots<br/>immutable")]
  SIM["E. Simulation engine<br/>(pure functions)"]
  SCN[("scenarios / revisions / simulations<br/>immutable")]
  RES[("theses / evidence / challenges<br/>revisioned")]
  INT[("execution_intents")]
  TX[("transactions")]
  VER[("verifications<br/>append-only")]
  W["Participant wallet"]

  CH -->|getAccountInfo / getProgramAccounts| F --> CACHE
  F -->|capture on request| SNAP
  SNAP --> SIM --> SCN
  SNAP --> RES
  SCN --> RES
  RES -.->|provenance link only| INT
  CH -->|fresh read| INT
  INT --> W -->|signature| TX
  CH -->|getTransaction / statuses| VER --> TX
  VER --> INT
```

Dashed arrow: a thesis may be *linked* to an intent for provenance. It never creates or authorizes one.

### 4.4 Sequence: authentication (SIWS-style) and room join

```mermaid
sequenceDiagram
  participant U as Participant browser
  participant W as Wallet
  participant API as B. API
  participant DB as PostgreSQL
  U->>API: POST /v1/auth/nonce {address}
  API->>DB: insert auth_nonces (expires 5 min, single use)
  API-->>U: {nonce, message}
  U->>W: signMessage(message)
  W-->>U: signature
  U->>API: POST /v1/auth/verify {address, message, signature}
  API->>API: rebuild the message from the stored nonce row; byte-compare; verify ed25519 (SEC 3.1)
  API->>DB: ONE transaction: atomic nonce consume + upsert user+wallet + create session (hash only)
  API-->>U: Set-Cookie session (HttpOnly, Secure, SameSite=Lax)
  U->>API: POST /v1/invites/accept {token}  (token read from the URL fragment, then removed from the URL)
  API->>DB: tx: check invite, insert membership, append room_event(member_joined)
  API-->>U: room summary
  API-)U: WS event member_joined (seq n)
```

### 4.5 Sequence: thesis submission with ordering and idempotency

```mermaid
sequenceDiagram
  participant A as Browser A
  participant API as API/WS
  participant DB as PostgreSQL
  participant B as Browser B
  A->>API: POST /rooms/{id}/theses {client_request_id, side:YES, …}
  API->>DB: BEGIN
  API->>DB: SELECT … FROM rooms WHERE id FOR UPDATE (or UPDATE last_seq … RETURNING)
  API->>DB: insert thesis + revision 1 + assumptions + room_event(seq=k)
  API->>DB: COMMIT
  API-->>A: 201 {thesis, seq:k}
  API-)A: WS room_event seq k
  API-)B: WS room_event seq k
  Note over A,API: Retry with same client_request_id returns the original result (no second event)
```

### 4.6 Sequence: snapshot, fork, simulate

```mermaid
sequenceDiagram
  participant U as Participant
  participant API as API
  participant F as F. Market adapter
  participant RPC as Devnet RPC
  participant E as E. Sim engine
  participant DB as PostgreSQL
  U->>API: POST /rooms/{id}/snapshots {market_pda}
  API->>F: captureFresh(market_pda)
  F->>RPC: getAccountInfo(pda, confirmed) (+ getGenesisHash)
  RPC-->>F: {context.slot, owner, data}
  F->>F: guards (owner=program, size 443, mint, group, discriminator)
  F->>DB: insert immutable snapshot (raw bytes, slot, retrieved_at, hash)
  API-->>U: snapshot (observed, hash)
  U->>API: POST /rooms/{id}/scenarios {parent: snapshot, assumptions}
  API->>E: validate assumptions; compute input_hash
  E->>E: simulate(snapshot raw → state@asOf → trades) (pure)
  E->>DB: insert scenario + revision + simulation (output_hash)
  API-->>U: scenario with simulation (labelled hypothetical / simulated)
```

### 4.7 Sequence: individual execution

See section 9.4 for the authoritative diagram (server-derived terms, prepare with re-quote, canonical message, message-bound relay). It is not repeated here to avoid divergence.

---

## 5. Collaboration architecture

### 5.1 Model

Server-authoritative. The database is the single source of truth. Clients send **commands** over REST (not over the WebSocket) and receive **events** over the WebSocket. **[D6]** Reasons: REST gives standard auth, rate limiting, validation and idempotency semantics; the WebSocket stays a one-way, ordered fan-out plus presence.

No CRDT. No requirement in the PRD needs concurrent editing of one document: each contribution has exactly one author, edits are new revisions by that author, and everything else is append-only. Concurrent writers never touch the same row. **[D7]**

### 5.2 Room lifecycle

```mermaid
stateDiagram-v2
  [*] --> open: create (owner = creator)
  open --> open: members join / contribute
  open --> closed: owner closes (no new contributions; reads allowed)
  closed --> open: owner reopens
  closed --> archived: 30 days idle (read-only, optional)
```

- A room is bound to one market PDA at creation and cannot be rebound. **[D8]**
- `closed` blocks new theses, evidence, challenges and scenarios. It does **not** block execution, because execution is a personal action against the chain, not a room action.
- Rooms are invite-only. Create invite → token (128-bit random, shown once, stored hashed) → `accept` creates a membership for the authenticated wallet. Invite links are P1 in the PRD but the journey step "invite a second participant" needs a minimal version. **[D9]**

### 5.3 Identity and membership

- Identity = wallet address, proven by a signed message (section 4.4). A `users` row exists per wallet; V1 has exactly one wallet per user. **[A9]**
- Membership: `(room_id, user_id)` with role `owner | participant`. `participant` can create theses, evidence, challenges, responses, snapshots, scenarios. `owner` additionally manages invites, membership removal and close/reopen. Neither role can edit another member's content. Removing a member keeps their contributions, attributed.
- Roles are checked in the API for every request and again on WebSocket subscribe. The client's claimed identity is never used.

### 5.4 Event log, ordering, concurrency

- `room_events` is an append-only log with a per-room `seq` starting at 1, no gaps.
- `seq` is allocated inside the same transaction as the domain write by `UPDATE rooms SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq`. The row lock serializes writers per room, so `seq` order equals commit order. At demo scale (a handful of writers per room) this is not a bottleneck.
- Every domain write (thesis, revision, evidence, challenge, response, snapshot, scenario, simulation, intent link) emits exactly one event in the same transaction. Event commit and entity commit are atomic, so a client can never see an event for an entity that rolled back.
- Event hash chain: `event_hash = sha256(prev_hash || canonical_json(event_without_hash))`. This detects tampering inside Conviction's own database. It is **Conviction-recorded** evidence only and is labeled as such. **[D10]**

### 5.5 Idempotency

- Every write request carries `client_request_id` (UUID chosen by the client). Unique key `(room_id, actor_user_id, client_request_id)` on `room_events`.
- On duplicate, the API returns the original stored response (`200`, `Idempotent-Replay: true`) with the original `seq`. No second row is created. Different payload with the same id returns `409 idempotency_conflict`.
- Execution intents have their own idempotency (section 8.4).

### 5.6 Reconnection

1. Client keeps `lastSeq` (persisted in memory/sessionStorage per room).
2. On WebSocket open the client sends `subscribe {room_id, after_seq}`.
3. Server verifies session and membership, then replays events with `seq > after_seq` in order (batched), then switches to live. Live events buffered during replay are delivered after replay completes; the client deduplicates by `seq`.
4. If the gap exceeds 1,000 events the server answers `resync_required` and the client reloads the room through REST (`GET /rooms/{id}/state`), which returns `as_of_seq`, then subscribes with `after_seq = as_of_seq`.
5. Heartbeat ping/pong every 20 s; client reconnects with jittered exponential backoff.

### 5.7 Presence

Ephemeral and in memory: `{user_id, wallet, last_seen}` per room, broadcast as `presence` messages. Not persisted, not in the timeline, never used for authorization. Lost on restart; clients re-announce on reconnect.

### 5.8 What the room is not allowed to do

- No table stores private keys, seed phrases or signing sessions. The server has no transaction-signing code path.
- No API endpoint accepts a room-level "approve trade" or "execute" action. Intent creation requires the authenticated user's own session and refers to that user's own wallet only (`intent.wallet_address == session.wallet_address`, checked server-side).
- Thesis support counts (if displayed) are display-only; no code reads them to create intents (enforced by test, see G2-implementation-plan S7).

---

## 6. Research and evidence architecture (summary)

Full schema is in `G2-data-model.md`. Behavioral rules:

- A **thesis** is authored once; edits create `thesis_revisions` by the same author. Other participants cannot edit; they challenge.
- **Assumptions** are first-class rows so a challenge can target one precisely.
- **Evidence** has exactly one class, enforced by a CHECK constraint, named as the provenance classes in TERM §2: `observed` (points at a snapshot), `sourced` (URL plus the author-quoted text; Conviction computes the content hash over that text and does not fetch the URL; TERM §9), or `claim` (free text, explicitly unverified). The class is shown on every card.
- **Challenges** have four kinds from the PRD: challenge an assumption, submit contradictory evidence, request clarification, mark evidence as disputed. Responses are separate rows. "Disputed" is derived from open dispute challenges, never mutated on the evidence.
- Retraction hides nothing: content remains and is shown struck-through with the retraction event.

---

## 7. Market data integration

Owned by component F. All code lives in `packages/pmamm` (pure, no I/O) and `apps/api/src/market` (I/O).

### 7.1 Fixed configuration (compile-time constants, not user settings)

```
NETWORK              = "solana-devnet"
GENESIS_HASH         = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"   [A1]
PROGRAM_ID           = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"   (G1 §2)
COLLATERAL_MINT      = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"   (G1 §2)
MARKET_ACCOUNT_SIZE  = 443                                              (G1 §4, state.rs Market::LEN)
SDK                  = "@pm-amm/sdk@0.2.0"  (exact; IDL hash recorded)  (G1 §2 item 4)
```

The IDL used is `@pm-amm/sdk/idl/pm_amm.json` from the pinned package; its SHA-256 is recorded in the build and asserted equal to `idl/pm_amm.json` of `sparkfun-labs/pm-amm@d5b407b` in a test. A test also asserts that the IDL `address` and the compiled constants are not `8V872c…` (lookalike repo). **[D11]**

If the process is started with an RPC whose `getGenesisHash` differs from `GENESIS_HASH`, the server refuses to start the adapter and `/healthz` reports `degraded`.

### 7.2 Discovery (server-side only)

Preferred strategy, avoiding a full-program scan: one `getProgramAccounts` per allow-listed authority with filters
`dataSize = 443`, `memcmp offset 8 = authority`, `memcmp offset 48 = COLLATERAL_MINT`.
Offsets follow the `Market` layout in `state.rs` (8-byte discriminator, then `authority` at 8, `market_id` at 40, `collateral_mint` at 48). **[A10]** This is derived from source and **not yet tested against RPC**; G3 must test it. Fallback: a full `getProgramAccounts(dataSize=443)` run by the server worker only, at a low frequency (G1 §3 measured about 9 to 20 s on public RPC, 8,490 accounts on 2026-12-05).

Post-filters (applied in code, every refresh):
1. `account.owner == PROGRAM_ID`.
2. Data length 443 and Market discriminator `[219,190,213,55,0,227,198,154]` (G1 §4).
3. `collateral_mint == COLLATERAL_MINT`.
4. `group == 11111111111111111111111111111111` (binary, unattached).
5. Authority status from `market_authorities` (see 7.3).

Markets failing 1 to 4 are never stored. Markets failing 5 are stored but flagged `untrusted` (visible, read-only; section 7.3).

### 7.3 Authority allow-list as a visible trust attribute

`market_authorities(authority, label, status ∈ {curated, blocked}, note, added_by, added_at)`. Seeded from configuration with the team's builder wallet. **[A11]** Builder wallet address is supplied at G3; it is not known today.

Every market returned by the API carries a `trust` object:

```json
{
  "authority": "<base58>",
  "authority_status": "curated | unlisted | blocked",
  "authority_label": "Conviction demo builder",
  "resolved": false,
  "expired": false,
  "resolution_control": "market_authority_only",
  "resolution_verified": false,
  "note": "Outcome is set by the market authority. Conviction does not verify resolution correctness."
}
```

`resolution_control` is always `market_authority_only` for binary markets of this program (G1 §7). `resolution_verified` is always `false` in V1. A curated authority means Conviction chose to list it, nothing more; the UI copy says so.

Policy **[D12]**:
- Discover default view: curated markets. A toggle "Show markets from other creators" reveals `unlisted` markets with a persistent warning.
- Room creation and execution intents: allowed only for `curated` authorities. Config flag `ALLOW_UNLISTED_MARKET_ROOMS=false`. `blocked` markets are never shown.

### 7.4 Caching and refresh

- `market_cache(pda)` is overwritten in place with `(slot, retrieved_at, raw bytes, decoded)`. It is a convenience cache, labeled "cached, N s old" in the UI, and is **not** used as research evidence.
- Poller loop: list refresh every 60 s; hot-set refresh every 15 s for markets with an open room or a pending intent, using `getMultipleAccounts` (batches of up to 100 keys, one RPC call per batch). 15 s matches the protocol docs' guidance (G1 §5).
- Optional: server-side `accountSubscribe` for hot-set PDAs, with the poll as fallback. **[A12]** (not tested; polling alone is sufficient for the demo).
- Outbound rate limiting: a token bucket per provider (default 5 requests/s, configurable). On HTTP 429 or timeout: exponential backoff with jitter, serve stale cache with `stale: true` and `retrieved_at`, never fabricate or interpolate values.
- Failure modes: RPC down → API returns the last cached value flagged `stale`; snapshot capture and fresh reads fail with `503 rpc_unavailable` (never from cache, because a snapshot must be a fresh observation).

### 7.5 What is retained, and what each timestamp means

| Field | Meaning | Source |
|---|---|---|
| `slot` | `context.slot` returned with the account read | RPC response |
| `retrieved_at` | Server clock when the response was received | Conviction clock |
| `block_time` (optional) | `getBlockTime(slot)` if available | RPC; may be null |
| `raw_account` | Exact account data bytes (443) as returned | RPC |
| `decoded` | Fields decoded by the pinned SDK coder | Derived; redo-able from raw |
| `rpc_label` | Provider label (not URL, no key) | Config |
| `corroboration` | TERM §3 value. For snapshots it compares **immutable identity fields only** (TERM §3.2): owner, data length, discriminator, `authority`, `market_id`, `collateral_mint`, `yes_mint`, `no_mint`, `vault`, `start_ts`, `end_ts`. Volatile fields are **not** compared, because two providers are usually at different slots and would legitimately differ. Each provider's slot is stored in `secondary_observation`; the stored raw bytes come from `primary` | Conviction |
| `hash` | SHA-256 over a canonical preimage (section 8.2) | Conviction-computed |

There is no "source timestamp" on the market itself; the closest chain-side time is `block_time` of the slot (nullable). The UI shows slot and retrieval time, and block time when present. **[A13]**

---

## 8. Snapshot and scenario architecture

### 8.1 Four classes of data (domain-level types)

| Class | Domain type | Origin | Mutable | UI marker |
|---|---|---|---|---|
| 1. Observed market state | `MarketSnapshot` | Chain read at slot S | No | `OBSERVED @slot` (provenance class `observed`) |
| 2. Hypothetical assumption | `Assumption` inside a `ScenarioRevision` | User input | Per revision only | `HYPOTHETICAL` (class `hypothetical`) |
| 3. Simulated outcome | `Simulation` | Calculated from 1 and 2 | No | `SIMULATED` (class `simulated`) |
| 4. Executed transaction | `Transaction` + `Verification` | Chain, via the worker | Status advances by observation | Status words per TERM §6; `MATCHES INTENT · 2 PROVIDERS` only for `intent_transaction` result `verified` (TERM §4.2) |

Rules enforced in types and in the schema:
- A hypothetical probability is stored only as an assumption of kind `hypothetical_price`. No field named `price`, `probability` or `reserve` is shared between observed and hypothetical structures; `decoded` (observed) and `hypothetical_state` (derived) are different types, and API responses nest them under different keys.
- The UI never renders a hypothetical or simulated value without its badge.
- Simulation output stores `inputs_observed_ref` (snapshot id + hash) so each simulated number can be traced to the observed state it started from.

### 8.2 MarketSnapshot

Fields: see `G2-data-model.md` §4. Hash definition (version 1):

```
preimage = canonical_json({
  "v": 1,
  "network": "solana-devnet",
  "genesis_hash": <string>,
  "program_id": <string>,
  "market_pda": <string>,
  "slot": <integer>,
  "account_data_b64": <string>      // raw 443 bytes, standard base64
})
hash = SHA-256( utf8("conviction.snapshot.v1\n") || utf8(preimage) )
```

`retrieved_at`, `rpc_label` and decoded fields are **not** in the preimage, so the hash is reproducible by anyone who has the raw bytes and slot.

**What the snapshot hash does and does not establish (TERM §5).** Three different claims are kept apart:
- **Integrity** (established, against Conviction's own record): the stored bytes and slot still hash to the stored hash. This detects later change to Conviction's row. It says nothing about whether the bytes matched the chain.
- **Identity consistency** (chain-checkable now): the immutable identity fields in the snapshot equal a current chain read for the same PDA; mints and vault re-derive from the PDA seeds (G1 §4). Result recorded as `market_identity` (`identity_match` / `identity_mismatch`) with its corroboration.
- **Authenticity** (**not established** for volatile fields): that the reserves, `l_zero`, `last_accrual_ts`, `resolved` and `winning_side` bytes were really the account's contents at slot S. Public RPC cannot re-read a past slot (**A14**), and the volatile bytes come from one provider read at capture. The UI says "OBSERVED @slot, volatile fields not independently re-verifiable" and never uses the word "authentic" or "verified" for a snapshot.

The identity fields are *believed* immutable from `initialize_market.rs` (**A41**: no other instruction mutates them; to be confirmed by a source search in G3). If A41 fails for a field, that field moves from the identity list to the volatile list.

Snapshots are immutable: database trigger rejects `UPDATE` and `DELETE`; the application role has no such privilege.

### 8.3 Scenario tree and independence of forks

```mermaid
flowchart TB
  S["MarketSnapshot S (observed, immutable)"]
  A["Scenario A (author: Alice)"]
  B["Scenario B (author: Bob)"]
  A1["A rev 1 (immutable)"]
  A2["A rev 2 (immutable)"]
  B1["B rev 1 (immutable)"]
  F["Scenario C = fork of A rev 1"]
  S --> A & B
  A --> A1 --> A2
  B --> B1
  A1 -->|fork| F
```

- A scenario has an **identity** (`scenarios`) and an append-only sequence of **revisions** (`scenario_revisions`), each holding its assumptions, configuration and `input_hash`. Each revision has at most one simulation per engine version (`simulations`, immutable).
- A scenario's parent is exactly one of: a snapshot, or a specific revision of another scenario. Forking copies assumptions into the new scenario's revision 1 and records `parent_revision_id`. Nothing is shared by reference except the immutable parent.
- "Changing one fork does not modify another" holds because (a) editing creates a new revision of that scenario only, and (b) all rows a fork depends on are immutable. A test mutates every field of fork A through the API and asserts that fork B and the snapshot are byte-identical afterwards.
- `root_snapshot_id` is denormalized on every scenario for comparison queries; a trigger checks it equals the root of the parent chain.
- Authorization: any room member may fork any scenario in the room; only the author may add revisions to their scenario. Lineage and authorship are always visible.

### 8.4 Deterministic simulation

#### Engine

`packages/pmamm` contains pure TypeScript functions. No `Date.now()`, no network, no randomness; time is an explicit input (`asOfUnix`).

Pinned dependencies and sources (**[D13]**):

| Function | Origin | Pin |
|---|---|---|
| `i80f48ToNumber`, `phi`, `capitalPhi`, `phiInv`, `priceFromReserves`, `poolValue` | `@pm-amm/sdk/math` | `@pm-amm/sdk@0.2.0`, lockfile integrity hash |
| `marketState`, curve solvers (`base`, `solveU`, `xFromY`, `yFromX`), `curveOut`, `quoteSwap`, `minOutput` | `pm-amm-helpers.ts` from `https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts` | vendored file, SHA-256 `9aec15504a39e927fe2a6de57ba318e3837c576189ec988b454a11a42bdca6c6` (the copy used in G1; G1 §2 item 2 notes the file is not in the repo) |
| `reservesFromPrice` | **new, Conviction code** | see below |
| Decoding | Anchor coder from the pinned IDL | IDL hash |

The vendored helper is **not edited**. `packages/pmamm` wraps it: the wrapper constructs an explicit "market state" structure `{x, y, lEff, endTs, asOf}` and calls a copy of `curveOut` whose input is that structure instead of an Anchor account. Because `quoteSwap` takes a `MarketAccount` and calls `marketState(m, now)`, a hypothetical state cannot be passed through it unchanged. Therefore:

1. Observed-state simulations call `marketState` + the vendored curve code through a thin adapter whose output is asserted equal to `quoteSwap` on the same account in tests.
2. Hypothetical-state simulations use the same `curveOut` code on the hypothetical `(x, y, lEff)`.

The curve code is the same in both paths. **[A15]** The adapter needs `curveOut` and `marketState` to be callable without Date; the vendored file exposes `quoteSwap(m, dir, amount, now)` with an explicit `now`, but `curveOut` is module-private. The wrapper therefore either (a) imports the vendored file via a build step that appends an `export`, recorded with its own hash, or (b) copies the 40 lines of `curveOut`/solvers into `packages/pmamm` with attribution. Decision at G4 slice S6; both keep the golden tests below as the acceptance gate.

#### Inputs of a simulation

```
SimulationInput v1 = {
  snapshot_hash,                 // identifies the observed state
  as_of_unix,                    // time at which the state is evaluated
  state_override?: { kind: "hypothetical_price", price: number }       // 0.0001..0.9999
                 | { kind: "liquidity_scale", factor: number }          // k > 0 on L_0 (reserves scale by k)
                 | null,
  trades: [ { direction, amount_in_raw: string } ],                      // applied sequentially, all at as_of
  fee_bps: 200,                  // fixed by protocol (G1 §6)
  engine_version, pinned_hashes
}
input_hash = SHA-256( "conviction.sim.v1\n" || canonical_json(SimulationInput) )
```

Numbers are serialized as decimal strings or integers (never floats in the hashed JSON). Amounts are integers in raw 6-dp units.

#### What the engine computes

1. Decode observed `x, y, lZero, endTs, lastAccrualTs` from the snapshot's raw bytes.
2. `marketState` at `as_of`: reserves rescaled by `lEff(as_of)/lEff(lastAccrual)`, `price = Φ((y−x)/lEff)` (G1 §6). Note that pure time passage rescales depth but leaves the price unchanged, because `(y−x)/lEff` is invariant under the rescale. This is stated in the UI help text.
3. Apply the state override, if any:
   - `hypothetical_price P'`: set `(x', y')` = `reservesFromPrice(P', lEff)` at the same `lEff`.
   - `liquidity_scale k`: `(x, y, lEff)` → `(kx, ky, k·lEff)`. The invariant is homogeneous of degree 1, so the price is unchanged and depth scales. **[A16]** to be confirmed by a property test; if it fails, the assumption kind is removed from V1.
4. For each trade: `fee`, `gross curve output`, `out`, and the new `(x, y)` (reserves are updated by the curve; the helper computes outputs for each direction, and the engine applies the matching reserve change). **[A17]** The helper returns the output amount only, not post-trade reserves. The reserve update per direction (buy: `x ← xFromY(y+d)`, `y ← y+d`, etc.) must be derived from the same formulas as `curveOut` and validated against the oracle vectors in `swap`. If this derivation cannot be validated in G4 slice S6, V1 simulates **single trades only** and the multi-trade list is disabled.
5. Outputs: price before/after, `out`, `fee`, `avg_price`, `price_impact`, `min_output` at the chosen slippage, post-trade reserves.

#### `reservesFromPrice(P, lEff)` (not exported by the SDK)

From the invariant used by the protocol (helpers.ts comment, `x = L(uΦ(u)+φ(u)−u)`, `y = L(uΦ(u)+φ(u))`, `u = (y−x)/L`):

```
u    = phiInv(P)                      // SDK math
base = u·Φ(u) + φ(u)
y    = lEff · base
x    = y − u·lEff
```

Hand check against a live Devnet market (price 0.1705, `lEff` ≈ 476,975): result `y ≈ 43.4k`, `x ≈ 498k`, matching the stored reserves (x 497,663, y 43,491). Domain: `P ∈ [0.0001, 0.9999]`, the program's own price bounds (`PRICE_LOWER_BOUND/UPPER_BOUND`, `pm_math.rs`).

Validation gates (must pass in CI):
1. **Oracle vectors:** compare to `oracle/test_vectors.json` key `reserves` (`l_eff_1000`, prices 0.05 to 0.95, fields `x`, `y`, `y_minus_x`) with relative tolerance 1e-9.
2. **Invariant residual:** `(y−x)Φ((y−x)/L) + Lφ((y−x)/L) − y` has absolute value below `1e-9·L` on a grid of prices and `L` values.
3. **Round trip:** `priceFromReserves(reservesFromPrice(P, L), L) ≈ P` within 1e-9 for the grid.
4. **Live consistency:** on stored Devnet snapshots, `reservesFromPrice(marketState.price, lEff)` reproduces `(x, y)` within 1e-6 relative.
5. **Swap golden tests:** `oracle/test_vectors.json` key `swap` plus G1 evidence values for market `3wW37b…` at fixed `now` (1,000,000 → 1,474,901; 10,000,000 → 10,297,662; 100,000,000 → 19,533,168; `yesToUsdc` 1,000,000 → 42,472). These values come from the G1 repro run and depend on that market's state at capture; the golden test uses a stored snapshot, not live data.

`oracle/test_vectors.json` key shapes beyond `reserves.l_eff_1000` were not fully inspected in G1; the test author must read them first. **[A18]**

#### Determinism rules

- Same `input_hash` + same `engine_version` ⇒ same `output_hash`. Enforced by `UNIQUE(revision_id, engine_version)` and by recomputation tests.
- Output serialization rounds token amounts with `Math.floor` to integers (as the helper does) and prices/ratios to 9 decimal places via a fixed formatting routine before hashing.
- The server is the only producer of stored outputs. Browser previews are labeled `PREVIEW, not stored`.
- Floating-point bit-for-bit reproducibility across Node/V8 versions is **not guaranteed** by the language for transcendental functions. Mitigations: pin the Node major version in `engines` and Docker image, record `node_version` in `engine_version`, and run the golden suite on two Node majors in CI. **[A19]**
- Float64 estimates differ from the on-chain fixed-point/LUT result (G1 §6). Every simulation page shows the disclosure list below. Differences against `simulateTransaction` are measured in G5, not assumed.

Disclosure shown with every simulation (**limitations**): float64 estimate, not the on-chain fixed-point/LUT math; assumes no other traders between observation and the trade; time-decay modeled only to `as_of`; no vault-solvency check (`InsufficientVault` not modeled); no network or rent fees; hypothetical states may not be reachable by real trades; resolution is controlled by the market authority (G1 §7).

### 8.5 Comparison

`GET /rooms/{id}/scenarios/compare?ids=a,b,c` returns, for each scenario revision, the assumptions (typed) and the simulation outputs, plus a server-computed field-wise delta against the first. The result is derived, not stored, and carries the `input_hash`/`output_hash` of every input so a reviewer can check which numbers were used.

---

## 9. Execution architecture (revision 3)

Revision 2 changed the execution design in response to review findings SEC-01, SEC-02 and the "bind the actual transaction to the intent" blocker; revision 3 adds the complete wire-format validation, approval invalidation at submission, and the durable relay. The browser is no longer a trusted source of quotes, guard results or simulation results. The server derives the terms, builds a canonical **unsigned** message, and refuses to relay anything the wallet signed that differs from it.

### 9.1 Principles

1. The participant's wallet is the only signing authority. The server never holds a signer and never signs.
2. **The server is authoritative for the terms** (quote, `min_output`, accounts), because it derives them from a fresh read with the pinned engine. A browser-reported quote is compared for display consistency and otherwise ignored.
3. **A signed transaction is accepted only if its message is byte-identical to the message the server approved** for that intent. The decision is made on decoded message bytes, never on a client-reported flag.
4. Client-side checks (guards, simulation) are advisory UX. They are recorded but never authorize anything.
5. The server building an unsigned message does not weaken custody: a message without the user's signature moves nothing.
6. **Honest limit:** the wallet signature is still the last line of defense. A compromised server or a compromised frontend can try to make a user sign something other than what the review screen shows. This design blocks that path for transactions that pass through Conviction's relay, makes the decoded message the source of the review summary, and leaves the rest to the wallet (SEC §2a, §17).

### 9.2 Transaction specification (server-built)

```
TransactionSpec v1 = {
  v: 1, intent_id, genesis_hash, program_id, market_pda,
  fee_payer: wallet, required_signers: [wallet],
  direction, amount_in_raw, min_output_raw, slippage_bps,
  quote: { engine_version, market_slot, retrieved_at, out_raw, fee_raw },     // server computed
  accounts: { collateral_mint, yes_mint, no_mint, vault,
              user_collateral_ata, user_yes_ata, user_no_ata, dao_usdc_ata, creator_usdc_ata | null },
  instructions: [                                                              // exact list, exact order
    { program: ComputeBudget, kind: "setComputeUnitLimit", units: 400000 },    // G1 §4 (CU.DEFAULT)
    { program: AssociatedToken, kind: "createIdempotent", owner: wallet, mint: yes_mint },
    { program: AssociatedToken, kind: "createIdempotent", owner: wallet, mint: no_mint },
    { program: PROGRAM_ID, kind: "swap", discriminator: <from pinned IDL>,
      args: { direction, amount_in, min_output },
      accounts: <IDL order: signer, market, collateral_mint, yes_mint, no_mint, vault,
                 user_collateral, user_yes, user_no, dao_usdc, creator_usdc?, token_program> }
  ]
}
spec_hash = SHA-256("conviction.txspec.v1\n" || canonical_json(spec))
```

Notes:
- Both ATA-creation instructions are required for every direction (G1 §4, error 3012). The collateral ATA must already exist; it is checked at prepare time and never created by this transaction.
- `creator_usdc_ata` is `null` when the swapper is the market authority (G1 §4 `swap.rs` comments, **A21**).
- No priority-fee instruction, no memo, no other program. Anything else is "unexpected" (section 9.5).
- Only legacy messages or v0 messages **without** address lookup tables are accepted, so every account key is visible statically.
- `spec` is compiled with the pinned web3.js message compiler into `approved_message_bytes`. The compiled **static account-key list, header counts and per-key signer/writable flags** are stored with the preparation and are covered by `approved_message_hash`; `spec_hash` additionally covers the logical spec. The expected writable set is exactly: the wallet (fee payer, signer), the user's YES/NO/collateral ATAs, the market, its vault, the YES and NO mints, the DAO fee ATA and (when present) the creator fee ATA, as read from the IDL's account flags for `swap` (**A42**: confirmed against the IDL in G3).

### 9.3 Guards and where each one is decided

| # | Guard | Decided by | Rule |
|---|---|---|---|
| G-1 | Cluster (client) | Client, advisory | `getGenesisHash() == constant`; failure aborts the UI flow |
| G-2 | Cluster (server) | **Server** | Server RPC genesis hash equals the constant, checked at intent creation and at prepare |
| G-3 | Program | **Server** (message validator) | Every instruction's program is in the allow-list; the swap targets `PROGRAM_ID` |
| G-4 | Collateral | **Server** | `market.collateral_mint == COLLATERAL_MINT`; user collateral ATA mint equals it |
| G-5 | Market eligibility | **Server**, fresh read | curated authority, binary, not resolved, not expired with margin |
| G-6 | Wallet binding | **Server** + client | Intent wallet == session wallet; message fee payer and only signer == intent wallet; client also checks adapter public key before signing |
| G-7 | Pre-sign simulation | **Server** (`simulateTransaction`, `sigVerify:false`) | Must succeed on the prepared message; client simulation is advisory |
| G-8 | Message approval | **Server** | Whole transaction wire format validated and signed message bytes equal the approved bytes (section 9.5); approval still valid (section 9.4) |
| G-9 | Post-hoc | Worker | Landed message hash equals the approved message hash and passes the same validator; balances match (section 10.2) |

Client guards G-1/G-3/G-4/G-6 still run three times (review, build, immediately before the signature request) because they stop honest-client mistakes early. They are not relied on for security.

### 9.4 Flow, with freshness at the signing boundary and a durable relay

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as API (conviction_app)
  participant DB as PostgreSQL
  participant WK as Worker (conviction_verifier)
  participant RPC as Devnet RPC
  participant W as Wallet
  U->>API: POST /execution/intents {market, direction, amount, slippage_bps}
  API->>RPC: fresh market read + genesis hash
  API->>API: guards G-2,G-4,G-5,G-6; quote with pinned engine; derive min_output
  API-->>U: terms {quote, min_output, accounts, terms_hash}
  U->>U: review shows server terms (client quote only compared)
  U->>API: POST /intents/{id}/prepare {reviewed_terms_hash}
  API->>RPC: fresh market read, blockhash, user ATA state
  API->>API: re-run eligibility; re-quote; compare with reviewed terms
  alt terms changed beyond tolerance, or ineligible
    API-->>U: 409 terms_changed / ineligible (intent invalidated; new review required)
  else within tolerance
    API->>API: compile canonical message; simulateTransaction(sigVerify:false)
    API->>DB: store preparation (message, hashes, approval_expires_at)
    API-->>U: {message_b64, message_hash, spec_hash, approval_expires_at}
  end
  U->>U: decode message independently; summary from message bytes; compare with terms
  U->>W: signTransaction(message)  (explicit approval in wallet)
  W-->>U: signed transaction
  U->>API: POST /intents/{id}/submissions {signed_transaction_b64}
  API->>API: parse; signature and message validation (SEC 17); approval window; re-check eligibility, balances
  API->>DB: ONE transaction: transactions(queued) + relay_outbox(queued, signed bytes) + intent -> queued
  API-->>U: 201 {signature, status: queued}
  WK->>DB: claim outbox row (SKIP LOCKED, lease)
  WK->>RPC: sendTransaction(exact signed bytes)
  WK->>DB: outbox sent; transactions submitted
  WK->>RPC: poll statuses (both providers); append verifications
  WK-->>U: status via WS (through DB notification)
```

Freshness and invalidation rules (all server-side; the message is **never modified after approval**):
- **Review window:** terms returned at intent creation are valid for review for at most 60 s (`QUOTE_MAX_AGE`). Older → `409 stale_terms`.
- **At `prepare`** the server re-reads the market and re-quotes. The intent is invalidated (and a replacement review is required, with new terms and a new `terms_hash`) if: the market is no longer eligible; it is resolved or within 120 s of expiry; the authority became `blocked`; the fresh `out` is below the reviewed `min_output`; or the fresh `out` differs from the reviewed `out` by more than `PREPARE_TOLERANCE_BPS` (default 50) in either direction. **[A35]**
- **Approval window:** a prepared message is approved for `min(90 s, blockhash validity)`. After that the intent returns to `draft` and needs a new `prepare` and a new review.
- **At `submissions`** the server checks again, without changing the message: approval not expired; `last_valid_block_height` not exceeded; market still eligible (unresolved, not blocked, not within 30 s of expiry); the user's input-token balance still covers `amount_in`; the user's collateral/input ATA still exists; and a fresh server quote `out` is not below the reviewed `min_output` (the chain would reject it with `SlippageExceeded 6007` and cost a fee). Any failure → `409 approval_invalid` with the reason, the signed bytes are discarded unrelayed, the intent is `invalidated`, and the user must review replacement terms. The server does not re-quote, adjust or resubmit anything on the user's behalf.
- **At relay** the worker refuses to send once `approval_expires_at` has passed; it records the outbox row as `dead` (`approval_expired`) and the transaction `expired` (never sent, so it cannot land later).
- Slippage is user-selected within 10..500 bps; `min_output = floor(quote.out × (10000 − slippage_bps) / 10000)` is computed by the server (closes the fabricated-quote and weak-minimum path).
- The on-chain `min_output` is the user's reviewed bound at landing time; it is not a freshness mechanism.

### 9.5 Message validator (summary; normative rules are SEC §17.2)

`validateTransaction(wireBytes, spec, preparation)` validates the **whole transaction wire format**, not only the instructions:
1. **Serialization:** exact length; version prefix; header counts; no trailing bytes; re-serializing the parsed message reproduces the input bytes; size ≤ 1,232 bytes.
2. **Signatures:** signature array length equals `numRequiredSignatures` (1); the wallet's signature verifies over the message bytes; no other signature slot is populated.
3. **Account keys and metas:** the full static account-key list, in order, with per-key signer/writable flags, equals the compiled approved list. No unreferenced keys; no duplicate keys; the set of writable accounts equals the expected set; no address lookup tables.
4. **Instructions:** exact list and order; program IDs from the allow-list only; each instruction's account indices resolve to the expected keys with the expected flags; data decodes with the pinned coders to exactly the spec arguments with no trailing bytes.
5. **Token programs:** the SPL Token program (`Tokenkeg…`) only. Token-2022 and any other token program is rejected (G1 §2: mUSDC is owned by the original Token program).
6. **Fee payer and blockhash:** fee payer is the intent wallet; blockhash equals the issued one.
7. **Whole-message byte equality** with `approved_message_bytes` (the strongest single check; rules 1 to 6 exist so the browser decoder and the verifier can assert the same properties independently of the approved bytes).

Failure → `403 message_mismatch`, intent `guard_failed`, nothing relayed, security event. The same validator runs in the browser decoder before the wallet is asked to sign, and in the worker on the **landed** transaction (G-9, including `meta.loadedAddresses` must be empty).

### 9.6 Intent lifecycle and durable relay

```mermaid
stateDiagram-v2
  [*] --> draft: POST intents (server terms)
  draft --> awaiting_signature: prepare ok (message built, simulated)
  draft --> invalidated: terms_changed / ineligible
  awaiting_signature --> draft: approval expired
  awaiting_signature --> invalidated: approval_invalid at submissions
  awaiting_signature --> queued: signed tx validated and persisted with its outbox row
  queued --> submitted: worker sent the stored bytes; an RPC accepted
  queued --> rejected: RPC definitively refused (reason recorded)
  queued --> expired: never sent (approval or blockhash ended)
  awaiting_signature --> abandoned: user cancels / wallet rejects
  submitted --> confirmed
  confirmed --> finalized
  submitted --> failed: landed with err
  submitted --> expired: blockhash height passed, never landed
  draft --> expired: intent TTL (10 min)
```

Transaction and intent states (TERM §6): `queued` (validated and persisted, waiting for relay), `submitted` (the worker sent it and an RPC accepted the send), `confirmed`, `finalized`, `failed` (landed with an error), `expired` (never sent because the approval or blockhash ended, or sent and never landed), `rejected` (an RPC definitively refused it; reason recorded). The intent status mirrors the live transaction from `queued` onward; an intent is `queued` before anything has been sent.

**Durable relay (outbox).**
- The `submissions` handler writes `transactions(queued)`, `relay_outbox(queued, signed bytes)` and sets the intent to `queued` in **one database transaction**. A crash before commit loses nothing the user was told about; a crash after commit leaves a queued row the worker will send. The HTTP response (`201`, status `queued`) is returned only after commit.
- The worker claims rows with `SELECT … FOR UPDATE SKIP LOCKED` and a lease (`lease_until`, 30 s). It sends the **exact stored bytes** with `skipPreflight:false` and `maxRetries:0`, and manages rebroadcast itself: transient errors (429, timeout) retry with exponential backoff and jitter; identical bytes are rebroadcast every 5 s until the signature is seen on a provider or `last_valid_block_height` is exceeded. Re-sending identical bytes is safe because the signature is the transaction id.
- A definitive refusal (blockhash not found, program error in preflight) → outbox `dead`, transaction `rejected`, reason stored, user shown the decoded error.
- **Crash recovery:** an outbox row in `sending` whose lease expired is reconciled before any resend: query signature status on both providers; seen → mark `sent`; not seen and approval/blockhash still valid → retry the same bytes; otherwise → `dead` and, once block height has passed, transaction `expired`. A sent-but-unrecorded broadcast therefore cannot be duplicated as a different transaction.
- **One live attempt per intent:** a partial unique index over `transactions` states `queued`, `submitted`, `confirmed` (DM §7). A new attempt needs a terminal previous attempt, a new `prepare` and a new review.
- `expired` is declared only after `getSignatureStatuses` returns null on the answering provider(s) **and** current block height exceeds `last_valid_block_height`, or the transaction was provably never sent.
- Wallets must support `signTransaction`. Wallets that cannot are unsupported in V1 (**A36**). Direct submission by the client to an RPC is outside the supported flow; such a transaction is never associated with an intent and never labeled `verified`.
- **Lost browser after signing:** the user may attach a signature (`attach-signature`); the worker fetches the landed transaction and runs the intent checks (§10.2). The result can be `mismatch` or `single_source`/`verified`, never an assumed success (**A22**).

### 9.7 Failure handling

| Failure | Behavior |
|---|---|
| Terms changed at `prepare` | `409 terms_changed`, intent `invalidated`, replacement review required |
| Server simulation fails | Not offered for signing; reason shown; intent `guard_failed` |
| Wallet rejects | `abandoned` |
| Signed message differs from approved | `403 message_mismatch`; nothing relayed; security event |
| Approval invalid at `submissions` (expired, market ineligible, balance short, quote below minimum) | `409 approval_invalid`; signed bytes discarded; intent `invalidated` |
| API crash after commit, before response | Row is queued; client retry of the same signed transaction returns `200` with the existing row |
| Relay RPC error (429, timeout) | Outbox retry with backoff; status stays `queued`; user sees "waiting to send" |
| Worker crash during send | Lease expiry and reconciliation (section 9.6); no duplicate distinct transactions |
| RPC preflight rejection | `rejected` with decoded error |
| Landed with error (for example `SlippageExceeded 6007`) | `failed`; raw and decoded error stored |
| Blockhash expired, never landed | `expired`; user starts over with `prepare` |
| Market resolves or expires between signing and landing | Program error recorded as `failed` |

### 9.8 Frontend delivery integrity (boundary)

The JavaScript that renders the review screen is part of the trust base. Required measures:
- Strict CSP (`script-src 'self'` with hashes/nonces, no third-party scripts anywhere, `connect-src` allow-list, `frame-ancestors 'none'`, `base-uri 'none'`).
- Subresource integrity for any static asset not served from the same build; none are planned.
- Dependency lockfile, exact pins, `ignore-scripts`; the helper file by hash.
- Release evidence: the production bundle hash is published in the repository per release and shown on the Verification page. **This is release evidence, not delivery protection.** It does not prove the code delivered to a particular user matches the published hash, and a compromised delivery path can serve any page, including a page that displays the published hash.
- Deployment access limited to named operators; no hot-patching.
- The review summary is derived from the **decoded message bytes** (section 9.5) by a small, separately unit-tested module (`features/execution/decodeMessage.ts`) with no dependency on the server's spec.
Limits: these measures raise the cost of an attack but do not make a compromised same-origin frontend safe. The wallet's own confirmation screen is then the remaining control, and a user may not read it carefully (TERM §10). An off-origin decoder script is deferred (D-3). Residual risk: SEC §15 RR-2 and RR-3.

---

## 10. Verification architecture

Vocabulary and allowed result combinations are defined in `G2-canonical-terminology.md` (TERM §3 to §6). This section applies them.

### 10.1 Three axes

Revision 2 used one four-row table that mixed provenance with chain assurance. The product now shows three separate axes:

| Axis | Values | Shown as | Where defined |
|---|---|---|---|
| Provenance class of a datum | `observed`, `hypothetical`, `simulated`, `recorded`, `claim`, `sourced` (+ `ai_assisted`) | Badge on every datum | TERM §2 |
| Chain corroboration of a chain observation | `two_provider`, `single_source`, `disagree`, `none` | `CHAIN · 2 PROVIDERS` etc. | TERM §3 |
| Verification result of a specific check | per subject kind | Result chip with subject named | TERM §4 |

Having a hash does not make a record on-chain; the UI never uses chain wording for `recorded`, `claim`, `sourced`, `hypothetical` or `simulated` data (PRD §4.5).

**Scope of the claim.** Conviction's `verified` result applies only to transactions linked to a Conviction intent (TERM §4.2, §6). The product never implies that Conviction controls, reviews or prevents transactions a wallet signs outside its flow.

### 10.2 Intent-transaction verification (`intent_transaction`)

Run by the worker after a submission and on attach-signature. Polling is level-triggered (section 10.2b).

**Provider policy.** `primary` and `secondary` (named by the team as Helius and OrbitFlare, **A8**). Independence is a declaration in `docs/rpc-providers.md` (operator, infrastructure where known, credential separation, review date), not a property of the design (TERM §3.1).

**Checks**, each stored as `{name, result: pass|fail|na, observed, expected, provider, commitment, slot}` per answering provider:
1. `signature_found` (`getSignatureStatuses` with history search).
2. `commitment`: reached `finalized` on that provider.
3. `err_null`, or the decoded error.
4. `signature_and_signer`: fee payer is the intent wallet; one required signature; it verifies over the landed message bytes.
5. `message_matches_approved`: SHA-256 of the landed message equals `approved_message_hash`, and the full `validateTransaction` rule set (SEC §17.2) passes on the landed message, including `meta.loadedAddresses` empty.
6. `token_balance_deltas`: from `meta.pre/postTokenBalances`, the input-token delta equals `-amount_in` (fee rule per **A23**) and the output-token delta is `>= min_output`; exact deltas stored.
7. `cluster`: the provider's genesis hash equals the constant.
8. `provider_corroboration`: both providers returned the same compared content (TERM §3.2): message hash, `meta.err`, slot, fee, relevant pre/post token balances, loaded addresses.

**Results** (TERM §4; `corroboration` stored beside each result):

| Result | Condition |
|---|---|
| `pending` | Not yet observed at `finalized` on any provider |
| `verified` | Checks 1 to 8 pass; **both** providers at `finalized`; `corroboration = two_provider` |
| `single_source` | Checks 1 to 7 pass at `finalized` on one provider; the other is unavailable, has not seen the transaction, or has not reached `finalized` |
| `mismatch` | Landed, but check 4, 5 or 6 fails on an answering provider |
| `failed` | Checks 4 and 5 pass, `meta.err` is set (landed with an execution error) |
| `unverifiable` | Both answered and the compared content differs |
| `unavailable` | No provider answered |

A result never upgrades itself; a later check appends a new row. The badge follows the result, not `transactions.status`. `confirmed`/`finalized` in `transactions.status` are observations reported by a provider (TERM §6).

### 10.2a Generic on-chain observation (`transaction_observation`)

For `GET /verification/transactions/{signature}` on a signature that is **not** linked to a Conviction intent (or when asked about one outside its intent): the worker runs checks 1, 2, 3, 7 and 8 only, and lists the programs invoked and the signer as plain facts. Results: `observed` (two providers), `observed_single_source`, `not_found`, `unverifiable`, `unavailable`. It makes **no** claim about intent, program correctness, balances relative to any approval, or safety, and is never labeled `verified` or `MATCHES INTENT`.

### 10.2b Recovery and idempotence of verification

- The worker is a **level-triggered reconciler**, not an event handler. Every tick it selects `transactions` in states `queued`, `submitted`, `confirmed` and pending attachments, ordered by `last_checked_at`, with `FOR UPDATE SKIP LOCKED`. No state lives only in memory; a restart resumes from the database. A full reconciliation runs at startup.
- Cadence: every 2 s for the first 60 s of a transaction, then every 10 s until terminal or `expired`. Backlog alert when the oldest unchecked row is more than 120 s old.
- Provider outage never changes a transaction's state. It appends at most one `unavailable` row per 5 minutes per transaction and keeps polling.
- Verification writes are append-only. Re-running a check with the same inputs may add another row; readers use the latest row per `(subject_kind, subject_id)`.
- The nightly integrity job (event chains, snapshot hashes, allow-list diff) appends `snapshot_integrity` and related rows; failures raise an operator alert and a visible room banner.

### 10.3 Other verification subjects

- **Market identity** (`market_identity`): compare the immutable identity fields (TERM §3.2) of a market or snapshot with a current read, and re-derive `yes_mint`, `no_mint`, `vault` from the PDA seeds (`["yes_mint", market]`, etc.; G1 §4). Result `identity_match` / `identity_mismatch` (providers agree; the record differs) / `identity_unverifiable` (providers disagree with each other; `corroboration = disagree`; no comparison is made) / `unavailable`, each with its corroboration. Silent on volatile fields and on resolution correctness.
- **Snapshot integrity** (`snapshot_integrity`): recompute the hash from stored bytes and slot. Conviction-recorded. The page states what is not established (TERM §5).
- **Scenario lineage** (`scenario_lineage`) and **simulation recompute** (`simulation_recompute`): walk parent links to the root snapshot; recompute each `input_hash` and re-run the pinned engine for each `output_hash`. Results `consistent`, `inconsistent`, `engine_unavailable`. Conviction-internal, labeled `RECORDED`.
- **Resolution:** the page shows `authority`, `resolved`, `winning_side`, and (best effort) the resolving transaction, always with "Resolved by the market authority (not verified)". **[A24]**

---

## 11. AI integration boundary (P1, optional)

```mermaid
flowchart LR
  U["Participant"] -->|explicit request| AIS["AI service module<br/>(no wallet, no intent, no snapshot write access)"]
  AIS -->|read-only context| CTX["Room content<br/>(user-visible to requester)"]
  AIS --> DR[("ai_drafts<br/>status=draft")]
  DR -->|user reviews/edits/approves| U
  U -->|normal authenticated write| RES["theses / evidence / challenges"]
```

Rules:
1. AI output is written only to `ai_drafts`. It becomes a room contribution only when the requesting participant submits it through the normal endpoint; the contribution is authored by that participant and carries `ai_assisted = true` and `draft_id`.
2. The AI module has no database role that can write to research, snapshot, scenario, intent or transaction tables, and no route to wallet or intent endpoints. Its provider API key lives in a separate env var from RPC keys.
3. Evidence suggestions must include a source URL and a content hash **computed by the isolated fetcher** (SEC §9; `content_hash_origin = fetcher_observed`). The participant must open the source and accept it; on publication the participant's confirmed quoted text is stored as `sourced` evidence with the server-computed hash of that text (TERM §9). The AI cannot create `observed` content. Items without a retrievable source are shown as "unsourced suggestion" and may be published only as `claim`.
4. Fetched text is untrusted data; it is passed as quoted data, never as instructions, and tool use is disabled for AI calls in V1.
5. Output labeling: `AI DRAFT` until approved; after approval the contribution shows `AI-ASSISTED` plus the human author. Provenance (TERM §8): the published row stores `ai_assisted`, `ai_draft_id`, `draft_content_hash` and `published_content_hash`, so readers can see whether the human edited the draft. The class of the content is unchanged (`claim` or `sourced`); AI content is never `observed`, `recorded` or chain-corroborated. Drafts are retained after publication or discard. This applies to theses, assumptions, evidence, challenges, responses and scenario assumption drafts.
6. Capabilities: evidence search, contradiction detection across theses, missing-assumption suggestions, scenario drafting (a draft of assumptions only; the user runs the simulation), activity summaries. None of these require transaction capability, and none is built in V1 core.

---

## 11a. Frontend architecture

### 11a.1 Shell and navigation

One shell for all surfaces: a left rail (Discover, Rooms, Scenario Lab, Portfolio, Verification), a top bar (network badge, wallet button, session state), and a persistent **context bar** showing the active market and room when one is selected. The rail is the same on every screen; the context bar is what makes the market and room identity persistent (PRD §6).

| Route | Surface | Notes |
|---|---|---|
| `/discover` | Discover | Public read; wallet not required to browse |
| `/rooms` | Rooms index | Rooms I belong to |
| `/rooms/[id]` | **Room (signature surface)** | Tabs: Dissent (default), Scenarios, Execute, Timeline |
| `/rooms/[id]/scenarios/[sid]` | Scenario detail | Lineage, revisions, simulation |
| `/lab` | Scenario Lab | Room-scoped; picks a room, then a snapshot; compare view |
| `/portfolio` | Portfolio | Personal exposure, intents |
| `/verify` and `/verify/tx/[sig]`, `/verify/snapshot/[id]`, `/verify/scenario/[id]`, `/verify/market/[pda]` | Verification | Deep-linkable |
| `/invite/[token]` | Invite landing | Sign-in then accept |

Global elements on every screen: a network badge (`DEVNET`, genesis hash short form), a standing "Resolved by market creator, not verified" link in the footer, and provenance badges (section 11a.5).

### 11a.2 Component boundaries

```
apps/web/src
  app/                      routes (server components fetch via API for first paint)
  features/
    auth/                   SIWS flow, session hook
    wallet/                 adapter provider, NetworkGuard, WalletBinding (wallet == session wallet)
    discover/               MarketList, MarketCard, AuthorityBadge, TrustFilter
    room/                   RoomShell, DissentBoard, ThesisCard, ThesisEditor, EvidenceCard,
                            EvidenceComposer, ChallengePanel, AssumptionLedger, Timeline, MemberStrip, InviteDialog
    snapshot/               SnapshotPin, SnapshotCapture, SnapshotInspector
    scenario/               ScenarioTree, ScenarioEditor (typed assumptions), SimulationPanel, ComparePanel, Disclosures
    execution/              TradeReview, QuoteView, GuardChecklist, SigningStatus, IntentList
    verification/           VerifyTx, VerifySnapshot, VerifyLineage, FactClassLegend
    portfolio/              Positions, Intents
  components/ui/            Badge (provenance), Card, Table, Dialog, Toast, Skeleton, ErrorState
  lib/
    api/                    typed client generated from the Zod contracts
    ws/                     socket manager (reconnect, replay, seq dedup)
    chain/                  SDK wrappers: decode, marketState, quoteSwap, ix builders, guards
    store/                  room store (reducer over events)
```

Rules: `features/execution` is the only module that imports transaction-building code; `features/room` has no import path to `features/execution` except a read-only "linked intent" display. A lint rule (`no-restricted-imports`) enforces this so that no room component can start a trade.

### 11a.3 State management and data loading

- **Server state:** TanStack Query. First paint is server-rendered for Discover and for Room hydration (`GET /rooms/{id}/state`), then the client takes over.
- **Live room state:** a single reducer `applyEvent(state, event)` keyed by `seq`. Hydration gives `as_of_seq`; the socket subscribes `after_seq = as_of_seq`; events with `seq <= applied` are ignored; a gap triggers resubscribe or resync (API §9). The reducer is pure and unit-tested against recorded event logs.
- **No optimistic updates of canonical or financial state** (PRD §7). Contribution forms show a pending state and wait for the server response/event before the item appears as published. Only local UI state (drafts, panel open/closed) is optimistic.
- **Market state tiers in the UI:** Discover shows `cache` tier values with an age label; the Execute tab shows a `live` read with its slot; snapshots show `observed @ slot`. A value from one tier is never presented as another.
- **Wallet state:** the wallet adapter context is separate from session state. `WalletBinding` compares the adapter public key to the session wallet and disables write/execute controls with an explanation on mismatch.
- **Errors/loading:** every route has skeletons, an inline error state with the server `request_id`, a "stale data" banner when the API reports `stale: true`, and an offline banner when the socket is down (with the last applied `seq`).

### 11a.4 Responsive behavior

Desktop-first research workspace (PRD §7): three-column Room at ≥ 1280 px (content / evidence rail / market+timeline rail), two columns at 768 to 1279 px (market rail collapses into a sticky header, timeline in a drawer), single column below 768 px with tabbed sections and the trade review as a full-screen sheet. Tables become cards. Touch targets ≥ 44 px. The wallet-signing step always opens in the wallet; the app shows only status.

### 11a.5 Badge vocabulary (TERM §2 to §4; used consistently)

| Badge | Axis | Meaning | Shape/colour (indicative) |
|---|---|---|---|
| `OBSERVED @slot` | provenance `observed` | Raw market state recorded from chain | Solid chip, blue |
| `HYPOTHETICAL` | provenance `hypothetical` | User-supplied assumption | Dashed outline, amber |
| `SIMULATED` | provenance `simulated` | Calculated output | Hatched chip, purple |
| `RECORDED` | provenance `recorded` | Conviction database record | Grey chip |
| `CLAIM` | provenance `claim` | User assertion | Outline, neutral |
| `SOURCED` | provenance `sourced` | Author-quoted external content with URL; not verified | Link chip |
| `AI-ASSISTED` | modifier | Began as an AI draft; human-published | Dotted chip |
| `CHAIN · 2 PROVIDERS` / `CHAIN · 1 PROVIDER` / `PROVIDERS DISAGREE` / `NO CHAIN DATA` | corroboration | Attribute of a chain observation (TERM §3) | Green / amber / red / grey outline |
| `MATCHES INTENT · 2 PROVIDERS` | verification result `verified` | Only for `intent_transaction` (TERM §4.2) | Solid green chip with check list |

No badge claims on-chain verification of a record, a snapshot or an unlinked signature. Colour is never the only carrier of meaning (labels and shapes differ).

### 11a.6 Wireframe-level descriptions

**Discover.** A search/filter bar (status, trust: curated / other creators). A responsive grid of market cards. Each card: question (marked "truncated" when 64 bytes), YES probability as a thin bar with the `cache, 12 s old` label, liquidity (reserve scale and `L_eff`), time to expiry, authority chip (`CURATED · Conviction demo builder`) and the line "Resolved by creator". Footer of the card: room count and `Open room` (if the user belongs to one) or `Create room`. A right panel previews the selected market: the full name, source line ("Solana Devnet · pm-AMM · slot N · retrieved HH:MM:SS"), authority address with copy, and a sparkline only if price history exists (otherwise nothing; no fabricated history).

**Rooms.** A list of rooms with market, members (wallet short form), last activity time and unread count. Empty state explains invite-only rooms. "New room" opens a dialog: pick a curated market, title.

**Room (signature surface), tab "Dissent".**
```
┌ Context bar: Market question · DEVNET · Resolved by creator (not verified) · Snapshot S3 @slot ▾ ───────────────┐
│ Members: ● Alice (7xK…)  ● Bob (9fQ…)  [Invite]                                         [Capture snapshot]    │
├───────────────────────────────┬───────────────────────────────┬──────────────────────────────────────────────┤
│ YES theses                    │ NO theses                     │ Pinned: OBSERVED @slot (S3)                   │
│ ┌ Thesis (Alice, rev 2) ────┐ │ ┌ Thesis (Bob, rev 1) ───────┐│ P(YES) 17.0%  reserves x/y  L_eff             │
│ │ Title, confidence 65% CLAIM│ │ │ …                          ││ hash 3fa9…  captured by Alice 14:24           │
│ │ Assumptions ◦ ◦ ◦ (1 open  │ │ │ Assumptions ◦ ◦            ││ [Open snapshot inspector]                     │
│ │  challenge)                │ │ │ Evidence: 2 SOURCED, 1 CLAIM││───────────────────────────────────────────────│
│ │ Evidence: 1 OBSERVED,      │ │ │  1 DISPUTED                ││ Scenario strip: S3 ─ A(72%) ─ A.r2             │
│ │  2 SOURCED                 │ │ │ [Challenge] [Add evidence] ││                └ B(liquidity ×0.5)            │
│ │ [Challenge] [Respond]      │ │ └────────────────────────────┘│ [Open Scenario Lab]                           │
│ └────────────────────────────┘ │                                │───────────────────────────────────────────────│
│ [+ New thesis]                 │ [+ New thesis]                │ Timeline (live): 14:31 Bob challenged …       │
└───────────────────────────────┴───────────────────────────────┴──────────────────────────────────────────────┘
```
The centre is a two-column board of opposing theses, not a chat stream. Challenges and responses open in a side drawer attached to the item they target, with assumption-level granularity. The assumption ledger shows each assumption with its status (open challenge / answered / unchallenged). The right rail keeps the observed state, the scenario tree and the live timeline visible. There is no free-form chat box; discussion happens as structured challenges and responses (PRD §2 "not a group chat").

Other room tabs: **Scenarios** (tree + editor + compare), **Execute** (personal trade review for the connected wallet; shows "You are acting alone with wallet 7xK…; the room cannot trade for you"), **Timeline** (full ordered log with `seq`, filter by type or author, "RECORDED" label, hash chain status).

**Scenario Lab.** Left: scenario tree rooted at the chosen snapshot, nodes showing author and revision. Centre: the editor with typed assumption rows (Hypothetical price, Liquidity scale, As-of time, Trade). Each row shows the badge for its class. Output panel: observed state at `as_of` (OBSERVED, rescaled), hypothetical state if any (HYPOTHETICAL), trade results (SIMULATED), plus the disclosures list. Compare mode: two or three forks side by side, with a diff column and the input/output hashes; fork buttons on every revision.

**Portfolio.** Personal only. Table of positions per market (YES/NO balances read from chain with slot), collateral balance, open intents with statuses, and links to Verification. A banner states that positions come from the chain and Conviction holds nothing.

**Verification.** A search box (signature, snapshot id, scenario id, market PDA) and a legend of the three axes (provenance, corroboration, verification result) with the TERM §4.2 definition of `verified`, and the standing sentence "Conviction verifies only transactions linked to a Conviction intent; it does not control or review other wallet transactions." A signature that is not linked to an intent is shown as an observation (TERM §4). Transaction view: the check list (pass/fail with observed vs expected), commitment and slot, provider labels, Solscan link, failure details when `failed`. Snapshot view: integrity (hash recompute), identity consistency with a current read, and the authenticity statement "volatile fields not independently re-verifiable" (TERM §5). Scenario view: lineage chain root → leaf with hashes and `consistent`. Market view: authority, resolution status with the standing disclosure.

### 11a.7 Wallet interaction

- Connect button uses the wallet adapter modal. After connect, `auth` requests `signMessage` (not a transaction). The UI explains what is being signed.
- Trade review (`TradeReview`) shows terms from the server and, after `prepare`, a **summary decoded from the message bytes**, with a mismatch banner if the two differ. It lists: market name and PDA, outcome, direction, amount in, expected out, fee (2%), `min_output`, slippage, network and genesis hash short form, program ID, collateral mint, accounts to be created (YES/NO ATAs) with the rent note, the wallet address, and the quote's slot/age. The "Sign in wallet" button is disabled until the server's `prepare` succeeded and the decoded summary equals the reviewed terms; failures show the reason and no override. The message fingerprint (first 8 hex of `message_hash`) is displayed so a user can compare it on the Verification page.
- After submission the `SigningStatus` component shows `queued → submitted → confirmed → finalized` (or `failed`, `rejected`, `expired`) driven by the worker's observations (WebSocket `intent_status`), never by the wallet's own callback alone.
- **Review limits shown to the user** at the review step: "This summary is produced by Conviction's web application. If that application were compromised it could mislead you. Check the transaction in your wallet's own confirmation screen before approving." The review screen cannot protect a user whose frontend delivery path is compromised (TERM §10; SEC §2a).

---

## 12. Architecture decision record

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| D1 | Three deployables (web, api, worker) plus Postgres; components are modules (worker split added in rev 3, D30) | Microservices; serverless functions | Time-box; one WS process; fewer failure modes |
| D2 | Three market-state tiers (cache, snapshot, live read) | One mutable table | Snapshots must be immutable (PRD §9); cache must not be evidence |
| D3 | Server-canonical simulation; client preview non-canonical | Client-only simulation | Reproducibility and hashed outputs need a single trusted engine |
| D4 | **Revised:** server derives terms and builds the canonical unsigned message; browser decodes independently and signs; server relays only the identical signed message | Browser builds and server trusts reports (rev 1) | Review finding: a modified browser can lie about quotes, guards and simulation; message-byte binding makes the server's decision independent of client claims |
| D5 | Fastify + ws for API/WS, separate from Next | Next route handlers + external WS | Long-lived sockets and background loops |
| D6 | Commands over REST, events over WS | Commands over WS | Standard auth, idempotency, rate limits |
| D7 | No CRDT | Yjs/Automerge | No shared-document requirement; single author per entity |
| D8 | Room bound to one market, fixed | Multi-market rooms | PRD "one room per market association" and simpler snapshots |
| D9 | Invite-token membership | Public rooms | Matches journey step 4; limits abuse |
| D10 | Per-room hash-chained event log | Plain log | Cheap tamper evidence; labeled Conviction-recorded |
| D11 | IDL pinned and asserted; lookalike ID rejected in tests | Trust docs | G1 §2 discrepancy |
| D12 | Curated authorities; unlisted read-only | Show all; hide unlisted | G1 R3; visibility without enabling execution |
| D13 | Vendor helper by hash; wrap, do not edit | Re-implement curve | Exact quotes (G1 §6); reduces drift |
| D14 | Hard refusal on guard failure; no override | Warning dialogs | PRD "no unsupported operations"; mainnet risk (G1 R2) |
| D18 | Server-authoritative quote and `min_output`; client quote advisory | Accept client quote | Closes fabricated-quote + weak-minimum path (review) |
| D19 | `prepare` re-reads market and re-quotes; changed terms invalidate the intent and require re-review | Silent re-quote | SEC-02: freshness at the signing boundary, no silent term changes |
| D20 | **Revised (rev 3):** result vocabulary is per subject kind (TERM §4); `verified` exists only for `intent_transaction` and needs `corroboration = two_provider`; generic signatures are `observed`; the word "independent" is not used for providers | One flat result list | Generic observation must not read as verification against an intent; single provider never inherits two-provider trust |
| D21 | Burner wallets removed from V1 | Optional demo-only | SEC-03: contradicts "no keys stored" objective |
| D22 | Single origin (reverse proxy), host-only `__Host-` cookie, session-bound CSRF token | Cross-subdomain cookies | SEC-07 |
| D23 | Invite tokens in URL fragment, consumed once | Query-string tokens | SEC-05 |
| D24 | Canonical terminology file; three axes (provenance, corroboration, verification result) | Per-document wording | Rev 2 had four vocabularies for the same ideas |
| D25 | Snapshot claims split into integrity, identity consistency and authenticity; authenticity not claimed for volatile fields | One "verified" label | A hash of what Conviction stored is not evidence of what the chain held |
| D26 | Snapshot corroboration compares immutable identity fields only | Compare raw bytes across providers | Providers sit at different slots; volatile bytes legitimately differ |
| D27 | Durable relay: signed bytes stored with the transaction in one DB transaction; separate worker process relays and reconciles | In-request send | Crash between accept and send must not lose or duplicate a transaction |
| D28 | Approval invalidation at `submissions` and relay; message never modified after approval | Silent re-quote | Reviewer finding on bounded approvals |
| D29 | Server computes evidence content hashes over submitted text; author-supplied hashes withdrawn | Author-supplied hash | An unverifiable hash adds false assurance |
| D30 | Request process and worker process separated, with separate DB credentials | One process, two pools | Role separation is ineffective if one process holds both secrets |
| D15 | One live attempt per intent; expiry by block height | Retry freely | Prevents duplicate trade submissions |
| D16 | Wallet-signed SIWS-style login with `signMessage` | Email login; transaction-based login | PRD requires wallet identity; avoids a fake transaction **[A25]** hardware wallets without `signMessage` are unsupported in V1 |
| D17 | Snapshot hash preimage excludes retrieval metadata | Hash everything | Third-party recomputation from raw bytes + slot |

---

## 13. Unresolved assumptions register

**Ownership.** The team members are **laole** and **ema**. No assumption below has a named individual owner yet; assigning owners is itself assumption A40 and a G3 precondition. Until then every row is **unowned and escalated**; the "Resolve by" column names the gate or spike, not a person. Items marked *accepted* are product or design decisions, not evidence.

| ID | Assumption | Resolve by |
|---|---|---|
| A1 | Devnet genesis hash `EtWTRABZ…ZBG` (read from RPC 2026-12-05) is correct; confirm against a second published source | G3 |
| A2 | Wallet-adapter is still the supported library (or a successor) at implementation time | G3 |
| A3 | Drizzle (or Kysely) plus raw SQL migrations is workable for triggers/CHECKs; otherwise raw SQL migrations with a typed query layer | G3 |
| A4 | Playwright two-context e2e and a local Postgres are available in the dev environment | G3 |
| A5 | Single API instance; in-process hub is sufficient | G6 |
| A6 | Single origin via reverse proxy works for WebSocket upgrade on the chosen host | G3 |
| A7 | Resolved: all submissions go through the API relay | closed in rev 2 |
| A8 | Providers named by the team: Helius and OrbitFlare (primary assignment proposed: Helius). Keys held by the team and supplied as environment variables at G3. Independence is declared in `docs/rpc-providers.md`, not proven | G3 |
| A9 | One wallet per user in V1 | accepted |
| A10 | `getProgramAccounts` memcmp offsets 8 (authority) and 48 (collateral mint) are correct and accepted by the RPC | G3 test |
| A11 | Builder wallet(s) to seed the allow-list are supplied by the team | G3 |
| A12 | `accountSubscribe` is optional | G4 |
| A13 | `block_time` may be null; slot is the authoritative time anchor | accepted |
| A14 | Historical account state is not re-fetchable on the chosen RPC (archival access unknown) | G5 |
| A15 | `curveOut` can be imported (build-step export) or copied with attribution | G4 S6 |
| A16 | `liquidity_scale` keeps price unchanged (homogeneity) | G3 spike 11, then G4 S6 |
| A17 | Post-trade reserve update per direction can be derived and validated; otherwise single-trade only | G3 spike 12, then G4 S6 |
| A18 | `oracle/test_vectors.json` keys beyond `reserves.l_eff_1000` (G1 only inspected that and the existence of `swap`) are usable as golden data | G3 spike 12 (first step), then G4 S6 |
| A19 | Float64 results are stable across the pinned Node major and CI | G3 spike 13, then G4 S6 |
| A20 | Slippage range 10..500 bps, default 100 | product review |
| A21 | `creator_usdc` handling for swapper == creator is correct in the SDK | G5 |
| A22 | Pasting a signature is acceptable for lost-signature recovery; verifier applies G-9 against the intent | G5 |
| A23 | Token balance delta relations (fee, rounding) for a swap | G5 with a real transaction |
| A24 | Locating the resolving transaction is optional | G6 |
| A25 | Wallets without `signMessage` (some hardware setups) are out of scope | accepted |
| A26 | Two-wallet execution on one market works as source suggests (G1 §8 was source-only) | G5 |
| A27 | Team states the deadline is "the 8th". Month, year and timezone are not stated; this document assumes **8 December 2026**, the machine clock reads 7 December 2026, so about one day or less remains. **Escalated**: the full plan is not achievable in that window (see plan §0); scope must be cut by the team before G3 | team to confirm |
| A28 | UUID v4 primary keys are acceptable (time-ordering comes from `seq` and `created_at`) | accepted |
| A29 | SDK fixed-point decoding (`i80f48ToNumber`) matches on-chain Q64.64/I80F48 semantics for all decoded fields | G4 S5 test vs oracle vectors |
| A30 | Server-side fetching/hashing of evidence URLs is deferred | accepted |
| A31 | No deletion/privacy policy is required for the demo (PRD silent) | product review |
| A32 | Intents are private to their owner until linked to a room | product review |
| A33 | The five database roles and the grant matrix in DM §1 and §1a can be created and enforced on the chosen PostgreSQL host (column-level privileges, `current_user`-based transition checks) | G3 spike 8 |
| A34 | A wallet set to mainnet cannot land a transaction built with a Devnet blockhash | G5 negative test |
| A35 | `PREPARE_TOLERANCE_BPS` = 50 and `QUOTE_MAX_AGE` = 60 s are acceptable product values | product review |
| A36 | Demo wallets support `signTransaction` and do **not** inject extra instructions into the message (some wallets add guard instructions; if so, the allow-list must be extended deliberately or that wallet is unsupported) | G3 spike |
| A37 | The server can `simulateTransaction` a prepared message with `sigVerify:false` for a wallet with the required balances, and the result is reliable enough to gate signing | G3 spike |
| A38 | A wallet's signed output serializes the same message bytes it was given (no re-serialization differences) | G3 spike |
| A39 | Two RPC providers with different operators are available and return comparable `getTransaction` content | G3 |
| A40 | Team members are **laole** and **ema**. Which of them holds each residual-risk owner role (SEC §15) is not yet assigned | team to assign before G3 |
| A41 | The identity fields used for corroboration and identity checks (`authority`, `market_id`, mints, `vault`, `start_ts`, `end_ts`) are not mutated by any instruction after `initialize_market`. Read from source in G1 but not exhaustively searched | G3 source search |
| A42 | The writable/signer flags in the pinned IDL for `swap` match the expected writable set in section 9.2 | G3 IDL check |
| A43 | Two-provider `getTransaction` content (including `loadedAddresses` and token balances) is comparable between Helius and OrbitFlare | G3 spike 7 |
| A44 | The relay worker can run as a separate process on the chosen host with its own secrets | G3 |
| A45 | The auth message's `Chain ID` line format (CAIP-2 style, first 32 characters of the genesis hash) is accepted by the demo wallets' sign-in/`signMessage` UI and by the pinned wallet-adapter helpers | G3 spike 3 |

---

## 14. Evidence bundle reproducibility fix (review item A)

`~/conviction-g2/evidence-repro/` contains: `h/h.ts` (vendored helper, SHA-256 `9aec1550…a6c6`), `h/h.cjs` (esbuild output, SHA-256 `d088c5f2…5b81`), `package.json` and `package-lock.json` (SHA-256 `db875433…43d9`, `@pm-amm/sdk` 0.2.0), `scan.cjs`, `q.cjs`, `expected.sha256` (SHA-256 of `h/h.ts` and `package-lock.json`), `run.sh` (first runs `sha256sum --check --strict expected.sha256` and **fails on a mismatch**, then `npm ci --ignore-scripts`, saves `npm audit --json` to `output/npm-audit.json`, builds `h.cjs` with `esbuild@0.25.0` and prints its hash, runs both experiments), `output/` (`pins.txt`, `run.log`, `scan.out.txt`, `q.out.txt`, `npm-audit.json`). The `h.cjs` hash is printed, not asserted, because it depends on the bundler version; the asserted inputs are the helper source and the lockfile. Re-run on 2026-12-05 14:54 UTC reproduced the G1 quote values exactly. Market counts differ because chain state moved (8,490 vs 8,391 accounts); that is expected and shown in `output/scan.out.txt`. G1's original archive is untouched.

---

## 15. Outstanding risks (architecture-level)

1. **Single-key market resolution** (G1 R1): cannot be mitigated by architecture; disclosed everywhere.
1a. **Compromised server or frontend delivery** can try to make a user sign an unexpected transaction (SEC §2a). Mitigated by message-byte binding, a message-derived review, CSP and build-hash publication; not eliminated. The wallet remains a critical boundary.
2. **Float64 vs on-chain math** (G1 R5): quote error unknown until G5.
3. **Snapshot re-verifiability** (G1 R14, A14): limited to identity fields.
4. **Tiny pools** (G1 R6): simulations on thin markets show large impact; demo markets must be seeded with meaningful liquidity by the builder wallet.
5. **External dependencies:** faucet, public RPC availability, the third-party helper file (G1 R8, R11).
6. **Untested assumptions:** A10, A16, A17, A23, A26. Each has a named gate; none blocks G3.
7. **Time-box:** the plan prioritizes the two-participant demo path; P1 items are cut first.

## 16. Implementation dependencies

- G3 deliverables: repository, toolchain, pinned Node/pnpm, Postgres, two RPC providers, builder wallet address(es), two test wallets with Devnet SOL and mUSDC (funded by their owners, not by this project).
- Pinned artifacts: `@pm-amm/sdk@0.2.0`, helper hash, IDL hash.
- Decisions needed from the team: A7 (RPC exposure), A8 (providers), A11 (builder wallet), A20 (slippage bounds), A27 (deadline).

## 17. Recommended next step and readiness

Next step: formal G2 approval review of revision 3 together with `G2-final-review-report.md` and `G2-traceability-matrix.md`. If approved, G3 starts only after separate authorization and after the team resolves the deadline conflict (A27, plan §0).

**Readiness:** revision 3 is ready for formal approval review. It is not authorization to implement, to create wallets, or to sign anything.
