# Conviction G2: Final Review Report (revision 3.1)

- Date: 2026-12-07 (system clock; earlier revisions were dated 2026-12-05 and 2026-12-06). Scope: documentation and review only. No application code, repository, dependency installation, wallet creation, signing, transaction, deployment or RPC write was performed in this pass. Read-only work in this pass: reading the documents, re-reading the saved `npm audit` JSON, and text checks (grep and small scripts) over the documents.
- Documents reviewed: `G2-system-architecture.md`, `G2-data-model.md`, `G2-api-contracts.md`, `G2-security-and-threat-model.md`, `G2-implementation-plan.md`, `G2-revision-notes.md`, plus the new `G2-canonical-terminology.md` and `G2-traceability-matrix.md`.
- Method limit: consistency was checked by reading and by text searches (stale terms, banned phrases, assumption numbers, role names, section references). **No control described in these documents has been built or tested, and "consistent" below means the documents agree with each other, not that the design works.**

## 0. Revision 3.1 (closure patch)

A review of revision 3 found one P0, three P1 and two editorial defects; all are corrected in revision 3.1 (C18 to C21 below plus the editorial items), and the consistency script found three more (C22). Corrections: `identity_unverifiable` (P0); S0 spikes relabeled as bounded feasibility spikes (P1); estimate recomputed with XL defined (P1); status vocabulary `queued`/`submitted`/`rejected` defined and propagated (P1); contradiction-range reference corrected and matrix date aligned to 2026-12-07 (editorial). No architecture changed.

**Checks run in 3.1** (script over the documents, text only, nothing executed against any chain or database): every `ARCH/DM/API/SEC/PLAN/TERM §n` reference resolves to an existing heading; the TERM §4 result sets equal the DM CHECK sets for every subject kind and the DM result enum; every result has a corroboration rule; transaction and intent status sets contain the seven mirrored states; every `A<n>` used is registered; only the five defined database roles appear; every table appears in the grant matrix; the contradiction range matches the table; no stale status wording remains. Limits: these confirm the documents agree with each other. They do not show any control works.

## 1. Recommendation

**Conditionally approve G2 (revision 3.1) as an architecture specification**, with two conditions that must be met before any G3 authorization:

1. **The team resolves the deadline conflict.** The team's stated deadline ("the 8th", read as 8 December 2026, about one day after this revision) is not compatible with the full plan (PLAN §0). The documents do not choose a cut. Either confirm the candidate minimum in PLAN §0, choose another cut, or move the date. If the S7 and S8 safeguards cannot be built, the honest option is to not ship execution (PRD §12 permits this); weakening the safeguards is not offered.
2. **Owners are assigned.** laole and ema must assign the residual-risk owner roles and the owners of open assumptions (A40). No assumption currently has a named owner.

Not recommended: reject (no contradiction found in this pass remains; the open items are evidence gaps, not design defects). Not recommended: unconditional approval (conditions above, and the open assumptions listed in section 5, which have no test evidence).

**This is not an implementation authorization, a G3 authorization, or an authorization to create wallets or sign anything.**

## 2. Findings resolved in this pass

| # | Finding (task item) | Resolution | Where |
|---|---|---|---|
| 1 | Four vocabularies for provenance, fact class, verification (canonical terminology) | One normative file with three axes; other documents defer to it; old values removed (`chain_verified`, `chain_single_source`, `fact_class`, `on_chain_verified`, `ON-CHAIN VERIFIED`) | TERM; ARCH §10, §11a.5; DM §7; API §1.6, §8 |
| 2 | Generic on-chain observation vs verification against an intent | Separate subject kinds. `verified` only for `intent_transaction`; unlinked signatures get `observed*`; DB CHECKs enforce it | TERM §4; ARCH §10.2, §10.2a; DM §7; API §8.1, §8.2 |
| 3 | Snapshot integrity vs authenticity | Three claims separated; authenticity not claimed for volatile fields; word "authentic" banned in UI | TERM §5; ARCH §8.2; DM §4.2; API §8.3 |
| 4 | Two-provider agreement vs independent consensus | `two_provider` defined as identical compared content from two configured providers; independence not claimed; Helius and OrbitFlare named | TERM §3; SEC §7.2; ARCH §4.2, §10.2 |
| 5 | Complete transaction serialization, signature, instruction and account-meta validation | 13-rule `validateTransaction` covering wire format, signature, header, key list and writable set, lookup tables, Token-2022, ATA and swap instructions, equality, landed-only checks | SEC §17.2; ARCH §9.5; PLAN S7 |
| 6 | Durable relay and verification recovery | `relay_outbox` written with the transaction in one DB transaction; separate worker; lease reconciliation; level-triggered verifier; recovery acceptance criteria and fault-injection tests | ARCH §9.6, §10.2b; DM §7; SEC §8; PLAN S7, S8 |
| 7 | Authentication message encoding, nonce consumption, session security | Exact message text, stored server-side, never echoed by the client; base64-only 64-byte signature; atomic consume; 5-failure nonce death; new session and revoke on sign-in; 5-session cap | API §2; DM §3; SEC §3.1, §3.3 |
| 8 | Five database roles with exact permissions | Single grant matrix (table by role); role-based status transitions; separate worker process and credential; AI role limited to `ai_drafts` | DM §1, §1a; ARCH §4.2; SEC §4, §11 |
| 9 | Evidence hashing and external-source limits | Server computes the hash over submitted text; author-supplied hash withdrawn; limits stated; fetcher-observed hashes distinguished | TERM §9; DM §5.3; API §5; SEC §6 |
| 10 | Wallet review limits under compromised delivery | Stated at the review step and in disclosures; build hash described as release evidence only; off-origin decoder deferred | TERM §10; ARCH §9.8, §11a.7; SEC §2a, §16, RR-17 |
| 11 | AI-generated research provenance | `ai_assisted`, draft and published hashes on every contribution table, CHECK against `observed`, retained drafts | TERM §8; DM §5, §11; ARCH §11 |
| 12 | RPC provider corroboration semantics | Compared fields defined per use; snapshots compare immutable identity fields only | TERM §3.2; SEC §7.2; ARCH §7.5; DM §4.2 |
| 13 | G3 spikes for A16, A17, A19 | Spikes 11, 12, 13, each bounded with a time box and a decision rule | PLAN S0 |
| 14 | Wallet-signing spike safety | Separate written authorization, throwaway Devnet wallets, nothing submitted, deliberately stale blockhash, no key handling, scope limited to serialization feasibility | PLAN S0 safety rules; R07 |
| 15 | Wallet serialization vs G5 trade validation | Explicitly separated; G5 needs its own authorization | PLAN S0, S7 |
| 16 | Dependency findings | Each of the 13 findings listed individually with advisory, severity, path and status **Open**; earlier speculative "accept" statements withdrawn | SEC §18; PLAN S0 spike 10 |

## 3. Contradictions discovered and corrected

| # | Contradiction | Correction |
|---|---|---|
| C1 | ARCH §7.5 contained two different `corroboration` rows | One row, defined per TERM §3.2 |
| C2 | Snapshot corroboration compared raw bytes (including volatile fields) across providers that sit at different slots, which would report false disagreement | Compare immutable identity fields only; volatile fields come from the primary read and are labeled |
| C3 | API returned `fact_class: chain_verified` for any signature, implying Conviction reviewed it | Generic lookups return `transaction_observation` and cannot be `verified` (CHECK) |
| C4 | SEC said five database roles, DM defined four, and the AI role had both "read room content" and "nothing else" | DM §1 and §1a define five roles; AI role reads nothing but `ai_drafts` |
| C5 | Revision 2 claimed the API sends the signed transaction and also that a crash cannot lose it; an in-request send cannot give that | Outbox plus worker; HTTP returns `queued` after commit |
| C6 | ARCH §4.1 and §4.2 diagrams showed wallets submitting directly to RPC while §9 said all submissions go through the relay | Diagrams show the relay path; the direct path is stated as outside the supported flow |
| C7 | One process held both the request role and the verifier role in the deployment diagram | Separate worker process with its own credential |
| C8 | Evidence kinds were named `observed_chain/external_source/user_claim` in some places and the class names elsewhere | One set (`observed`, `sourced`, `claim`) everywhere |
| C9 | The client sent the auth message back to the server, and nonce consumption was described as a check, not an atomic step | Server stores the text and compares against it; atomic consume inside a locked transaction |
| C10 | Evidence hash was author-supplied yet presented as integrity evidence | Server computes it; limits stated |
| C11 | `validateMessage` (instructions only) coexisted with a requirement to check signers, keys and token program | Renamed `validateTransaction`; whole wire format; every document updated |
| C12 | ARCH §10.1 and PLAN S8 used "four fact classes" and an `ON-CHAIN VERIFIED` badge, while DM and API used `fact_class` values (`chain_verified`, `chain_single_source`) with different meanings | One three-axis model; DM CHECKs encode TERM §4; the old names are removed from all five documents (text search) |
| C13 | The plan said "different operators" for providers while the team had named Helius and OrbitFlare; "independent" was used for the secondary provider | Named providers; "independent" removed for providers |
| C14 | SEC §18 said dependency findings were "accepted for V1" without an assessment | Withdrawn; all findings Open |
| C15 | PLAN S0 spike 6 mixed wallet serialization with trade-style signing and had no hard safety rule | Seven mandatory rules; separate authorization |
| C16 | The assumption register used a "Resolve by" column that implied ownership | Ownership note added: unowned and escalated until A40 |
| C17 | A16 to A19 were first tested in slice S6, which contradicts the plan's own "risk early" principle (PLAN §1 item 4) | Bounded G3 spikes 11 to 13 added before implementation |
| C18 | `market_identity` could record a mismatch or unavailability but had no result for provider disagreement; the database CHECK would have rejected the only honest row | Added `identity_unverifiable` (`corroboration = disagree`) across TERM, DM, API, ARCH, PLAN and the matrix (found in review of revision 3) |
| C19 | TERM §6 omitted `rejected` and used one row for `submitted` and `queued`; ARCH said an intent was `submitted` while its transaction was still `queued` | Separate definitions of `queued`, `submitted`, `rejected`, `expired`; intent status mirrors the transaction from `queued`; DM CHECKs, transitions, API, ARCH diagram and PLAN aligned (review; consistency script) |
| C20 | PLAN S0 headed its spikes "read-only" although they sign messages, create roles, configure a proxy and run local tests | Renamed bounded feasibility spikes with three categories; wallet safety rules unchanged |
| C21 | The 20 to 24 engineer-day estimate did not follow from the stated slice sizes (they sum to 16 to 18), and XL was undefined | Recomputed; XL defined as 3 days; spikes 11 to 13 added explicitly; no contingency claimed |
| C22 | DM allowed `engine_unavailable` for `snapshot_integrity` while TERM did not; TERM §4.1 had no `pending` rule although DM had one; the matrix row ids for authentication and database rows collided with assumption and ADR ids | DM split the CHECK; TERM §4.1 gained `pending`; matrix row ids renamed with AU and DB prefixes (found by the revision 3.1 consistency script)

## 4. Findings unresolved

| # | Finding | Why unresolved | Escalated to |
|---|---|---|---|
| U1 | Deadline conflict | The slice sizes sum to 16 to 18 engineer-days, about 18 to 20 with the time boxes of spikes 11 to 13, before any integration, debugging or contingency allowance; about one day remains on the assumed date (revision 3 said "20 to 24"; that figure was not derived and is corrected in 3.1) | Team (laole, ema) |
| U2 | Named owners for risks and assumptions | Not assigned | Team |
| U3 | Month, year and timezone of "the 8th" | Not stated | Team |
| U4 | The 13 dependency findings | No reachability or exploitability assessment | Security reviewer role, G3 spike 10 |
| U5 | Which provider is primary | Team named both; order not given | Team, G3 |
| U6 | Whether the demo wallets support `signTransaction` and return identical bytes | Needs the bounded spike and authorization | G3 spike 6 |
| U7 | Landed-transaction allow-list (SEC §17.2 rule 13) and fee/balance rules | Never observed on a real transaction | G5 (A23) |

## 5. Assumptions still requiring G3 evidence (all unowned)

A1 (genesis hash second source), A2 (wallet-adapter currency), A3 (migration approach), A6 (single-origin proxy with WebSocket), A8/A39/A43 (providers and content comparability), A10 (RPC memcmp filters), A11 (builder wallet address), A15 (`curveOut` export), **A16, A17, A18, A19** (simulation, spikes 11 to 13), A25 (raw-byte `signMessage`), A33 (database roles on the chosen host), A36 to A38 (wallet behavior), A41 (identity-field immutability), A42 (IDL writable flags), A44 (worker host), A45 (auth Chain ID line). Evidence needed later, not at G3: A14 (historical state), A21, A23, A26, A34 (G5). Product decisions recorded without evidence: A20, A31, A32, A35.

## 6. Security controls that are design requirements and not yet tested

All of them. In particular: message validation (SEC §17.2), approval invalidation and bounded approval, durable relay and recovery, the database grant matrix and CHECKs, role-based transitions, the auth flow and session rules, CSRF and Origin handling, invite handling, the allow-list procedure, the hash chains, the copy lint, and the verification state machine. Each has a named test in SEC §14 and PLAN S1 to S8. A passing document-consistency check is not evidence that any of these works.

## 7. Explicitly deferred features

| ID | Deferred | Reason |
|---|---|---|
| D-1 | External anchor for hash chains (for example publishing chain heads off-database) | Not evaluated; V1 labels records `RECORDED` |
| D-2 | Per-request database roles or signed actor claims | Needed only for a stronger authorship guarantee than the triggers give |
| D-3 | Off-origin transaction decoder (a script outside the app origin) | Would reduce compromised-frontend risk; not a V1 control |
| D-4 | Server-side fetching and hashing of evidence URLs, and the AI fetcher | SSRF controls and an isolated fetcher process required first |
| D-5 | Multi-outcome groups, vaults, bet vaults, LP flows, market creation and resolution UI | Out of V1 scope (G1 §11) |
| D-6 | Step-up (fresh signature) authentication for execution | V1 relies on the session plus the wallet prompt |
| D-7 | Hardware wallets whose `signMessage` wraps or prefixes messages | Unsupported (A25) |
| D-8 | AI assistant features | P1; schema exists, behavior not built |
| D-9 | Horizontal scaling and a message broker | Single API instance assumed (A5) |
| D-10 | Mainnet | Prohibited in V1 |
| D-11 | Burner wallets | Removed (SEC §11) |
| D-12 | Independent proof of provider independence | Not possible from the outside; declared only |

## 8. List of document changes in this pass, with rationale

| Document | Change | Rationale |
|---|---|---|
| `G2-canonical-terminology.md` (new) | Normative vocabulary, subject kinds, allowed combinations, snapshot claims, evidence hashing, AI provenance, banned phrases | Resolve inconsistent terminology (findings 1 to 4, 9 to 12) |
| `G2-traceability-matrix.md` (new) | Decision to document mapping with status | Task deliverable 4 |
| `G2-final-review-report.md` (new) | This report | Task deliverable 5 |
| `G2-system-architecture.md` | Header; process separation (three deployables); diagrams for relay and corroboration; snapshot claims (§8.2); §9.4 to §9.8 rewritten (wire-format validation, approval invalidation, durable relay, delivery-integrity wording); §10 rewritten (three axes, intent-transaction vs observation, recovery); AI provenance; badges; evidence class names; ADR D20 revised and D24 to D30 added; assumptions A8, A16 to A19, A27, A33, A40 revised and A41 to A45 added; deadline escalation | Findings 1 to 12; contradictions C1 to C22 |
| `G2-data-model.md` | Five-role description and grant matrix (§1a); auth nonce stores message text, attempt counter; session replacement; notices table; snapshot corroboration columns; evidence rewritten (server hash, class names, AI hashes); AI provenance columns on thesis revisions, challenges, responses, scenario revisions; `transactions` states; `relay_outbox`; `signature_attachments`; `verifications` CHECKs by subject kind; `ai_drafts`; immutability, retention and test list | Findings 2, 3, 6 to 9, 11 |
| `G2-api-contracts.md` | Provenance envelope; notices; auth message and endpoints; session summary; evidence payload; snapshot response; submissions and attach-signature; execution response; §8 verification rewritten (8.1 to 8.5); WebSocket status; rate limits; error codes; contract tests 11 to 17 | Findings 1 to 3, 6, 7, 9 |
| `G2-security-and-threat-model.md` | Header; sign-in (§3.1); sessions; evidence integrity (§6); RPC corroboration (§7.2); replay and relay (§8); abuse cases 37 to 43; tests; residual risks RR-15 to RR-18 and owner note; disclosures 8 to 12; §17 replaced by 13-rule `validateTransaction`; §18 per-finding dependency register | Findings 1 to 12, 16 |
| `G2-implementation-plan.md` | §0 deadline conflict; spikes 6 (safety rules), 7, 10 to 13; S1, S3, S4, S5 criteria; S7 and S8 rewritten with relay and recovery criteria and canonical results; S9 disclosure list; test strategy; cut line; dependency checklist | Findings 6, 13 to 16; deadline |
| `G2-revision-notes.md` | Revision 3 section appended; revision 2 history preserved | Preserve history (task rule) |
| `evidence-repro/` | Unchanged in this pass | Evidence preserved |
| `README.md` | Updated reading order | Navigation |

## 9. Boundary compliance

- No application code written; no Git repository initialized; no dependencies installed; no deployment.
- **No wallet was created and no key was generated.** An earlier attempt in this session to generate wallets was rejected and nothing was created (`~/conviction-secrets` does not exist). Wallet creation belongs to the wallet owners at G3.
- No transaction signed or submitted; no market created.
- The G1 report and the G1 and G2 revision 2 archives are untouched. Revision history is preserved in `G2-revision-notes.md`.
- The Helius and OrbitFlare API keys have not been requested, received or stored.

## 10. Readiness statement

The five documents agree with each other and with `G2-canonical-terminology.md` on the points listed in sections 2 and 3, as far as reading and text search can establish. The architecture is **ready for formal approval review**. It is **not** ready for implementation: the deadline conflict, the owner assignment and the open assumptions in section 5 come first, and the next gate (G3) requires separate authorization.
