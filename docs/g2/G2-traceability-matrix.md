# Conviction G2: Cross-document Traceability Matrix (revision 3.1)

- Companion to the six G2 documents. Abbreviations: **TERM** canonical terminology, **ARCH** architecture, **DM** data model, **API** API contracts, **SEC** security and threat model, **PLAN** implementation plan, **G1** `~/conviction-g1/G1-protocol-feasibility.md`.
- "Source" is where the decision is defined. "Dependents" are every other place that must agree with it. ID prefixes: T terminology, E execution and relay, AU authentication, DB database and retention, R risk and process (these are matrix row ids, not the ADR ids D1 to D30, the deferred ids D-1 to D-12, or the assumption ids A1 to A45). "Status" values: **Consistent** (all dependents checked against the source text on 2026-12-07 by reading and grep, not by running anything), **Open** (needs evidence), **Escalated** (needs a team decision), **Deferred**.
- "Consistent" means the documents agree with each other. It does **not** mean the control works. No control has been tested.

## 1. Security and protocol decisions

| ID | Decision or requirement | Source | Dependents | Status | Remaining risk or evidence needed |
|---|---|---|---|---|---|
| T01 | Three separate axes: provenance, corroboration, verification result | TERM §1 | ARCH §10.1, §11a.5; API §1.6, §8; DM §7; SEC §7.2, §16; PLAN S8 | Consistent | Copy lint must be built (PLAN S0) and run in CI |
| T02 | `verified` exists only for `intent_transaction` with `two_provider`; `pending` only with `corroboration = none` | TERM §4.1, §4.2 | ARCH §10.2, D20; API §8.1; DM §7 (CHECKs, tests 13, 17); SEC §7.2, §13 #37; PLAN S8 | Consistent | DB CHECK untested; CHECK matrix test in PLAN S8 |
| T03 | Generic signatures are `observed`, never `verified` | TERM §4 | ARCH §10.2a; API §8.2, §12 item 12; DM §7; SEC §13 #37; PLAN S8 | Consistent | UI copy must carry the standing sentence (TERM §6) |
| T04 | Verification claims apply only to transactions linked to a Conviction intent | TERM §6 | ARCH §10.1, §11a.6 (Verification), §9.6; SEC §16 item 9; API §8 | Consistent | Not enforceable against a compromised frontend (RR-3) |
| T05 | Snapshot claims split: integrity, identity consistency, authenticity | TERM §5 | ARCH §8.2, D25; DM §4.2; API §6, §8.3; SEC §13 #38, §16 item 10; PLAN S5, S8 | Consistent | Authenticity of volatile fields not establishable (A14; RR-15) |
| T06 | Snapshot corroboration compares immutable identity fields only. **Provider disagreement on a market identity check is `identity_unverifiable` (`corroboration = disagree`), never `identity_mismatch`**; disagreement at capture fails the capture | TERM §3.2, §4, §4.1 | ARCH §7.5, §10.3, D26; DM §4.2, §7 (CHECKs, test 17); API §6, §8.3, §12 item 16; SEC §7.2; PLAN S5, S8 | Consistent | **A41**: immutability of identity fields is read from G1 source, not exhaustively searched. PLAN S5 requires the source search |
| T07 | `two_provider` is not independent consensus; providers are Helius and OrbitFlare, declared not proven | TERM §3.1, §7 | ARCH §4.2, §10.2; SEC §7.2, RR-8; API §8.1 `meaning`; PLAN S0 spike 7 | Consistent | A43: content comparability unverified. Shared upstream unknown |
| T08 | Banned phrases and label rules | TERM §7 | SEC §14 test 16, §16; PLAN S0 (copy lint), S8 | Consistent | Lint not built; list may need extension |
| T09 | AI provenance: modifier, draft and published hashes, never `observed` | TERM §8 | ARCH §11 rules 3 and 5; DM §5 tables (thesis revisions, challenges, responses, scenario revisions, evidence), §11; API §5; SEC §6, §13 #41 | Consistent | AI is P1; schema exists in V1; behavior untested |
| T10 | Evidence hash computed by the server over submitted text | TERM §9 | DM §5.3; API §5 (Evidence); SEC §6, §13 #39; PLAN S4 | Consistent | A hash shows what was submitted, nothing about the source. Fetching deferred (D-4) |
| T11 | Wallet review is not protection against a compromised frontend | TERM §10 | ARCH §9.8, §11a.7, §15 item 1a; SEC §2a, §16 item 12, RR-2, RR-17; PLAN S7 | Consistent | Residual risk accepted; off-origin decoder deferred (D-3) |
| E01 | Server derives terms and `min_output`; client values advisory | ARCH §9.1, §9.2, D18 | API §7 (create, prepare); DM §7 (`terms`, `client_advisory`, CHECK); SEC §2a, §17.5; PLAN S7 | Consistent | Untested |
| E02 | Full transaction wire-format validation (serialization, signatures, header, writable set, lookup tables, Token-2022, instruction list, equality) | SEC §17.2 | ARCH §9.5, §10.2 check 5; API §7 submissions; DM §7 (hash CHECK); PLAN S7 (acceptance, tests); S8 | Consistent | **A42** (IDL writable flags), **A23** (landed-transaction inner-instruction and balance allow-list, rule 13) need G3/G5 evidence |
| E03 | Approval is bounded; re-checked at `prepare`, `submissions`, relay; message never modified | ARCH §9.4, D28 | API §7; DM §7 (`approval_expires_at`, outbox); SEC §8, §17.5; PLAN S7 | Consistent | Tolerance and ages are product values (A35) |
| E04 | Durable relay: outbox written with the transaction in one DB transaction; separate worker; lease reconciliation; one live attempt | ARCH §9.6, D27, D30 | API §7 submissions, §12 item 13; DM §1, §1a, §7 (`relay_outbox`, `transactions` states, unique index); SEC §8, RR-16, abuse #40; PLAN S7 (recovery criteria) | Consistent | Fault-injection tests not written; worker host (A44) |
| E05 | Verification is a level-triggered reconciler; provider outage does not change state | ARCH §10.2b | DM §7 (`verifications` append-only); API §8; SEC §14 test 15; PLAN S8 (recovery criteria) | Consistent | Untested |
| E06 | Intent submission cannot be started from a room | ARCH §5.8; SEC §4 | API §7 ("Not provided"), §12 item 8; DM §7 (provenance only); PLAN S7 | Consistent | Route lint and e2e test not built |
| E07 | Status vocabulary: `queued` (persisted, waiting for relay), `submitted` (worker sent it; an RPC accepted), `rejected` (RPC definitively refused; reason recorded), `expired` (never sent, or sent and never landed), plus `confirmed`, `finalized`, `failed`. Intent status mirrors the live transaction from `queued` onward | TERM §6; ARCH §9.6 | DM §1 (role transitions), §7 (both CHECKs, outbox mapping); API §7, §9.2 (`intent_status`); PLAN S7, S8; SEC §8 | Consistent | Worker-only transitions untested |
| AU01 | Auth message encoding, stored message text, atomic nonce consume, 5-failure limit, base64-only signature | API §2; DM §3 | SEC §3.1; ARCH §4.4; PLAN S1; API §12 item 11 | Consistent | **A45** (Chain ID line format with demo wallets), **A25** (raw-byte `signMessage`) |
| AU02 | Session security: new token each sign-in, revoke old, 5-session cap, `__Host-` cookie, session-bound CSRF, strict Origin | API §1.1, §2; DM §3 | SEC §3.3; ARCH §4.2; PLAN S1 | Consistent | **A6** single-origin proxy on the chosen host untested |
| AU03 | Invite token in fragment, body-only accept, atomic single use | API §4 (Invites) | SEC §11, abuse #32; DM §5 (`room_invites`); ARCH §4.4; PLAN S3 | Consistent | Race and log-redaction tests not built |
| DB01 | Five database roles and exact grant matrix | DM §1, §1a | SEC §4, §5, §11, §13 #43; ARCH §4.2 (process separation), A33; PLAN S0 spike 8, S1; API §11 | Consistent | **A33** untested. Triggers are not an identity boundary (SEC §5; RR-9). Role separation does not defend against code execution in a process holding the other role's secret (ARCH §4.2) |
| DB02 | Role-based status transitions (`current_user`) | DM §1 | DM §7, §13 test 19; SEC §14 | Consistent | Untested |
| DB03 | Evidence classes `observed`/`sourced`/`claim` with CHECKs | DM §5.3 | TERM §2; API §5; ARCH §6; SEC §6; PLAN S4 | Consistent | Renamed from rev 2 names across all documents |
| DB04 | Retention: no deletion; notices before posting and before first intent | DM §3, §8; API §1.7 | SEC §16 items 7, RR-13; PLAN S3, S4 | Consistent | Product decision recorded, not reviewed with participants |
| DB05 | Allow-list through `set_market_authority()` with audit hash chain | SEC §10a; DM §1a, §4 | ARCH §7.3; API §3 (`trust`); PLAN S2 | Consistent | Operator procedure untested; DB superuser can still alter (RR-7) |
| DB06 | Burner wallets removed from V1 | SEC §11 | ARCH D21; PLAN S7 static checks | Consistent | |
| R01 | Hypothetical conversion `reservesFromPrice` and swap simulation use pm-AMM mechanics | ARCH §8.4 | DM §6.1, §6.2; API §6; PLAN S6, S0 spikes 11 to 13; G1 §6 | Consistent | **A16, A17, A18, A19** open; each has a bounded G3 spike and a decision rule |
| R02 | Dependency findings F01 to F13 open until reachability is assessed | SEC §18 | PLAN S0 spike 10; ARCH §15; SEC RR-11 | Consistent | No exploitability assessment exists. Upgrading is not authorized |
| R03 | Provider names Helius and OrbitFlare; keys as environment variables only | ARCH §4.2, A8 | SEC §7.2; PLAN S0, §10 | Consistent | Which is primary: confirm at G3 |
| R04 | Deadline "the 8th"; estimate 16 to 18 engineer-days from slice sizes, about 18 to 20 with spikes 11 to 13, no contingency (XL defined as 3 days) | PLAN §0 | ARCH A27, §17; final report U1 | **Escalated** | The full plan does not fit; team must decide the cut or extend |
| R05 | Residual-risk owners: laole and ema | SEC §15 | ARCH A40; PLAN S0, §10 | **Escalated** | Roles not yet assigned to either person |
| R06 | No wallets created; no keys held by any document or process | SEC §11; PLAN S0 | README; this matrix | Consistent | Wallet creation is the owners' G3 task |
| R07 | Wallet serialization feasibility is separate from G5 trade validation. S0 spikes are bounded experiments in three categories (RPC reads, local environment changes, wallet interaction); only the first is read-only | PLAN S0 (spike categories and safety rules) | PLAN S7 (G5 manual verification); ARCH A26, A34, A36 to A38 | Consistent | Wallet-interaction spikes (3 and 6) need their own written authorization |

## 2. Review findings from the prior two reviews

| Finding | Resolved in | Status |
|---|---|---|
| SEC-01 malicious transaction presentation / server-compromise claim | SEC §2a, §17; ARCH §9.1, §9.5, §9.8 | Design addressed; untested |
| SEC-02 pre-sign freshness | ARCH §9.4; API §7; SEC §17.5 | Design addressed; untested |
| SEC-03 burner wallet contradiction | SEC §11 | Closed by removal |
| SEC-04 DB actor context | DM §1, §1a; SEC §5 | Design addressed; limits documented |
| SEC-05 invite token leakage | API §4; SEC §11 | Design addressed; untested |
| SEC-06 RPC independence / quorum | TERM §3; SEC §7.2; ARCH §10.2 | Design addressed; independence not provable |
| SEC-07 CSRF precision | API §1.1; SEC §3.3 | Design addressed; untested |
| SEC-08 allow-list administration | SEC §10a; DM §1a, §4 | Design addressed; untested |
| Blocker 1 transaction binding | ARCH §9; SEC §17; API §7; DM §7 | Design addressed; untested |
| Blocker 2 compromise wording | SEC §2a | Closed (wording) |
| Blocker 3 verification semantics | TERM §4; ARCH §10; DM §7 | Closed in design; CHECKs untested |
| Review: bypass and "controls all wallet transactions" | TERM §6; ARCH §10.1; SEC RR-3 | Closed (wording) and accepted risk |
| Review: allow-list must cover ALTs, signers, token programs, writable accounts | SEC §17.2 rules 3 to 5, 9 to 11 | Design addressed; **A42** open |
| Review: bounded approval, no auto re-quote | ARCH §9.4, D28 | Design addressed |
| Review: provider quorum wording | TERM §3.1, §7 | Closed (wording) |
| Review: build hash is not delivery protection | ARCH §9.8; TERM §10 | Closed (wording) |
| Review: retention and wallet visibility at point of contribution | API §1.7; DM §3, §8; PLAN S3, S4 | Design addressed |
| Review: dependency findings recorded per finding | SEC §18; PLAN S0 spike 10 | Recorded; **assessment open** |
| Review: durable relay and verification recovery | ARCH §9.6, §10.2b; DM §7; PLAN S7, S8 | Design addressed; untested |
| Review: snapshot integrity vs authenticity | TERM §5 | Closed (wording) |
| Review: AI-generated research provenance | TERM §8; DM §5, §11 | Design addressed; P1 |

## 3. Assumptions and their gate

See ARCH §13 (A1 to A45). Owners are unassigned (A40); every row is escalated until laole and ema assign them. The assumptions this pass touched: A8, A16 to A19 (new spikes 11 to 13), A27 (deadline), A33, A36 to A45.
