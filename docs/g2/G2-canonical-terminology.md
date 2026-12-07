# Conviction G2: Canonical Terminology (revision 3.1, normative)

- Purpose: one vocabulary for provenance, assurance, verification and labels. If another G2 document disagrees with this file, this file wins and the other document has a defect.
- Cited as **TERM §n** by the other documents. Protocol facts cite G1 (`~/conviction-g1/G1-protocol-feasibility.md`).
- Nothing here describes tested behavior. Every statement is a design requirement.

## 1. Three separate axes

Revision 2 mixed three different questions under the names "fact class", "provenance class" and "verification". They are now separate.

| Axis | Question it answers | Applies to | Values |
|---|---|---|---|
| **Provenance class** (§2) | What kind of statement is this datum? | Every datum shown to a user | `observed`, `hypothetical`, `simulated`, `recorded`, `claim`, `sourced` (+ modifier `ai_assisted`) |
| **Chain corroboration** (§3) | How many configured RPC providers produced the same chain observation? | Only statements the chain worker made from RPC reads | `two_provider`, `single_source`, `disagree`, `none` |
| **Verification result** (§4) | What did a specific check conclude about a specific subject? | Rows in `verifications` | Defined per subject kind |

A datum has exactly one provenance class. Chain corroboration is an attribute of a chain observation, never of a database record. A verification result always names its subject kind.

## 2. Provenance classes

| Class (API value) | Badge | Meaning | Examples | May never be |
|---|---|---|---|---|
| `observed` | `OBSERVED @slot` | Raw state read from Solana by Conviction and stored with slot and provider label | Snapshot, market cache value (labeled `cache`), live pre-trade read | Edited, or produced from user input or a simulation |
| `hypothetical` | `HYPOTHETICAL` | A value a participant chose as an assumption | `hypothetical_price`, `liquidity_scale` | Rendered in a field named or styled as a market price |
| `simulated` | `SIMULATED` | Output calculated by the pinned engine from `observed` and `hypothetical` inputs | Simulation output | Presented as a prediction of an on-chain result |
| `recorded` | `RECORDED` | A record in Conviction's database that is not an observation or a claim | Event log, lineage, hashes, intent and verification rows | Described as "on-chain" |
| `claim` | `CLAIM` | A statement authored by a participant | Thesis text, confidence, user-claim evidence, challenges | Presented with source or chain styling |
| `sourced` | `SOURCED` | Author-submitted quoted content from an external source, with URL | External-source evidence | Described as verified, or as proof that the URL serves that content |

Modifier **`ai_assisted`** (badge `AI-ASSISTED`) may be attached to `claim` or `sourced` content that began as an AI draft (section 8). It is never attached to `observed`, and no AI output is ever `observed`, `recorded` or chain-corroborated.

`on_chain_verified` is **not** a provenance class and is removed from the API envelope.

## 3. Chain corroboration

"Corroboration" replaces every earlier use of "independent", "verified by two providers" and "agreement" for RPC data.

| Value | Condition | UI wording |
|---|---|---|
| `two_provider` | Both configured providers (`primary`, `secondary`) answered and returned the same content for the compared fields (compared fields are defined per use, §3.2) | `CHAIN · 2 PROVIDERS` |
| `single_source` | Exactly one provider answered, or the other had not yet seen the data | `CHAIN · 1 PROVIDER` |
| `disagree` | Both answered and the compared fields differ | `PROVIDERS DISAGREE` |
| `none` | No provider answered | `NO CHAIN DATA` |

### 3.1 What `two_provider` does and does not establish
- It establishes that two configured providers returned identical compared content at the stated commitment.
- It does **not** establish independent consensus proof. The providers (currently planned: Helius and OrbitFlare, **A8/A39**, operator-declared) may share an upstream, and each reports its own view of `finalized`. A compromised or mistaken upstream shared by both would be invisible.
- The UI and documents say "two configured providers". They never say "independent providers", "consensus", "proven" or "trustless".
- Independence is a declaration in `docs/rpc-providers.md`, reviewed at G3 and G6. It is a residual risk (SEC RR-8), not a property of the design.

### 3.2 What is compared, by use
| Use | Compared fields | Not compared (and why) |
|---|---|---|
| Finalized transaction (verifier) | Message hash, `meta.err`, slot, fee, `pre/postTokenBalances` of the intent's accounts, `loadedAddresses` | Block time (optional field) |
| Snapshot capture | **Immutable identity fields only:** owner, data length, discriminator, `authority`, `market_id`, `collateral_mint`, `yes_mint`, `no_mint`, `vault`, `start_ts`, `end_ts` | **Volatile fields** (`reserve_*`, `l_zero`, `last_accrual_ts`, LP totals, `resolved`, `winning_side`). Two providers are usually at different slots, so differing volatile values are legitimate and would produce false disagreement. Each provider's slot is recorded; the volatile bytes come from `primary` only |
| Current market identity check | Same identity fields as the snapshot row, read now | Volatile fields |

The immutability of the identity fields is a reading of the program source (`initialize_market.rs`) and is **not yet verified across every instruction** (**A41**, G3 source check). Until A41 is resolved, `end_ts` and `start_ts` are listed as "believed immutable".

## 4. Verification subjects and results

`verifications.subject_kind` determines the allowed `result`. `verified` is allowed for exactly one subject kind.

| `subject_kind` | Question | `result` values | Fact basis | Notes |
|---|---|---|---|---|
| `transaction_observation` | Does this signature exist on chain, and with what content? **No intent is involved.** | `observed`, `observed_single_source`, `not_found`, `unverifiable`, `unavailable` | `chain` | Used for any signature, including ones Conviction did not build. Says nothing about whether the transaction matches anything Conviction approved. Never labeled "verified" |
| `intent_transaction` | Does this landed transaction match the Conviction-approved intent and message? | `pending`, `verified`, `single_source`, `mismatch`, `failed`, `unverifiable`, `unavailable` | `chain` | `verified` requires all checks in ARCH §10.2 at `finalized` with `corroboration = two_provider` |
| `market_identity` | Do a snapshot's or market's immutable identity fields equal a current chain read? | `identity_match`, `identity_mismatch`, `identity_unverifiable`, `unavailable` | `chain` | Says nothing about volatile fields or about resolution correctness. `identity_mismatch` means the provider answer(s) agree and differ from the stored record. `identity_unverifiable` means the providers disagree with each other, so no comparison with the stored record is made. The two are never conflated |
| `snapshot_integrity` | Do the stored bytes and slot still hash to the stored hash? | `consistent`, `inconsistent` | `conviction_recorded` | See §5 |
| `scenario_lineage` | Do parent links, input hashes and output hashes recompute? | `consistent`, `inconsistent`, `engine_unavailable` | `conviction_recorded` | |
| `simulation_recompute` | Does re-running the pinned engine reproduce the stored output hash? | `consistent`, `inconsistent`, `engine_unavailable` | `conviction_recorded` | |

Every `verifications` row also stores `corroboration` (§3) for `chain` rows and `NULL` for `conviction_recorded` rows.

### 4.1 Allowed combinations (enforced by a database CHECK, DM §7)
| `result` | Requires |
|---|---|
| `verified` | `subject_kind = intent_transaction` and `corroboration = two_provider` |
| `observed` | `subject_kind = transaction_observation` and `corroboration = two_provider` |
| `single_source`, `observed_single_source` | `corroboration = single_source` |
| `pending` | `subject_kind = intent_transaction` and `corroboration = none`: nothing has yet been observed at `finalized` on any provider, so no corroboration exists. It carries no claim |
| `unverifiable` | `subject_kind IN (transaction_observation, intent_transaction)` and `corroboration = disagree` |
| `unavailable` | Any subject kind that allows it, and `corroboration = none` |
| `identity_match`, `identity_mismatch` | `subject_kind = market_identity` and `corroboration IN (two_provider, single_source)` |
| `identity_unverifiable` | `subject_kind = market_identity` and `corroboration = disagree` |
| `mismatch`, `failed`, `not_found` | Any `corroboration` except `none` |
| `consistent`, `inconsistent`, `engine_unavailable` | `fact_basis = conviction_recorded` |

A result never upgrades itself. A later check with more providers appends a new row.

### 4.2 Meaning of `verified` (exact)
`verified` means: the transaction that landed at `finalized` on two configured providers has the message bytes the server approved for this intent, was signed by the intent's wallet, invoked the expected program with the expected accounts and arguments, and produced token-balance changes consistent with the intent. It does **not** mean the trade was a good one, that the market will resolve correctly, that the two providers have no shared upstream, or that Conviction controlled which transactions the wallet signed.

Badge text: `MATCHES INTENT · 2 PROVIDERS`. Only `intent_transaction` rows with result `verified` may carry it.

## 5. Snapshot integrity, identity and authenticity

Three different claims. The product never uses a stronger word for a weaker claim.

| Claim | Meaning | Established by | Status for volatile fields | Label |
|---|---|---|---|---|
| **Integrity** | The stored bytes and slot are unchanged since the hash was computed | Hash recomputation | Established (against Conviction's own record) | `RECORDED` + `integrity: consistent` |
| **Identity consistency** | The immutable identity fields in the snapshot match what the chain shows now for that PDA | A current read compared with the snapshot | Not applicable | `CHAIN · n PROVIDER(S)` + `identity_match` |
| **Authenticity** | The bytes were really the account's contents at slot S on Devnet | Would need an archival read or a proof; neither is in V1 | **Not established.** The volatile bytes come from one provider read at capture | `OBSERVED @slot (volatile fields not independently re-verifiable)` |

The word "authentic" is not used in the UI for snapshots. The snapshot hash is evidence of **consistency of Conviction's record**, not of what the chain contained.

## 6. Transaction wording

| Word | Allowed meaning |
|---|---|
| `queued` | The signed transaction passed validation and is **persisted** (transaction row and outbox row committed together) and is **waiting for relay**. Nothing has necessarily been sent yet |
| `submitted` | The relay worker **has sent** the stored bytes and an RPC accepted the send. It does not mean the transaction landed |
| `rejected` | The relay was attempted and an RPC **definitively refused** the transaction (for example preflight failure or blockhash not found), so it cannot land. The decoded reason is recorded (`transactions.err_decoded`, outbox `dead_reason`). Distinct from `failed` (landed with an error) and from `expired` (never sent because the approval or blockhash ended, or sent and never landed) |
| `confirmed`, `finalized` | A provider reported that commitment for the signature. Values in `transactions.status`; they are observations, not verification |
| `verified` | §4.2 only |
| `observed` | §4, transaction_observation |
| `failed` | Landed with an execution error |
| `expired` | The signed transaction never landed because the approval window or blockhash validity ended: either it was **never sent** (worker refused to send after `approval_expires_at`, or the blockhash height passed first), or it was sent and block height passed `last_valid_block_height` without it landing (ARCH §9.6) |

Conviction's verification claims apply **only to transactions linked to a Conviction intent**. Conviction does not control, prevent or review transactions a wallet signs outside the Conviction flow, and says so on the Verification page.

## 7. Labels and copy rules

Allowed: "two configured providers", "observed on one provider only", "recorded by Conviction", "claim by <wallet>", "quoted by the author; Conviction did not verify this", "resolved by the market authority (not verified)", "estimate".

Not allowed in **product text**: UI copy, API response text and descriptions, error messages, and notices. Design documents may use these words only to define, negate or quote them (this section, "does not prove", change logs quoting old text, tests asserting absence) and may use "consensus" for other concepts (chain validators, room votes). The copy lint (PLAN S0) scans `apps/web`, API schemas and error messages, not the design documents. Banned in product text:
- "on-chain verified", `ON-CHAIN VERIFIED`, `chain_verified`
- "independent" or "independently" applied to RPC providers or to chain corroboration
- "proof" or "proves" applied to a hash, a hash chain or a snapshot
- "verified outcome", "correct outcome", "trusted market", "safe market"
- "guaranteed", "trustless", "consensus" (for providers)
- "authentic" for snapshots

A static copy check (G3 deliverable) fails the build when a banned phrase appears in `apps/web`, API schemas or error messages.

## 8. AI provenance

- AI output exists only in `ai_drafts` until a participant publishes it through the normal endpoint (ARCH §11). The published row carries `ai_assisted = true`, `ai_draft_id`, and both `draft_content_hash` and `published_content_hash`, so a reader can see whether the human changed it.
- AI-assisted content keeps its original class: a thesis or challenge is still `claim`; evidence is `sourced` only if it carries an author-confirmed source (§9); otherwise `claim`.
- AI never creates `observed`, `recorded` or chain-corroborated content, never creates snapshots, simulations, intents or verifications, and never sets a confidence value on a human's behalf without the human submitting it.
- The draft keeps model label, prompt/input reference hashes (ids of room items used) and any fetched-source list with content hashes **computed by the fetcher** (a different, stronger origin than author-supplied text; §9).
- Drafts are retained after publication or discard for audit (retention per DM §8).

## 9. Evidence hashing and external-source limits

- For manually submitted `sourced` evidence the author submits the **quoted content** (up to 20,000 characters, UTF-8). The **server computes** `source_content_sha256` over the NFC-normalized UTF-8 bytes of exactly that text. Revision 2 let the author supply the hash; that value could not be checked and is withdrawn.
- The hash therefore shows only what text the author submitted at what time. It does **not** show that the URL served that text, that the page still exists or is unchanged, that the author retrieved it when stated, or that the content is true.
- `author_stated_retrieved_at` is the author's claim and is labeled so. `recorded_at` is Conviction's clock.
- The server does not fetch URLs in V1. If a future fetcher exists (P1 AI, SEC §9), the hash it computes over fetched bytes is stored with `content_hash_origin = fetcher_observed` and the fetch metadata; that origin is shown differently from `author_submitted`.
- Links are shown as text plus a warned outbound link. A link is never rendered as an embedded preview.

## 10. Wallet review limits

The review screen and the Verification page are served by the same origin. If the delivery path is compromised, both can show false information. What remains reliable then: the wallet's own confirmation screen, a hardware wallet's display where available, and an offline decode of the message. The product states this at the review step and in disclosures (SEC §16). An off-origin decoder (a script in the repository that decodes `message_b64` locally) is a deferred feature (**D-3**), not a V1 control.

## 11. Identifier summary (for implementers)

| Concept | DB column / API field | Allowed values |
|---|---|---|
| Provenance | `provenance.class` | `observed`, `hypothetical`, `simulated`, `recorded`, `claim`, `sourced` |
| AI modifier | `ai_assisted` (boolean) | |
| Corroboration | `corroboration` | `two_provider`, `single_source`, `disagree`, `none` |
| Fact basis | `verifications.fact_basis` | `chain`, `conviction_recorded` |
| Verification subject | `verifications.subject_kind` | §4 |
| Verification result | `verifications.result` | §4 |
