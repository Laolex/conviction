// G5 step 3: stated-likelihood updates, method "stated-lr-v1". Pure and exact: BigInt rational arithmetic, no floats, no clock.
//
// Inputs are a participant's claims: the prior is the thesis author's stated confidence, and each likelihood ratio (LR) is what a
// participant says about one piece of evidence: P(evidence | YES) / P(evidence | NO). The result is
//     posterior odds = prior odds x LR_1 x ... x LR_n
// which is only valid if the pieces of evidence are conditionally independent given the outcome. Conviction cannot check that,
// so every result carries the disclosure. The output is not an estimate of the market's probability and is not calibrated.
import { createHash } from "node:crypto";
import { canonicalJson } from "@conviction/pmamm";
export const STATED_LR_METHOD = "stated-lr-v1" as const;
export const MAX_UPDATE_ITEMS = 10;
export const STATED_LR_DISCLOSURES = [
  "stated_inputs_are_claims",
  "prior_is_the_thesis_authors_stated_confidence",
  "likelihood_ratios_multiplied_assuming_independence",
  "not_a_market_probability",
  "not_calibrated",
] as const;
const MICRO = 1_000_000n;
const LR_SCALE = 10_000n;
/** 0.01 to 100 in steps of 0.0001, stored as an integer x 10^4. */
export const LR_MIN_SCALED = 100n;
export const LR_MAX_SCALED = 1_000_000n;
const LR_TEXT = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,4})?$/;
export class StatedLrError extends Error {}
/** "2", "2.0" and "2.0000" are the same ratio. Throws StatedLrError outside 0.01 to 100 or with more than 4 decimals. */
export function parseLr(text: string): bigint {
  if (typeof text !== "string" || !LR_TEXT.test(text)) throw new StatedLrError("likelihood ratio must be a decimal with at most 4 decimals");
  const [whole, frac = ""] = text.split(".");
  const scaled = BigInt(whole!) * LR_SCALE + BigInt(frac.padEnd(4, "0"));
  if (scaled < LR_MIN_SCALED || scaled > LR_MAX_SCALED) throw new StatedLrError("likelihood ratio must be between 0.01 and 100");
  return scaled;
}
export function formatLr(scaled: bigint): string {
  return `${scaled / LR_SCALE}.${String(scaled % LR_SCALE).padStart(4, "0")}`;
}
export function formatMicro(micro: number): string {
  const m = BigInt(micro);
  return `${m / MICRO}.${String(m % MICRO).padStart(6, "0")}`;
}
/**
 * P(YES) implied by a thesis's stated confidence, in millionths. A YES thesis states confidence that YES wins; a NO thesis states
 * confidence that NO wins, so its implied P(YES) is the complement. Confidence is 100..9900 bps, so the prior is never 0 or 1.
 */
export function priorYesMicro(side: "YES" | "NO", confidenceBps: number): number {
  if (!Number.isInteger(confidenceBps) || confidenceBps < 100 || confidenceBps > 9900) throw new StatedLrError("confidence_bps out of range");
  return (side === "YES" ? confidenceBps : 10_000 - confidenceBps) * 100;
}
export interface UpdateStep { lr: string; posterior_yes_micro: number }
export interface UpdateResult { prior_yes_micro: number; posterior_yes_micro: number; steps: UpdateStep[] }
/** Round-half-up of 10^6 * n / (n + d), exactly. */
function microOf(n: bigint, d: bigint): number {
  const t = n + d;
  return Number((2n * MICRO * n + t) / (2n * t));
}
/**
 * Multiplies the prior odds by each ratio in turn. The final posterior is computed from the exact product, so it does not depend
 * on the order of the items; `steps` shows the running posterior in the order given (the arithmetic the UI displays).
 */
export function computeUpdate(priorMicro: number, lrsScaled: bigint[]): UpdateResult {
  if (!Number.isInteger(priorMicro) || priorMicro <= 0 || priorMicro >= 1_000_000) throw new StatedLrError("prior must be strictly between 0 and 1");
  if (lrsScaled.length < 1 || lrsScaled.length > MAX_UPDATE_ITEMS) throw new StatedLrError(`between 1 and ${MAX_UPDATE_ITEMS} items are required`);
  let n = BigInt(priorMicro), d = MICRO - BigInt(priorMicro); // odds = n / d
  const steps: UpdateStep[] = [];
  for (const lr of lrsScaled) {
    if (lr < LR_MIN_SCALED || lr > LR_MAX_SCALED) throw new StatedLrError("likelihood ratio out of range");
    n *= lr; d *= LR_SCALE;
    steps.push({ lr: formatLr(lr), posterior_yes_micro: microOf(n, d) });
  }
  return { prior_yes_micro: priorMicro, posterior_yes_micro: steps[steps.length - 1]!.posterior_yes_micro, steps };
}
export interface UpdateHashParts {
  thesisId: string; thesisRevNo: number; priorYesMicro: number; posteriorYesMicro: number;
  items: Array<{ evidenceId: string; lrScaled: bigint; rationale: string }>;
}
/** Items are ordered by evidence id so the hash does not depend on submission order. Rationale text is hashed as stored. */
export function updateHash(p: UpdateHashParts): string {
  const items = [...p.items].sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0))
    .map((i) => ({ evidence_id: i.evidenceId, lr: formatLr(i.lrScaled), rationale: i.rationale }));
  const body = canonicalJson({ v: 1, method: STATED_LR_METHOD, thesis_id: p.thesisId, thesis_rev_no: p.thesisRevNo, prior_yes_micro: p.priorYesMicro, items, posterior_yes_micro: p.posteriorYesMicro });
  return createHash("sha256").update("conviction.stated-lr.v1\n" + body).digest("hex");
}
