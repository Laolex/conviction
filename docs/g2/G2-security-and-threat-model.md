# Conviction G2: Security and Threat Model

- Status: **revision 3.1** (closure patch on revision 3; revision 3 was the final consistency and closure pass; see `G2-revision-notes.md`). Findings SEC-01 to SEC-08 and the three blockers were addressed in revision 2; revision 3 adds complete wire-format validation, durable relay, canonical vocabulary (`G2-canonical-terminology.md`, **TERM §n**), and the per-finding dependency table. Controls here are design requirements; none has been tested.
- Companion to `G2-system-architecture.md` (ARCH), `G2-data-model.md` (DM), `G2-api-contracts.md` (API). Protocol facts cite G1.
- Scope: V1 on Solana Devnet. Test tokens have no value, but the design is written as if funds were real, because the same program ID runs on mainnet with real USDC (G1 §3, R2).
- No security testing, scanning or exploitation was performed for this document. All items are design requirements and planned tests.

## 1. Assets and security objectives

| Asset | Objective |
|---|---|
| Participants' funds (in their own wallets and in the pm-AMM vaults) | Conviction holds no keys and cannot sign or autonomously move funds. It also must not become a means of **deceiving a participant into signing** something other than what they reviewed (sections 2a, 17) |
| Wallet private keys | Never seen, requested, stored (anywhere, including browser storage), or logged. No burner or in-app wallet exists in V1 |
| Research integrity (theses, evidence, snapshots, scenarios) | Attributable, tamper-evident, immutable where specified |
| Provenance labels (observed / simulated / recorded / claim / on-chain) | Never misrepresent the class of a fact |
| Session and invite secrets | Not recoverable from the database |
| Service availability during the showcase | Degrade honestly (stale labels), never fabricate |
| RPC provider keys, AI provider key | Server-side only |

Out of scope for V1 and **not mitigated**: the market authority's power to resolve incorrectly or never (G1 §7, R1); the program's single-key upgrade authority and lack of audit (G1 R10); faucet availability. These are disclosed (section 10), not defended against.

## 2. Trust boundaries

```mermaid
flowchart LR
  subgraph T0["Untrusted"]
    Net["Internet users"]
    FetchedContent["External pages / AI output"]
  end
  subgraph T1["Participant-controlled"]
    Browser["Browser + wallet"]
  end
  subgraph T2["Conviction server (trusted for research integrity, NOT for funds)"]
    API["API / WS"]
    Worker["Poller + verifier"]
    DB[("PostgreSQL")]
  end
  subgraph T3["Semi-trusted external"]
    RPC["RPC providers"]
    Faucet["Faucet (third party)"]
  end
  subgraph T4["Authoritative for chain facts"]
    Chain["Solana Devnet validators / program"]
  end
  Net --> Browser --> API
  FetchedContent -.->|data only| API
  API --> DB
  Worker --> RPC --> Chain
  Browser -->|wallet-signed tx| RPC
  Browser --> Faucet
```

Trust rules:
1. The browser is **not** trusted for identity, authorization or guard enforcement (it is a convenience layer). The wallet is trusted only for what the user approves in it.
2. The server is trusted to record research honestly, to enforce authorization, and to derive transaction terms. It is **not** custodian of funds: it holds no keys and has no signing code path, so it cannot sign on a participant's behalf. A compromised server can still serve modified application code or misleading terms, so the **frontend delivery path is a trust boundary** and wallet approval is a critical control (section 2a).
2a. The browser is untrusted for every decision the server makes. Client-reported quotes, guard results and simulations are advisory only (ARCH §9.1).
3. RPC providers are **semi-trusted**. A malicious RPC could lie about state. Mitigation: two configured providers for verification (§7.2), `finalized` commitment for final status, cluster guards, and labeling (section 7).
4. External content (evidence URLs, AI output) is data, never instructions.
5. Chain state as validated by consensus is the authority for chain facts. Conviction does not claim more than what it checked.

## 2a. Attacker capabilities (revision 2)

Each row states what the attacker can do and what remains true. "Cannot" statements are design claims to be demonstrated by the tests in section 14, not facts already shown.

| Attacker | Capabilities assumed | What Conviction's design prevents | What it does **not** prevent |
|---|---|---|---|
| Curious or malicious participant | Valid wallet session, any API call, modified browser | Editing others' content; acting as another wallet; creating a trade for someone else; fabricating a quote or a weak `min_output`; relaying a transaction that differs from the approved message | Posting misleading but attributable content; spamming within rate limits |
| Outsider | Network access, forged cross-site requests, stolen invite link | CSRF; auth replay; reading rooms without membership; reusing an invite beyond `max_uses` | Brute-force of 128-bit tokens (infeasible); social engineering of a member |
| Malicious market creator | Creates any market, any name, resolves arbitrarily | Appearing as curated; being traded through Conviction when unlisted | **Resolving incorrectly or never** (G1 R1) |
| Malicious or faulty RPC provider | Returns wrong or stale chain data | Silent acceptance of data from one source as "verified"; cluster confusion | An attacker controlling *both* providers; data wrong at the snapshot instant on a single source (labeled `single_source`) |
| **Compromised Conviction server (full)** | Read/write database, run arbitrary server code, serve arbitrary frontend JavaScript | **Autonomously signing or moving funds:** no key exists server-side and no signing path exists | **Serving modified JavaScript, building or presenting a misleading transaction, withholding or falsifying records, and trying to deceive a participant into signing something other than what was reviewed.** The wallet's own confirmation screen is then the last defense, and a user may not read it carefully |
| **Compromised frontend delivery path** (CDN, build pipeline, XSS, malicious dependency) | Run arbitrary code in the participant's browser on the app origin | Relaying through Conviction a transaction that differs from the server-approved message; marking such a transaction `verified` | The browser asking the wallet to sign a *different* transaction and submitting it **directly to an RPC, bypassing Conviction**. Mitigated by CSP, dependency pinning, published build hashes and wallet-side review; not eliminated |
| Compromised `conviction_app` DB credential or SQL injection | Anything that role may do | Altering immutable tables; writing verifier-owned columns; writing market authorities | Spoofing the authorship context for mutable-column retractions at the trigger layer (documented in DM §1); reading research data the role can read |
| Malicious operator | Allow-list CLI, database admin | Silent allow-list change (audit with change reference and hash chain) | A privileged operator rewriting an entire hash chain and its audit table (no external anchor in V1; disclosed) |
| Supply-chain attacker | Publishes a bad dependency or helper | Unreviewed version changes (exact pins, lockfile, hash assertions) | A pinned dependency that is already malicious or has an unfixed vulnerability (section 18) |

### Corrected statement about server compromise
Earlier wording said a full server compromise cannot move user funds. That was too absolute. The accurate claim is:

> Conviction does not custody keys or autonomously sign transactions. A server compromise cannot independently authorize a transaction. It could, however, manipulate the application, present misleading information, or attempt to deceive a participant into signing a malicious transaction. Wallet approval is therefore a critical security boundary, and the controls in sections 7 and 17 are designed to reduce, not eliminate, that risk.

The frontend delivery path is treated as a security boundary (ARCH §9.8).

---

## 3. Authentication, wallet ownership and sessions

### 3.1 Sign-in (revision 3; message and encoding are normative in API §2)
- Sign-In-With-Solana style. The server issues a 128-bit single-use nonce bound to the address and domain (5 min expiry) and stores the **exact message text** (`auth_nonces.message_text`). The client signs those UTF-8 bytes with `signMessage`; it sends back only `address`, `nonce` and a base64 signature. **The client never supplies the message**, so it cannot influence what is verified.
- The text names the app domain, address, URI, chain id (Devnet), nonce, issued-at and expiry, and says that the signature authorizes no transaction. This prevents replay on another site or cluster and makes the prompt unlike a transaction approval.
- **Verification** (API §2): one database transaction takes a row lock on the nonce; checks binding, expiry, unconsumed state and `failed_attempts < 5`; verifies the ed25519 signature over the stored bytes (`address` decodes to 32 bytes, signature to 64 bytes, base64 only); on success consumes the nonce, upserts the user and wallet, and creates a **new** session. On failure it increments `failed_attempts`; the nonce dies at 5. All `nonce_invalid` causes return the same body, so the response does not reveal which condition failed.
- **Concurrency and replay:** the row lock serializes two simultaneous requests carrying the same valid signature; exactly one consumes the nonce. A captured valid signature cannot be reused after consumption or after 5 minutes. Requesting a nonce for someone else's address yields a nonce only that address's owner can sign.
- **Session fixation:** a presented session cookie is ignored for authentication and revoked when a new session is issued; the new token is generated server-side after verification.
- Hardware wallets or adapters without raw-byte `signMessage` (including off-chain message wrappers) are unsupported in V1 (**A25**); the UI says so rather than falling back to an unsafe method.
- The wallet address is the identity key; a display name is cosmetic and never used for authorization.
- Tests: API §12 item 11 and the S1 acceptance criteria.

### 3.2 Wallet ownership verification
Ownership is proven at sign-in (signature) and **re-asserted at every sensitive moment**: the wallet adapter's public key must equal the session wallet before an intent is created and again immediately before requesting a signature (ARCH §9.3 G-6). A mismatch aborts.

### 3.3 Sessions, cookies and CSRF (revision 2; session rules updated in revision 3)
- Opaque random 256-bit token in a `__Host-cv_session` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`, **no `Domain`**. Database stores SHA-256 only (DM §3).
- Single origin via reverse proxy (ARCH §4.2): no CORS surface, and sibling subdomains cannot set or read the cookie.
- 12 h absolute lifetime, 1 h idle timeout, a new token at every sign-in (the presented session is revoked), at most 5 live sessions per user (the oldest is revoked), revoke on logout. A wallet change in the browser does not end the server session; the UI blocks execution until the user signs in with the new wallet.
- **CSRF defense is explicit and has two required parts** (API §1.1): (1) strict `Origin` check that rejects missing, `null` and foreign values; (2) a **session-bound token** `HMAC(csrf_secret, session_id)` in `X-Conviction-CSRF`, compared in constant time. The static custom header from revision 1 is withdrawn: it was not a token. SameSite=Lax is defense in depth only.
- WebSocket: exact `Origin` required at upgrade; `hello` with the CSRF token must precede any subscription.
- Tests: cross-origin form POST; foreign, missing and `null` Origin; same-site request from an untrusted sibling subdomain (the `__Host-` cookie must not be sent or settable); cross-origin and sibling-subdomain WebSocket upgrade; token from another session.
- Session ids never appear in URLs or logs.

## 4. Authorization

| Layer | Rule |
|---|---|
| Identity source | Only the session. Request bodies never decide the actor |
| Room access | Membership checked per request; non-members get `404` (no existence leak) |
| Write permissions | Per entity ownership table (DM §9); authorship enforced in API and by triggers using a transaction-local setting for the acting user |
| Room ≠ wallet authority | No endpoint, table or job turns a room event, thesis support, vote or consensus into an execution. Intents are created only by a user's own authenticated request and bind to their own wallet (API §7) |
| Defense in depth | Privilege-based controls hold even if the app role is compromised: no `UPDATE/DELETE` on immutable tables, column-level grants, verifier-only columns, five DB roles with exact grants (DM §1, §1a). Authorship triggers protect against application bugs, **not** against a compromised app credential (see §5) |
| WS | Subscribe re-checks membership; `member_removed` drops the subscription immediately |
| Admin | No admin UI or super-user API in V1. Allow-list changes go through the controlled procedure in §10a |

"Room membership does not grant wallet authority" (PRD §9) is enforced structurally: the server has no capability to act on a wallet, and the UI has no "approve trade" control scoped to a room.

## 5. Contribution attribution and database integrity

- Every contribution stores `author_user_id` and `author_wallet` at write time (DM §1). Revisions create new rows; nothing is overwritten.
- Another participant cannot "silently alter" a contribution because (a) no API allows it, (b) the API checks authorship, (c) `conviction_app` lacks `UPDATE`/`DELETE` on immutable tables (a privilege boundary that holds even against SQL injection under that role), (d) the room event log is hash-chained so edits to history break the chain.
- **What the authorship triggers do and do not protect (SEC-04).** They read `conviction.actor_user_id`, set per request by the API with `SET LOCAL`. The same role can set that value, so under a **compromised app credential or SQL injection** an attacker could spoof the actor for the few mutable columns (`retracted_at`, `withdrawn_at`, `closed_at`, `withdrawn_in_rev`). The triggers therefore guard against **application bugs** and make missing context fail closed; they are not claimed as an identity boundary. Everything else relies on privileges, not on the setting. Tests demonstrate the limit explicitly (DM §1).
- The hash chain protects against accidental or casual tampering and makes tampering detectable by anyone with a copy of the log. It does **not** protect against a database administrator who rewrites the whole chain; there is no external anchor in V1. This is stated on the Verification page (`RECORDED`, not `ON-CHAIN`). An optional P1 mitigation is to periodically publish the chain head hash to a place Conviction does not control (for example the SPL Memo program from a team-controlled wallet; not evaluated in G1).
- Integrity checks: a nightly job recomputes event chains and snapshot hashes and writes a `verifications` row; failures create an alert (log + visible banner in the room).
- Backups: daily logical dump; restore tested in G6.

## 6. Evidence integrity

- Three evidence classes are separated at the schema level (DM §5.3) and named as the provenance classes in TERM §2: `observed`, `sourced`, `claim`. A `claim` never renders with a source badge. A `sourced` card always shows its URL, the quoted text, the author's stated retrieval time, Conviction's recording time, and the line "Quoted by the author. Conviction did not verify this content."
- `observed` evidence points at an immutable snapshot and inherits its limits (TERM §5: integrity of Conviction's record; authenticity of volatile fields not established).
- **Hashing (TERM §9, revision 3).** The author submits the quoted text; **the server computes** the SHA-256 over its NFC-normalized UTF-8 bytes. Revision 2 accepted an author-supplied hash, which nobody could check; that is withdrawn. The hash shows only which text was submitted and when. It does not show that the URL served that text, that the page is unchanged or still exists, that the stated retrieval time is true, or that the content is true.
- The server does not fetch URLs in V1. If an isolated fetcher is later added (P1 AI, section 9), the hash it computes over the fetched bytes is stored with `content_hash_origin = fetcher_observed` and shown differently from `author_submitted`.
- Evidence cannot be deleted; retraction is visible; the dispute marker is derived and cannot be cleared by the evidence's author.
- **AI provenance (TERM §8).** AI-assisted content keeps its class (`claim` or `sourced`) and carries `ai_assisted`, `ai_draft_id`, `draft_content_hash` and `published_content_hash`, so readers can see whether the human changed the draft. The AI cannot create `observed` content (database CHECK), snapshots, simulations, intents or verifications. Evidence suggestions need a source and a fetcher-computed hash, and a human must open the source and publish it.

## 7. RPC trust, cluster guards and network confusion

### 7.1 Cluster and program confusion
The same program ID exists on mainnet (G1 §3). A wallet on the wrong cluster is the highest-impact user error. Defenses, all required:

1. Constants (genesis hash, program ID, collateral mint) compiled into server and client; no runtime setting or UI selector can change them (ARCH §7.1). The server's checks are the binding ones; client checks are advisory.
2. Server startup refuses to run the market adapter if its RPC's genesis hash differs.
3. Client checks genesis hash three times per execution and refuses on mismatch; **the server, which is the binding check, repeats it at intent creation and again at `prepare`.**
4. Market eligibility check (`owner == PROGRAM_ID`, `collateral_mint == mUSDC`) before every intent (mainnet markets use a different mint, so even a wrong-cluster read fails this check).
5. The verifier queries Devnet RPC only; a mainnet signature cannot be reported as verified.
6. The server builds the message and validates the signed message byte-for-byte (section 17); the verifier validates the landed message with the same rules.
7. The UI shows the cluster name and the first/last characters of the genesis hash on the review screen.
8. If the wallet's connection endpoint reports a different genesis hash than the constant, no transaction is built. There is no override. **[D14]**

Residual risk: in revision 2 the wallet only **signs** (`signTransaction`); the server relays to Devnet RPC. A wallet configured for another cluster cannot make Conviction submit to that cluster, and a message carrying a Devnet blockhash will not land elsewhere. A user could still take the signed bytes elsewhere; that yields nothing on mainnet because the blockhash is invalid there. **[A34]** is still confirmed in G5 with a throwaway wallet.

### 7.2 RPC trust, provider corroboration and verification policy (SEC-06; revision 3)

**Two configured providers.** `primary` and `secondary`. The team named **Helius** and **OrbitFlare** (**A8**); which is primary is confirmed at G3. They are recorded in `docs/rpc-providers.md` with: operator and service name, known infrastructure/region, separate API keys and accounts, billing owner, review date. API keys are held by the team, supplied only as environment variables, and are never written into documents, the repository or chat. Technical independence cannot be proven from outside, so the product says "two configured providers" and never "independent", "consensus" or "proven" (TERM §3.1, §7). The G3 spike checks that the two providers return identical `getTransaction` content for ten old finalized Devnet transactions (**A43**). A shared upstream is a declared residual risk (RR-8).

**What `two_provider` means.** Both configured providers returned the same content for the **compared fields** (TERM §3.2) at the stated commitment. It is not an independent-consensus proof. `finalized` is each provider's own report.

**Compared fields differ by use.** For finalized transactions: message hash, `meta.err`, slot, fee, relevant pre/post token balances, loaded addresses. For snapshots: **immutable identity fields only**. The volatile reserve and accrual fields are not compared, because two providers are normally at different slots and would legitimately differ (a revision 2 design error, corrected).

**Result table** (TERM §4; chain observations only):

| Situation | Subject | Result | Corroboration | UI label |
|---|---|---|---|---|
| Both at `finalized`, compared content identical, all intent checks pass | `intent_transaction` | `verified` | `two_provider` | MATCHES INTENT · 2 PROVIDERS |
| Same, but the signature is not linked to an intent | `transaction_observation` | `observed` | `two_provider` | CHAIN · 2 PROVIDERS |
| One provider answered (or the other is not yet at `finalized`) | `intent_transaction` / `transaction_observation` | `single_source` / `observed_single_source` | `single_source` | CHAIN · 1 PROVIDER |
| Both answered, compared content differs | either | `unverifiable` | `disagree` | PROVIDERS DISAGREE |
| Neither answered | either | `unavailable` | `none` | NO CHAIN DATA |
| Landed message or balances contradict the intent | `intent_transaction` | `mismatch` | `two_provider` or `single_source` | DOES NOT MATCH INTENT |
| Landed with an execution error | `intent_transaction` | `failed` | `two_provider` or `single_source` | FAILED (error shown) |

A `single_source` result is never converted silently into `verified`; a later check appends a new `verifications` row. Snapshot capture applies the same idea to identity fields: `two_provider` or `single_source`; a disagreement fails the capture.

**Other RPC risks:**

| Risk | Mitigation |
|---|---|
| Wrong account data from one provider | Snapshot records provider, slot and corroboration of identity fields; volatile fields are labeled not independently re-verifiable (TERM §5) |
| Provider outage | Cached values flagged `stale`; snapshot capture and fresh reads fail loudly (503); verification returns `unavailable`, not a guess; the worker keeps polling |
| Rate limit (429) | Token bucket, backoff with jitter, priority to the worker's relay and verification |
| Oversized or malformed responses | Response size caps (2 MB), timeouts (10 s), strict schema validation before decoding |
| Provider key leakage | Keys only in server env (separate for the api and worker processes); all submission and privileged reads go through the server; browsers do not receive provider keys |
| Malicious RPC in the browser | Browser RPC use is advisory only (the blockhash is server-issued); verification is server-side |

## 8. Transaction replay, duplicate submission and durable relay

- Solana transactions are replay-protected by recent blockhash (valid about 150 blocks). Conviction adds:
  - **One live attempt per intent:** a partial unique index over `transactions` in states `queued`, `submitted`, `confirmed`. `expired` is declared only after block height passes `last_valid_block_height` (or the transaction was provably never sent), so a slow transaction is never re-sent as a second trade.
  - **Signature as primary key**, derived by the server from the signed transaction. Re-posting the same signed transaction returns the existing row.
  - **Durable relay:** the signed bytes, the `transactions` row and the intent status are written in one database transaction; the worker sends the exact stored bytes, never modifies them, rebroadcasts identical bytes only, and reconciles an interrupted send against both providers before any resend (ARCH §9.6). A crash can neither lose an accepted transaction nor create a second, different one.
  - **Bounded approval:** intent TTL 10 min; terms valid for review 60 s; prepared approval 90 s or blockhash validity; the worker never sends after `approval_expires_at`; `submissions` re-checks eligibility, balances and the quote against the reviewed minimum. The message is never modified after approval.
  - `min_output` is enforced by the program (G1 §6), so even a delayed landing cannot execute below the user's reviewed bound.
- `attach-signature` stores a pending attachment; the worker validates the landed transaction against the intent's approved message and wallet. One user cannot attach someone else's transaction as their own execution; a wrong signer, program or message yields `mismatch`.
- Execution never repeats automatically: no loop creates a new attempt. Only a user action (a new `prepare` and a new review) creates one.
- The relay worker is a separate process with its own database credential and RPC keys; request-handler code cannot write `verifications` or the chain-derived columns of `transactions`.

## 9. Input validation and injection

| Surface | Control |
|---|---|
| All API bodies | Zod schemas, max sizes (bodies 64 KB, text fields per DM CHECKs), reject unknown fields |
| SQL | Parameterized queries only (Drizzle/pg); no string-built SQL; migrations are static files |
| XSS | React escaping; user text rendered as text (no `dangerouslySetInnerHTML`); a markdown subset (if enabled) is sanitized with an allow-list; CSP `default-src 'self'`, no inline scripts, `frame-ancestors 'none'`, `connect-src` limited to API/WS/RPC origins |
| Link handling (unsafe-link risk, not SSRF) | `source_url` must be `https`, a syntactically valid public hostname (no IP literals, no `localhost`, no embedded credentials), length-capped, and rendered as plain text plus a link with `rel="noopener noreferrer nofollow"` and an interstitial "you are leaving Conviction" warning. The server never connects to it in V1, so this is **link-safety**, not SSRF protection. A hostname check at submit time is not a defense against DNS changes and is not described as one |
| SSRF | V1 server does **not** fetch user-supplied URLs, so there is no SSRF surface to defend. **Before any fetching is introduced** (AI evidence search, content hashing), a separate fetcher process is required with: resolve-then-connect to the validated IP (pin the IP used for the connection to defeat DNS rebinding), re-validation on every redirect hop, block of loopback/link-local/private/metadata ranges at **connection time**, redirect limit, response size and time limits, no cookies/credentials, egress firewall deny by default |
| Prompt injection | AI input quoting, no tools, output to drafts only (ARCH §11) |
| Shell/command | None in request paths |
| Large/abusive input | Rate limits (API §10), per-room quotas: 500 theses/evidence/challenges per room, 100 snapshots, 200 scenario revisions, 20 members |
| Number handling | Amounts as strings parsed to bigint/numeric; reject out-of-range; no floats in hashed JSON |
| Deserialization | Account bytes decoded only by the pinned Anchor coder; size and discriminator checked first |

## 10. Market authority trust and resolution disclosure

- The authority allow-list is a visible product attribute (ARCH §7.3). The API returns `authority_status`, `authority_label` and the standing note; the UI shows them on Discover cards, room headers and execution reviews.
- "Curated" means Conviction chose to list the authority. It never implies a correct or timely resolution. Required copy: "The market creator resolves this market. There is no oracle or dispute process. Conviction does not verify the outcome." (G1 §7.)
- If an authority is later set to `blocked`, existing rooms stay readable, new intents on that market are refused, and the room shows a banner.
- Risk accepted: a curated builder wallet could resolve incorrectly or never. For the showcase the builder wallet is controlled by the team and disclosed.
- Unlisted-authority markets are viewable read-only with a warning, never executable (config `ALLOW_UNLISTED_MARKET_ROOMS=false`).
- The Verification page never says "verified outcome". It says "Resolved by market authority (not verified)".

## 10a. Allow-list administration (SEC-08)

The curated-authority allow-list is a privileged control: it decides which markets can host rooms and trades.

- **Source of truth:** `config/allowlist.json` in the repository, changed only through a reviewed commit (two-person review where the team size allows; otherwise the reviewer is recorded as the second party). The initial entry is the builder wallet's **exact address** (**A11**); a curated authority is never treated as a wildcard or pattern.
- **Applying a change:** the operator runs the CLI `allowlist apply --change-ref <commit>` which calls the database function `set_market_authority(...)` as `conviction_operator`. The CLI authenticates the operator (SSH key / OS account of a named person), refuses to run if the working tree differs from the referenced commit, and records the operator id.
- **Audit record:** `market_authorities_audit` (DM §4): authority, old/new status and label, reason, operator id, change reference, time, and a hash chain over rows. The function writes the audit row and the allow-list row in one transaction; no role has direct DML on `market_authorities`.
- **Independent copy:** the repository history is the second record. A nightly job compares the table against `config/allowlist.json` at HEAD and alerts (banner in operator logs) on any difference, so a database-only change is detected.
- **Limits (disclosed):** a person with database superuser access can still alter both tables and the hash chain; there is no external anchor in V1. Operator and database-admin access lists are kept short and reviewed before the showcase.
- **Effects of status changes:** `blocked` stops new intents and shows a banner in existing rooms; `curated → unlisted` stops new rooms and intents; rooms stay readable (section 10).
- Tests: direct DML denied for every role; function call writes both rows; tampering with the table is detected by the nightly diff; CLI refuses a dirty tree; audit chain verifies.

---

## 11. Sensitive key handling

| Secret | Where | Rule |
|---|---|---|
| User wallet private keys | Wallet software only | Never requested, never transmitted. No import-key field anywhere |
| Burner-wallet or in-app keys | **Not supported in V1** | The protocol's burner kit stores a key in `localStorage` (G1 §8); that contradicts the objective that keys are never stored, so burner wallets are removed from V1 entirely. Any later reintroduction needs its own threat model, consent flow, key-lifecycle and removal procedure, and must not be described as equivalent to external-wallet custody. Static test: no `localStorage`/`sessionStorage`/IndexedDB write of key material; no import of the burner helper (**G1 R15 closed by removal**) |
| Builder wallet (market creation/resolution) | Operator's local machine / CLI, outside the application | The application has no code path that creates or resolves markets; the builder key is never deployed to the server |
| Faucet | Third-party service | Never called by the server on behalf of users; client link only |
| RPC provider keys | Server env | Not logged, not exposed to the client |
| AI provider key | Separate env var, AI module only | No access from other modules |
| DB credentials | Env/secret store | Five roles with exact grants and separate secrets (DM §1): `conviction_app`, `conviction_verifier`, `conviction_ai` (P1), `conviction_operator`, `conviction_migrator` |
| CSRF secret | Server env | Used only to derive session-bound tokens; rotated on deployment |
| Session secret | Raw only in the `HttpOnly` cookie | Only the hash is stored |
| Invite token | Raw only in the URL **fragment** of the shared link and, transiently, the accept request body | Fragment never reaches servers, proxies, logs or `Referer`; the page removes it with `history.replaceState`; `Referrer-Policy: no-referrer`; `Cache-Control: no-store`; no third-party resources on the invite page; token names redacted from logs and error reports; single use by default; atomic accept (API §4); revocation immediate. Residual: browser history/screenshots/copied links of the full URL by the person who has it |

Logging: structured logs with request id; redact cookies, tokens, signatures of auth messages, RPC URLs with keys; no request bodies for auth endpoints. Transaction signatures and addresses are public data and may be logged.

Dependency hygiene: exact version pins and lockfile (`@pm-amm/sdk@0.2.0`), helper and lockfile hashes **asserted** (`expected.sha256`, `sha256sum --check` fails the run on a mismatch), `ignore-scripts` on install, a stored `npm audit` report with a written disposition (section 18; 13 findings, 6 high, as of 2026-12-06), and a test that the lookalike program ID `8V872cTKfH1gC5zBvQhrQN2DXSmRNokPPjPsBE46MZNj` appears nowhere in the code or IDL.

## 12. Availability and abuse limits

Rate limits in API §10. WebSocket caps: 5 connections/user, 20 msg/s, 4 KB messages. Invite tokens are 128-bit, single use by default, 48 h expiry, accept-rate-limited. Room creation: 5/hour/user. Sybil/spam is mitigated by wallet-signed sessions plus rate limits and invite-only rooms; reputation systems are explicitly out of scope (PRD §11).

## 13. Abuse-case table

| # | Abuse case | Actor | Impact | Mitigation | Test |
|---|---|---|---|---|---|
| 1 | Participant tries to edit or delete another participant's thesis/evidence | Member | Attribution broken | No such endpoint; author triggers; no UPDATE grant; hash chain | API 403/404 test; DB role test |
| 2 | Member impersonates another by sending their wallet/user id in a body | Member | Wrong attribution or execution | Actor taken from session only; `wallet_mismatch` | Contract test #3 |
| 3 | Room "consensus" or many thumbs-up triggers a trade | Design risk | Unauthorized trade | No code path from room data to intents; lint over routes; no job reads support counts | Route-lint test; e2e that supporting a thesis creates no intent/transaction rows |
| 4 | Server compromise tries to move funds | Attacker | Cannot sign (no keys, no signing path); **can** serve modified code or terms and try to deceive a user into signing | No keys; no signing path; message-byte binding and relay validation; message-derived review; CSP; published build hash; wallet confirmation remains a critical boundary (§2a) | Code search test: no `Keypair`/`secretKey`/signer in `apps/api`; §17 tests |
| 5 | Frontend tampering (modified client lies about quotes/guards/simulation, or asks the wallet to sign something else) | Malicious user, XSS, bad dependency | User signs a bad transaction | Server derives terms and min_output; client values advisory only; server validates the signed message byte-for-byte before relay; verifier re-validates landed message; on-chain `min_output`. **Not prevented:** direct submission of a different transaction that bypasses Conviction | §17 tests; negative test with client guards disabled; fabricated client quote has no effect |
| 6 | Wrong cluster (wallet on mainnet) | User error / attacker | Real-money trade | Constants, 3× client checks, server check, mint/program checks, verifier Devnet-only | Guard tests with a fake mainnet genesis response; A34 wrong-network wallet test |
| 7 | Fake or lookalike market (other mint, other authority, lookalike program) | Market creator | User trades a hostile market | Filters (owner, size, discriminator, mint, group), allow-list, read-only unlisted, program ID constant | Fixtures with 332-style foreign-mint accounts rejected |
| 8 | Authority resolves incorrectly or never | Market creator | Losses, locked funds | Cannot be prevented; disclosed; curated builder wallet for demo; Devnet only | UI copy test on Discover, room header, review, verification |
| 9 | Snapshot forgery (insert a made-up state) | Compromised server or insider | False research basis | Hash recompute trigger; raw bytes retained; capture from RPC only; identity checks chain-verifiable; nightly integrity job; labeled `RECORDED` | Trigger test; integrity-job test |
| 10 | Hypothetical value presented as market price | UI bug or malicious revision | Misleading research | Separate keys/types/badges; API class field; no shared fields | Contract test; UI snapshot tests for badges |
| 11 | Simulation result tampering / non-determinism | Insider or bug | Unreproducible research | `input_hash`/`output_hash`, immutable rows, recompute check, pinned engine | Golden tests; recompute check |
| 12 | Duplicate trade via double click or retry | User/bug | Double spend of intent | Intent unique `request_id`, one live attempt, expiry by block height | Concurrency test |
| 13 | Stale quote makes bad trade | Time | User receives less | Quote freshness ≤ 60 s, `marketState` rescale, `min_output`; program rejects below | Stale-quote negative test (G5) |
| 14 | Malicious evidence link (phishing/XSS/SSRF) | Member | Visitors tricked or server abused | `https` only, no server fetch, `noopener`, CSP, sanitized text | Input fuzz tests |
| 15 | Prompt injection through evidence pages | External content | AI posts misleading content | Quoted data, no tools, drafts-only, human approval, source/hash required | AI-boundary test with injection fixture |
| 16 | Invite token theft or brute force | Attacker | Unauthorized room access | 128-bit random, hashed, single use, expiry, rate limits | Brute-force limit test |
| 17 | Session theft | XSS/network | Account takeover (cannot move funds) | HttpOnly cookie, CSP, short lifetime, rotation, no funds authority | Cookie flag test |
| 18 | CSRF | Third-party site | Unwanted writes | Origin + custom header + SameSite | CSRF test |
| 19 | Auth replay | Attacker | Impersonation | Single-use nonce, domain-bound message, 5 min expiry | Replay test |
| 20 | RPC abuse / quota exhaustion by users | Any user | Outage, 429s | Per-user limits, cache, token bucket, priority | Load test (G6) |
| 21 | RPC returns false transaction status | Compromised/faulty provider | Wrong "confirmed" | Two providers; finalized; disagreement → `unverifiable` | Fake-RPC test |
| 22 | Event-log gap or reorder causing divergent client views | Bug/network | Inconsistent timeline | Gap-free `seq`, client buffering/dedup, resync | Reconnect e2e |
| 23 | Database restore/rollback hides history | Operator | History loss | Backups, chain-head hash recorded off-DB (P1), integrity job | Restore test |
| 24 | Verification page overclaims | Design/bug | Trust loss | Three axes (provenance, corroboration, verification result; TERM §1); check results stored with provider/commitment/slot; copy review | Copy/UI tests |
| 25 | Private key request or leak | Phishing/UI | Funds loss | No key input fields; burner wallets removed; logging redaction | UI audit; log scan test |
| 26 | Dependency substitution (malicious package, tampered helper) | Supply chain | Wrong math or key theft | Exact pins, lockfile integrity, helper hash assertion, `ignore-scripts` | Hash assertion in CI |
| 27 | Executing a non-curated market via direct API call | Member | Hostile market trade | Server eligibility check G-5 | API negative test |
| 28 | Room closed/removed member continues to write | Ex-member | Unauthorized contributions | Membership check per request; WS drop | Removal test |
| 29 | Builder or client inserts an unexpected instruction (transfer, approve, set-authority, memo, other program) | Compromised frontend/server or malicious wallet extension | Funds or authority loss | Exact instruction list, program allow-list, account and data checks; v0 lookup tables refused | §17.4 tests 1 to 9 |
| 30 | Stale or manipulated quote at signing time | Time, hostile client | Worse execution than reviewed | `prepare` re-reads state, re-quotes, invalidates on material change; server-derived `min_output`; no silent re-quote | §17.5 tests; fabricated-quote test |
| 31 | Database actor-context spoofing | Compromised app credential or SQL injection | Retracting/closing another user's items | Privilege boundaries for everything immutable; API authorship check; triggers documented as bug defense only | DM §1 tests (incl. documented limit) |
| 32 | Invite-token leakage via logs, referrer, history, analytics | Third parties, log readers | Unauthorized room access | Fragment token, body-only accept, redaction, no-referrer, no third-party resources, atomic single use | Log scan, referrer, replay and race tests |
| 33 | One provider lies or lags, verification inherits trust | Faulty provider | False "verified" | `single_source` ≠ `verified`; content-level agreement; disagreement → `unverifiable` | Fake-provider tests |
| 34 | Cross-origin WebSocket or form submission using the session cookie | Attacker site | Unwanted writes or data reads | Origin allow-list, session-bound CSRF token, `hello` handshake, `__Host-` host-only cookie | Cross-origin and sibling-subdomain tests |
| 35 | Silent allow-list change | Operator or database-admin insider | Hostile market becomes curated | Function-only writes, audit chain, reviewed config, nightly diff | Allow-list tests (§10a) |
| 36 | Burner or in-browser key theft | XSS, extension | Key loss | Feature removed from V1; no key material in browser storage | Static test |
| 37 | A signature not linked to any intent is presented as "verified" | UI/API bug | User believes Conviction reviewed a transaction it did not | Generic lookups return `transaction_observation` only; database CHECK allows `verified` solely for `intent_transaction`; label rules (TERM §7); standing sentence on the Verification page | CHECK tests; API §12 item 12; copy lint |
| 38 | Snapshot hash read as evidence of chain contents | Reader, UI overclaim | False confidence in research basis | Integrity, identity and authenticity separated; authenticity never claimed for volatile fields; "authentic" banned | Copy lint; snapshot verification endpoint tests |
| 39 | Author-supplied evidence hash gives false assurance | Member | Reader trusts an uncheckable hash | Server computes the hash over submitted text; limits displayed | API §12 item 15 |
| 40 | Crash between accept and send loses or duplicates a trade | Fault | Lost or double execution | Outbox in the same DB transaction; lease reconciliation; one live attempt | API §12 item 13; S7/S8 recovery tests |
| 41 | AI-drafted content passes as human-authored or as observed | Member, AI | Misleading provenance | `ai_assisted` fields, both hashes, CHECK against `observed`, AI role limited to `ai_drafts` | DM tests 20; AI-boundary test |
| 42 | False provider "disagreement" on snapshots from slot differences | Normal operation | Capture failures, or pressure to ignore disagreement | Compare immutable identity fields only | API §12 item 16 |
| 43 | Request-handler compromise writes verification results | Attacker with app credential | Fabricated `verified` | Only `conviction_verifier` can insert `verifications` and chain-derived columns; separate process and secret | Grant-matrix tests |

## 14. Security-relevant testing plan

1. **Authorization matrix tests** generated from API §11 (endpoint × role: allowed / forbidden / 404).
2. **DB permission tests** for every role in DM §1: immutable-table writes denied for `conviction_app`; verifier columns writable only by `conviction_verifier`; `market_authorities` DML denied to all; actor-context behavior including the documented limit.
3. **Static checks:** no `Keypair.fromSecretKey`, `secretKey`, `signTransaction`, or server-held signer in `apps/api`; no `localStorage`/`sessionStorage`/IndexedDB key material in `apps/web`; no import of the burner helper; no `eval`; no raw SQL concatenation (lint); lookalike program ID absent; mainnet genesis hash only in negative tests; `client_advisory` is never read by a decision (grep-based check); no summary component imports the server `spec_summary`.
4. **Transaction message tests (§17.4) and pre-sign freshness tests (§17.5)**, including the builder-inserts-an-unexpected-instruction test.
5. **Guard tests:** server RPC returning a mainnet genesis hash; wrong owner; wrong mint; resolved or near-expiry market; unlisted or blocked authority.
6. **Replay and idempotency tests:** nonce reuse; duplicate `client_request_id`; duplicate signed transaction; second live attempt; expired approval.
7. **CSRF/WebSocket/cookie tests** (§3.3) and **invite tests** (token never in logs, referrer, or URL after load; concurrent accept = exactly `max_uses`; accept vs revoke).
8. **Verification policy tests** with fake providers: both agree, one down, content disagree, both down; single-source never labeled verified.
9. **Fuzz/negative inputs** on every Zod schema and on `validateTransaction`.
10. **Integrity jobs:** tamper a row through a privileged connection; the job reports it; allow-list nightly diff.
11. **E2E (Playwright, two contexts):** A cannot alter B's content; real-time delivery; reconnect replay; supporting a thesis creates no intent.
12. **G5 on-chain negatives** (throwaway Devnet wallets): wrong-network wallet (A34), stale quote rejection (`6007`), a wallet that injects instructions (A36), failed transaction recorded `failed`.
13. **Dependency check:** the per-finding table (§18) re-run on the pinned tree; hash assertions in CI.
14. **Grant matrix test** (DM §1a): connect as each role and assert every denied cell is denied.
15. **Durable relay and recovery tests:** kill the API after commit and before the response; kill the worker mid-send; lease expiry reconciliation; approval expiry before relay; provider outage during polling (state unchanged, `unavailable` appended at most every 5 minutes).
16. **Observation versus verification tests** and **copy lint** for banned phrases (TERM §7).
17. **Auth tests:** encoding, concurrent verify, nonce death at 5 failures, session fixation and the 5-session cap.

## 15. Residual-risk register (revision 3)

Owners are **roles**; the team must name a person for each at G3 (**A40**). Review date = the gate at which acceptance is re-confirmed.

| ID | Risk | Status | Owner (role) | Review at |
|---|---|---|---|---|
| RR-1 | Market authority resolution control, no oracle/dispute | Accepted, disclosed (G1 R1) | Product owner | G6 |
| RR-2 | **Compromised server or frontend delivery misleading a user into signing**; wallet approval is the last control | Mitigated, not eliminated (§2a, §17, ARCH §9.8) | Security reviewer | G5 |
| RR-3 | Direct submission of a different transaction by a compromised client (bypasses Conviction) | Accepted; such a transaction is never labeled verified | Security reviewer | G5 |
| RR-4 | Float64 simulation vs on-chain math | Accepted, disclosed; measured in G5 (G1 R5) | Simulation lead | G5 |
| RR-5 | Snapshot volatile fields not re-verifiable from public RPC | Accepted, labeled (G1 R14, A14) | Backend lead | G5 |
| RR-6 | Protocol single-key upgrade authority and no audit | Accepted for Devnet (G1 R10) | Product owner | G6 |
| RR-7 | Database admin or operator can rewrite hash-chained logs and the allow-list audit; no external anchor | Accepted for V1; optional off-DB anchor (P1) | Backend lead | G6 |
| RR-8 | The configured providers (Helius, OrbitFlare) may share an upstream; either may lag or lie; each reports its own `finalized` | Mitigated by compared-content corroboration and the `single_source` label; independence is declared, not proven; `two_provider` is not consensus proof | Platform lead | G3 |
| RR-9 | Authorship triggers are not an identity boundary under a compromised app credential | Accepted and documented (DM §1) | Backend lead | G4 |
| RR-10 | Wallets may modify the message (injected instructions) or lack `signTransaction` | Unsupported if so; verified with demo wallets (A36, A38) | Frontend lead | G3 |
| RR-11 | Dependency vulnerabilities in the Solana client stack (§18) | Disposition written; reachability to be verified | Security reviewer | G4 |
| RR-12 | Third-party faucet and helper file availability | Accepted (G1 R8, R11) | Platform lead | G6 |
| RR-13 | Data retention with no deletion; wallet addresses are retained and shown | Decided for V1 and disclosed (DM §8); revisit before real users | Product owner | G6 |
| RR-14 | Invite link possession (history, screenshots, forwarded URLs) grants room access until used | Accepted; single use, expiry, revoke | Backend lead | G4 |
| RR-15 | A snapshot's volatile fields cannot be re-verified from public RPC; the hash covers only the integrity of Conviction's record | Accepted and labeled (TERM §5) | Backend lead | G5 |
| RR-16 | The worker process holds relay and verification authority; code execution there could mislabel results or send stored transactions | Accepted; separate process and credentials; it cannot sign or alter signed bytes | Platform lead | G4 |
| RR-17 | Wallet review cannot protect a user when the frontend delivery path is compromised; build-hash publication is release evidence, not delivery protection | Accepted, disclosed (TERM §10); off-origin decoder deferred (D-3) | Security reviewer | G5 |
| RR-18 | Authentication relies on raw-byte `signMessage`; some wallets are unsupported | Accepted (A25) | Frontend lead | G3 |

Owner roles are not yet assigned to the two team members (**laole**, **ema**, per the team); assignment is a precondition for G3 (**A40**). No person is named here because the assignment has not been made.

## 16. Disclosures required in the product

1. Devnet only; test tokens; no real funds.
2. Market creators resolve markets; no oracle; no dispute; Conviction does not verify outcomes.
3. Simulations are estimates and exclude other traders, vault solvency and rounding of the on-chain math.
4. Snapshots and research records are recorded by Conviction; a hash does not show that the data is on-chain.
5. Evidence is not verified by Conviction.
6. Conviction never holds funds or keys and cannot trade on anyone's behalf. It cannot, however, guarantee that your wallet shows the same transaction Conviction showed; read your wallet's confirmation.
7. Contributions and wallet addresses are retained and visible to room members; there is no deletion in V1.
8. `MATCHES INTENT · 2 PROVIDERS` means: the transaction that landed at finalized on two configured providers has the message Conviction approved for that intent. It does not mean the two providers have no shared upstream, that the trade was good, or that the market will resolve correctly. "Observed on one provider only" means they did not both answer.
9. Conviction verifies only transactions linked to a Conviction intent. It does not control, review or prevent other transactions your wallet signs.
10. A snapshot hash shows Conviction's record is unchanged. It does not show what the chain held; reserve and accrual fields cannot be re-verified from public RPC.
11. Evidence marked `SOURCED` is text quoted by its author with a URL. Conviction did not fetch or verify it.
12. The review screen is produced by Conviction's web application. If that application were compromised it could mislead you; check your wallet's own confirmation screen.

---

## 17. Transaction validation specification (revision 3, normative)

Purpose: ensure that the transaction a participant signs is the transaction they reviewed, and that the transaction that lands is the one Conviction approved. Revision 3 validates the **complete wire format** (serialization, signatures, account keys and metas, instructions, programs), not only the instruction list. This addresses SEC-01, SEC-02 and the review's serialization, signature, instruction and account-meta findings.

### 17.1 Where it runs
1. **Server, at `prepare`:** compiles the spec into the canonical unsigned message and records `approved_message_bytes` and `approved_message_hash`.
2. **Browser, before asking the wallet to sign:** `decodeMessage.ts` decodes the received message with no reference to server-supplied summaries and renders the review from it. A mismatch with the reviewed terms disables signing.
3. **Server, at `submissions`:** `validateTransaction(wireBytes, spec, preparation)` runs on the signed transaction before anything is stored for relay.
4. **Worker, after landing:** `validateTransaction` plus the landed-only rule 13 runs on the transaction fetched from each provider.

### 17.2 `validateTransaction` rules (every rule is a test)

| # | Rule | Code |
|---|---|---|
| 1 | **Serialization.** Length ≤ 1,232 bytes. Parses as `[compact-u16 signature count][64-byte signatures][message]`. Message version prefix is legacy or `v0`; any other version is rejected. Re-serializing the parsed transaction reproduces the input bytes exactly (rejects non-canonical compact-u16 encodings and trailing bytes) | `malformed_transaction` |
| 2 | **Signatures.** Signature count equals `header.numRequiredSignatures` and equals 1. `signatures[0]` is a valid ed25519 signature by `staticAccountKeys[0]` over the exact message bytes. No other signature slot exists | `signature_invalid`, `signer_mismatch` |
| 3 | **Header.** `numRequiredSignatures = 1`, `numReadonlySignedAccounts = 0`, and `numReadonlyUnsignedAccounts` equals the expected count | `header_mismatch` |
| 4 | **Account keys and metas.** The full static account-key list equals the compiled expected list: same length, same keys, same order. No duplicate keys. No key is unreferenced by every instruction (other than the fee payer and program ids). The signer/writable flag of every key, derived from the header, equals the expected flag. The **writable set equals exactly** the expected set (ARCH §9.2: wallet, the user's YES/NO/collateral ATAs, market, vault, YES and NO mints, DAO fee ATA, and the creator fee ATA when present) | `account_keys_mismatch`, `unexpected_writable`, `unexpected_account` |
| 5 | **No address lookup tables.** Legacy message, or `v0` with zero `addressTableLookups` | `lookup_table_not_allowed` |
| 6 | **Instruction list.** Count and order equal `spec.instructions` (ComputeBudget, ATA create YES, ATA create NO, swap) | `unexpected_instruction`, `missing_instruction` |
| 7 | **Programs.** Each instruction's program id is in {ComputeBudget, Associated Token, `PROGRAM_ID`}. Program ids are never writable and never signers | `unexpected_program` |
| 8 | **ComputeBudget.** Only `setComputeUnitLimit` with `units` equal to the spec value (default 400,000; at most 1,400,000, G1 §4 `CU.HEAVY`). `setComputeUnitPrice`, `requestHeapFrame` and `setLoadedAccountsDataSizeLimit` are rejected | `unexpected_instruction` |
| 9 | **ATA creation.** `CreateIdempotent`. Accounts exactly `[funder = wallet, ata, owner = wallet, mint, system program, token program]`. `ata` equals the address derived from `(wallet, mint, Token program)`. `mint` is `yes_mint` or `no_mint`. An ATA owned by anyone other than the wallet is rejected | `account_mismatch` |
| 10 | **Swap.** The discriminator equals the pinned IDL's `swap` discriminator, read at build time and not hard-coded. Data decodes with the IDL coder to exactly `{direction, amount_in, min_output}` equal to the spec, with no trailing bytes. Account indices resolve, **in the IDL's order**, to the expected keys: `signer`, `market`, `collateral_mint`, `yes_mint`, `no_mint`, `vault`, `user_collateral`, `user_yes`, `user_no`, `dao_usdc`, `creator_usdc` (only when expected), `token_program`. The signer/writable flag of each account equals the IDL's (**A42**) | `args_mismatch`, `account_mismatch`, `unexpected_instruction` |
| 11 | **Token program.** Only the SPL Token program `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`, the owner of the Devnet mUSDC mint (G1 §2). **Token-2022** (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) or any other token program anywhere in the account keys is rejected | `unexpected_token_program` |
| 12 | **Fee payer, blockhash, equality.** `staticAccountKeys[0]` is the intent wallet. `recentBlockhash` equals the issued blockhash. The message bytes equal `approved_message_bytes` byte for byte. This is the strongest single check; rules 1 to 11 let the browser decoder and the worker assert the same properties independently of the approved bytes | `blockhash_mismatch`, `message_mismatch` |
| 13 | **Landed-only checks (worker).** `meta.loadedAddresses` is empty. Every inner instruction's program is in {Token, System, Associated Token, `PROGRAM_ID`}. Lamport balance changes occur only for the wallet (fee and ATA rent) and the newly created ATAs. Token-balance changes occur only for the user's YES/NO/collateral ATAs, the market vault and the DAO/creator fee ATAs. Any other change | verification result `mismatch` |

Rules 11 and 13 assume the program's inner instructions are limited to those programs. That is an inference from the instruction sources in G1 and is **not yet confirmed against a real transaction** (**A23**, G5). Until then the allow-list in rule 13 is a starting point that G5 may need to extend; extending it requires a documented review, never a silent edit.

### 17.3 Behaviour on failure
- At `submissions`: `403 message_mismatch` (or `409 approval_invalid` for freshness, ARCH §9.4). Nothing is stored for relay. The intent becomes `guard_failed` with the code, and a `security_events` row records intent, wallet, code and both hashes.
- At the worker: result `mismatch` (or `failed` when rules 1 to 12 pass and `meta.err` is set). The room-visible `intent_linked` event, if any, is annotated, and the user is told which rule failed.
- Wallets that rewrite the message (for example by adding instructions) fail rule 6 or 12. Extending the allow-list is allowed only after review and a specific, documented program id; otherwise that wallet is unsupported in V1 (**A36**, **A38**).

### 17.4 Tests (all required before S7 acceptance)
1. The builder inserts an unexpected instruction (extra transfer, system program, memo, token approve, set-authority) → rejected at server validation and in the browser decoder.
2. Swap against a different market, mint, program or vault → rejected.
3. Altered `amount_in` or lowered `min_output` → rejected.
4. Altered fee payer, extra signer, or partial signature by another key → rejected.
5. `v0` message with a lookup table → rejected.
6. Reordered instructions → rejected.
7. Identical message with a different blockhash → rejected at submissions.
8. An extra writable account, or a changed signer/writable flag on a key → rejected.
9. Token-2022 or any other token program among the account keys → rejected.
10. Non-canonical compact-u16 encoding, trailing bytes, signature count greater than one, a populated unused signature slot → rejected.
11. Valid message → accepted, stored, relayed; the landed message passes the worker's rules 1 to 13.
12. Fuzz: random single-byte flips in a valid transaction never produce acceptance.
13. The review-screen summary renderer is driven only by `decodeMessage` output (static test: no import of the server's `spec_summary` in the summary component).
14. A message that fails server `simulateTransaction` is never returned for signing.
15. Landed transaction with an inserted inner instruction to a program outside the allow-list → worker result `mismatch`.

### 17.5 Pre-sign freshness and bounded approval (SEC-02)
The `prepare` procedure (API §7, ARCH §9.4) re-reads market state, re-checks eligibility, resolution and expiry, re-quotes with the pinned engine, validates `min_output` against the user's slippage choice, and returns `terms_changed` (invalidating the intent) if the fresh quote differs materially. The approval is bounded (90 s or blockhash validity) and is re-checked at `submissions` and at relay (market eligibility, balances and ATA existence, quote not below the reviewed minimum). The message is never modified after approval; any change means a new `prepare` and a new user review. Tests: stale terms; resolved market; market within 120 s of expiry; authority set to `blocked` after intent creation; quote improved beyond tolerance (re-review required); quote worsened below the reviewed minimum; balance reduced between signing and submission; approval expired before relay (never sent).

---

## 18. Dependency findings register (from the archived `npm audit`)

Source: `evidence-repro/output/npm-audit.json`, generated 2026-12-06 by `run.sh` against the locked tree with `@pm-amm/sdk@0.2.0` (`auditReportVersion 2`). Totals: 13 findings (6 high, 7 moderate, 0 critical). **Nothing was upgraded, patched or removed, and no exploitability assessment has been made.** Revision 2 contained speculative "accept for V1" statements; they are withdrawn. Each finding below is **Open** until the G3 reachability spike (plan S0 spike 10) records, for each package: (a) whether it is bundled in the browser build, the API process, the worker process or only dev/install tooling; (b) whether attacker-influenced data can reach the vulnerable function; (c) the exploitability assessment; (d) the disposition (accept with rationale, replace call site, pin different version, escalate). Dispositions are decided by the Security reviewer role.

| ID | Package | Severity | Path | Advisory (title, CWE, affected range) | Exploitability | Disposition |
|---|---|---|---|---|---|---|
| F01 | `@anchor-lang/core` | high | direct dependency; affects: `@pm-amm/sdk` | No advisory of its own; inherited from `@anchor-lang/borsh`, `@solana/web3.js`, `toml` | Not assessed | Open |
| F02 | `@pm-amm/sdk` | high | direct dependency; affects: none | No advisory of its own; inherited from `@anchor-lang/core`, `@solana/spl-token`, `@solana/web3.js` | Not assessed | Open |
| F03 | `@solana/buffer-layout-utils` | high | transitive; affects: `@solana/spl-token` | No advisory of its own; inherited from `@solana/web3.js`, `bigint-buffer` | Not assessed | Open |
| F04 | `@solana/spl-token` | high | direct dependency; affects: none | No advisory of its own; inherited from `@solana/buffer-layout-utils`, `@solana/spl-token-group`, `@solana/spl-token-metadata`, `@solana/web3.js` | Not assessed | Open |
| F05 | `bigint-buffer` | high | transitive; affects: `@solana/buffer-layout-utils` | [bigint-buffer Vulnerable to Buffer Overflow via toBigIntLE() Function](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg) (CWE-120; affected <=1.1.5) | Not assessed | Open |
| F06 | `toml` | high | transitive; affects: `@anchor-lang/core` | [toml-node: Uncontrolled Recursion](https://github.com/advisories/GHSA-82x6-q7mm-w9cf) (CWE-674; affected <4.2.0); [toml-node: Prototype Pollution Leads to `Object.prototype` Corruption ](https://github.com/advisories/GHSA-v5mp-jgw5-2x6j) (CWE-1321; affected <4.1.2); [toml-node: Quadratic-complexity DoS via many array-of-tables headers i](https://github.com/advisories/GHSA-4qx8-w7c3-pj3p) (CWE-407; affected <=5.0.0); [toml-node: Quadratic-complexity DoS via long dotted keys or table path](https://github.com/advisories/GHSA-9j65-hcg3-gc64) (CWE-407; affected <=5.0.0); [toml-node: Uncontrolled resource consumption (CPU DoS) via unbounded-l](https://github.com/advisories/GHSA-9qmh-m7c6-f92p) (CWE-400/CWE-770; affected <=5.0.0); [toml-node: Prototype pollution: parsing a TOML document can write to O](https://github.com/advisories/GHSA-h895-cgqg-jf52) (CWE-1321; affected <=5.0.0) | Not assessed | Open |
| F07 | `@anchor-lang/borsh` | moderate | transitive; affects: none | No advisory of its own; inherited from `@solana/web3.js` | Not assessed | Open |
| F08 | `@solana/spl-token-group` | moderate | transitive; affects: `@solana/spl-token` | No advisory of its own; inherited from `@solana/web3.js` | Not assessed | Open |
| F09 | `@solana/spl-token-metadata` | moderate | transitive; affects: `@solana/spl-token` | No advisory of its own; inherited from `@solana/web3.js` | Not assessed | Open |
| F10 | `@solana/web3.js` | moderate | direct dependency; affects: `@anchor-lang/borsh`, `@anchor-lang/core`, `@solana/spl-token`, `@solana/spl-token-group`, `@solana/spl-token-metadata` | No advisory of its own; inherited from `jayson` | Not assessed | Open |
| F11 | `jayson` | moderate | transitive; affects: `@solana/web3.js` | No advisory of its own; inherited from `stream-json`, `uuid` | Not assessed | Open |
| F12 | `stream-json` | moderate | transitive; affects: `jayson` | [stream-json: pick/ignore/filter/replace filters are O(depth²) on neste](https://github.com/advisories/GHSA-528h-pc64-c93x) (CWE-407; affected <=3.4.0); [stream-json: JSONC parser and verifier re-scan the whole accumulated c](https://github.com/advisories/GHSA-hqr4-qq8f-hg3x) (CWE-407; affected <=3.5.0); [stream-json has a prototype pollution issue: Assembler writes this.cur](https://github.com/advisories/GHSA-mjw6-4jj6-33hc) (CWE-1321; affected <3.6.0) | Not assessed | Open |
| F13 | `uuid` | moderate | transitive; affects: `jayson` | [uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided](https://github.com/advisories/GHSA-w5hq-g745-h8pq) (CWE-787/CWE-1285; affected <11.1.1) | Not assessed | Open |

Notes:
- `npm audit` suggests `@solana/spl-token@0.1.8` as the fix for several findings. That is a downgrade across a breaking API change that conflicts with the SDK's peer range (`^0.4`). It has **not** been adopted or evaluated.
- The vulnerable packages sit behind `@pm-amm/sdk`, `@solana/web3.js`, `@solana/spl-token` and `@anchor-lang/core`, which the architecture depends on (G1 §4). Replacement would be an architecture-level decision, not a patch.
- Facts recorded during the G1 and G2 runs, not assessments: the run log prints "bigint: Failed to load bindings, pure JS will be used", so the pure-JavaScript implementation of `bigint-buffer` was in use in that Node environment; and `toml` is reached through `@anchor-lang/core`, whose configuration-file parsing role has not been traced.
- G3 deliverable: `G3-dependency-reachability.md` with one row per finding F01 to F13 and the four fields above. Until it exists, the architecture treats all 13 as unresolved.
