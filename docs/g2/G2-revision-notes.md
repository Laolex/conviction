# G2 revision log

Revision 3 is at the end of this file. Revision 2 text is preserved unchanged below it for history.

---

# Revision 2: change log against the two reviews

Revision 2 responds to (a) the security review SEC-01 to SEC-08 and (b) the overall G2 review with three blockers. **Nothing here was implemented or tested.** Every new control is a design requirement with a named test in the implementation plan.

## Blockers from the G2 review

| Blocker | Change | Where |
|---|---|---|
| 1. Bind the actual transaction to the intent; client-reported quote/guards/simulation must not be authoritative | Server now derives the quote and `min_output` from a fresh read; builds the canonical unsigned message from a hashed `TransactionSpec`; runs `simulateTransaction` itself; accepts a signed transaction only if its message equals the approved message byte-for-byte and passes 11 validation rules; relays it itself. Client values go to `client_advisory`, which no decision reads. `ready` replaced by `prepare` | ARCH §9; API §7; DM §7; SEC §17 |
| 2. Correct the "full server compromise cannot move funds" claim | Replaced with the accurate statement; attacker-capability table added; frontend delivery path declared a trust boundary with CSP, pinned dependencies and a published build hash | SEC §2a, §1, §2; ARCH §9.8 |
| 3. Verification status semantics | Result states `verified` / `single_source` / `mismatch` / `failed` / `unverifiable` / `unavailable` / `pending`; `verified` requires both providers at `finalized` agreeing on message hash, error, slot, fee and token balances; DB CHECK ties `fact_class` to result | ARCH §10.2; DM §7; API §8; SEC §7.2 |

## Security findings

| ID | Resolution | Where |
|---|---|---|
| SEC-01 | Message decoding, instruction/program/account allow-list, review summary derived from message bytes, unexpected-instruction tests | SEC §17; ARCH §9.5, §11a.7 |
| SEC-02 | `prepare` re-reads state, re-checks eligibility/resolution/expiry, re-quotes, validates `min_output` against the user's slippage choice, invalidates on material change; no silent re-quote; approval expiry | ARCH §9.4; API §7; SEC §17.5 |
| SEC-03 | Burner wallets removed from V1; static test for key material in browser storage | SEC §11, §13 #36; ARCH D21 |
| SEC-04 | Four plus one DB roles with exact grants; actor-context setting documented as protection against application bugs only, not against a compromised app credential; privilege boundaries identified as the real controls; tests include the documented limit | DM §1; SEC §5, §2a |
| SEC-05 | Invite token in URL fragment, body-only accept, atomic single-use accept, `no-referrer`, `no-store`, log redaction, no third-party resources | API §4; SEC §11; ARCH D23 |
| SEC-06 | "Independent" dropped; providers documented in `docs/rpc-providers.md`; quorum table; single-source never inherits two-provider trust | SEC §7.2; ARCH §10.2 |
| SEC-07 | Session-bound CSRF token plus strict Origin check (missing/`null` rejected); `__Host-` host-only cookie; single origin; WebSocket `hello` handshake; sibling-subdomain and cross-origin WebSocket tests | API §1.1; SEC §3.3 |
| SEC-08 | Allow-list changes only through `set_market_authority()` by a dedicated role, audit table with hash chain and change reference, reviewed `config/allowlist.json`, nightly diff, exact-address entries | SEC §10a; DM §1, §4 |

## Other corrections from the overall review

| Item | Change |
|---|---|
| DB roles inconsistent between SEC and DM | Single role table in DM §1, referenced by SEC |
| Helper integrity only printed | `run.sh` now fails on mismatch against `expected.sha256` (helper and lockfile) |
| npm audit findings unreviewed | Report preserved at `evidence-repro/output/npm-audit.json` (13 findings: 6 high, 7 moderate); written disposition in SEC §18. Reachability not yet verified; nothing upgraded |
| Allow-list admin audit | See SEC-08 |
| Retention | Decided and disclosed for V1: no hard deletion, wallet addresses retained and visible to members (DM §8; SEC §16) |
| SSRF wording | Unsafe-link handling distinguished from SSRF; connection-time controls listed for any future fetching (SEC §9) |
| Residual-risk owners | Register RR-1 to RR-14 with owner roles; naming people is assumption A40 |
| Quote integrity | Server-authoritative quote and `min_output`; fabricated client quote has no effect (test) |
| Product decisions | Slippage 10 to 500 bps (default 100) and intent privacy kept; tolerance and quote-age defaults added as A35; deadline still unknown (A27) |

## New or changed assumptions
A6 (single origin, revised), A7 (closed: relay), A22 (revised), A35 (prepare tolerance, quote age), A36 (wallets support `signTransaction` and do not inject instructions), A37 (server simulation with `sigVerify:false` is reliable), A38 (wallet returns identical message bytes), A39 (two providers with comparable `getTransaction` content), A40 (named risk owners). Spikes for A36 to A39 are in S0.

## Not changed, deliberately
Direct integration with the canonical pm-AMM, Devnet-only, no custom program, server-authoritative rooms, immutable snapshots and scenario lineage, AI subordinate and optional. Security-review recommendations about CSRF and DB triggers were applied as stated: the controls were made precise and their limits documented, rather than claiming stronger guarantees.

## Known gaps after revision 2
- The compromised-frontend case that submits a different transaction directly to an RPC cannot be blocked by Conviction (RR-3).
- The authorship-trigger limit under a compromised app credential is documented, not removed (RR-9).
- Provider independence is declared, not proven (RR-8).
- Dependency reachability for the audit findings is unverified (RR-11).
- No test has been run for any control above.

---

# Revision 3: final consistency and closure pass (2026-12-07)

Task: documentation only. Full account: `G2-final-review-report.md` (findings resolved, contradictions corrected, unresolved items, deferred features, recommendation). Cross-references: `G2-traceability-matrix.md`. Vocabulary: `G2-canonical-terminology.md`.

## What changed
- New files: `G2-canonical-terminology.md`, `G2-traceability-matrix.md`, `G2-final-review-report.md`.
- Terminology: provenance, chain corroboration and verification result are now three axes. `verified` exists only for a transaction checked against a Conviction intent, with two configured providers at `finalized`. Unlinked signatures are only `observed`. Snapshots separate integrity, identity consistency and authenticity.
- Transaction safety: `validateMessage` became `validateTransaction` and covers the whole wire format (13 rules). Approval is re-checked at `prepare`, `submissions` and relay. Durable relay through an outbox and a separate worker process. Level-triggered verification recovery.
- Auth and sessions: exact message text stored server-side; base64-only signature; atomic nonce consume; 5-failure nonce death; session fixation defense; 5-session cap.
- Database: five roles with a table-by-role grant matrix; role-based status transitions; notices table; relay and attachment tables; verification CHECKs by subject kind.
- Evidence: server-computed hash over author-submitted text; class names `observed`, `sourced`, `claim`; AI provenance columns.
- Dependencies: all 13 findings listed individually as Open; speculative "accept" wording withdrawn.
- Plan: deadline conflict section; spikes 11 to 13 for A16, A17, A19; seven wallet-spike safety rules; wallet serialization separated from G5; relay and verification recovery acceptance criteria; canonical wording in S8.
- Providers named: Helius and OrbitFlare. Team named: laole and ema. Deadline: "the 8th" (escalated).

## What did not change
Revision 2 history, the G1 report and archive, the evidence bundle, the product scope, and the decision to integrate with the existing pm-AMM on Devnet without a custom program.

## Not done, on purpose
No wallets or keys were created (an earlier attempt was rejected and left nothing). No API keys were requested or stored. No code, installs, deployments or transactions. No implementation or G3 authorization is implied.

---

# Revision 3.1: closure patch (2026-12-07)

Responds to the review of revision 3. Architecture unchanged.

| Item | Change |
|---|---|
| P0 identity verification could not represent provider disagreement | New result `identity_unverifiable` (`corroboration = disagree`) for `market_identity`; `identity_mismatch` now means the provider answer(s) agree and differ from the stored record. TERM §4, §4.1; DM §7 CHECKs and tests; API §8.3; ARCH §10.3; PLAN S8; matrix T06 |
| P1 S0 spikes mislabeled read-only | "Bounded feasibility spikes" in three categories (RPC reads, local environment changes, wallet interaction); wallet safety rules unchanged; spike 3 classified as wallet interaction because it signs the sign-in text |
| P1 estimate | Recomputed: slice sizes 16 to 18 engineer-days; about 18 to 20 with spikes 11 to 13; XL defined as 3 days; no contingency claimed; the earlier 20 to 24 withdrawn |
| P1 status vocabulary | TERM §6 defines `queued`, `submitted`, `rejected`, `expired` separately; intent status gains `queued` and `rejected`; DM CHECKs, role transitions, outbox mapping, ARCH diagram and PLAN aligned; `rejected` requires a recorded reason |
| Editorial | Contradiction range corrected; matrix date aligned to 2026-12-07 |
| Found by the 3.1 consistency script | `snapshot_integrity` result set aligned between TERM and DM; `pending` rule added to TERM §4.1; matrix row ids renamed to avoid collisions with assumption and ADR ids |

Not done: no wallets, keys, code, installs or transactions. Team decisions (deadline, scope, owners) remain open.
