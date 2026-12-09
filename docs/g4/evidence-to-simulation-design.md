# Design note: evidence → assumption → scenario

Status: analysis step 1 (grounded scenario cards) is implemented on branch `g5-grounding` (migration 003, `routes/grounding.ts`, `app/grounding.tsx`, tests in `apps/api/test/grounding.test.ts`); not merged. Step 2 (sensitivity sweep, `POST /v1/rooms/:id/scenarios/sensitivity`, grounded hypothetical price only, simulated preview) is implemented on the same branch. Step 3 (stated-likelihood updates, `stated-lr-v1`, exact integer arithmetic, migration 004) and step 4 (outcome scorecard, per-thesis Brier score from confidence stated before Conviction first observed the resolution, migration 005) are implemented on the same branch. None of this is merged. Execution stays disabled and is out of scope here.

## Problem

Today a room holds theses, assumptions, evidence and challenges in one part of the data model and scenarios in another. A scenario's inputs are three engine assumption types (`hypothetical_price`, `liquidity_scale`, `trade`, see `packages/pmamm/src/sim.ts`). A participant can type "72%" into the Scenario Lab, but nothing records *why* 72%, which thesis assumption it stands for, or which evidence was cited for it. A reader cannot tell a grounded scenario from an arbitrary one.

## Principle

The link from evidence to a number is **a participant's claim**. Conviction records the link, shows who made it and lets others challenge it. Conviction never infers a number from evidence and never presents a linked scenario as more correct. Every new value keeps one of the existing provenance classes.

## Proposed model (additive; no change to existing tables or hashes)

| New record | Fields | Provenance |
|---|---|---|
| `scenario_grounding` (one per scenario revision, immutable) | `revision_id`, `thesis_id` + `thesis_rev_no` it tests (optional), and a list of `{ engine_assumption_index, thesis_assumption_id?, evidence_ids[], rationale }` | CLAIM (author's), RECORDED (stored) |
| `grounding` in the scenario input hash | The grounding is **not** part of `input_hash`, so identical engine inputs still give identical hashes; it is hashed separately as `grounding_hash` and shown next to it | RECORDED |

Rules:
- A grounding can only cite evidence and assumptions in the same room, as they stood at the time (by id and revision).
- If cited evidence is later disputed or retracted, the scenario shows "grounded on disputed/retracted evidence" with the existing badges. The scenario itself is not changed (revisions stay immutable).
- Challenges gain one target kind: `scenario_grounding`, using the existing challenge thread flow.

## Analyses this enables (in order of risk)

1. **Grounded scenario cards (low risk).** The Lab shows each engine input with its cited thesis assumption and evidence; the Compare view adds a "grounded on" row.
2. **Sensitivity sweep (low risk, reuses the curve endpoint).** For a grounded `hypothetical_price`, run the same trade across a band the author states (for example 0.60–0.80). This answers "how much does the conclusion depend on this assumption". Output is SIMULATED PREVIEW, not stored, like `POST /scenarios/curve`.
3. **Stated-likelihood updates (medium risk, label-heavy).** A participant may state, per piece of evidence, how much more likely it is under YES than under NO (a likelihood ratio). Conviction then computes the implied posterior from the thesis's prior confidence. All inputs and the result are CLAIM. The UI shows the arithmetic and never calls it a probability estimate of the market.
4. **Outcome scorecard (after resolution).** When the market's creator resolves it, record the resolution as OBSERVED (with the existing "resolved by its creator, not verified" note) and compute a Brier score per thesis from stated confidence. No ranking of people in V1; per-thesis only.

Not proposed: multi-agent market simulation, event-driven price paths, portfolio stress tests. Each would need a validated model beyond the pinned engine, and A17 already limits the engine to one validated trade per scenario.

## Engine and verification impact

- Engine: none for steps 1, 2 and 4. Step 3 is plain arithmetic in the API, versioned like the engine (`stated-lr-v1`) so results are reproducible.
- Verification tab: add "grounding hash recompute" next to lineage; it checks Conviction's record, not the evidence's truth.
- Copy lint: add banned phrases such as "evidence proves", "model predicts" and "expected outcome".

## Open questions for the team

1. Should a grounding be required to save a scenario, or stay optional? Proposal: optional, with ungrounded scenarios labelled "ungrounded".
2. Do we want step 3 at all? It adds the most interpretation risk.
3. Who reviews new copy against the labelling rules (the Security reviewer or the Product owner role, A40)?
