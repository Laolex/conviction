import { canonicalJson } from "./canonical";
import { decodeMarket, type MarketFields } from "./decode";
import { isOutsideModeledRange, postTrade, curveOut, priceOf, SWAP_DIRECTIONS, type Pool, type SwapDirection } from "./curve";
import { PRICE_MAX, PRICE_MIN, reservesFromPrice, stateAt } from "./math";
import { simInputHash, simOutputHash } from "./hash";
import { PMAMM_SIM_VERSION, SWAP_FEE_BPS } from "./constants";

export type Assumption =
  | { type: "hypothetical_price"; price: string; note?: string }
  | { type: "liquidity_scale"; factor: string }
  | { type: "trade"; direction: SwapDirection; amount_in_raw: string };

export interface SimulationConfig { as_of_unix: number; slippage_bps: number }

export interface SimulationInput {
  v: 1;
  snapshot_hash: string; // identifies the observed state (the raw account is supplied separately and must hash to this)
  assumptions: Assumption[];
  config: SimulationConfig;
  engine_version: string;
}

export class SimulationInputError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** V1 decision (plan S0 spike 12): one trade per scenario, because only usdcToYes post-state is oracle-validated (A17). */
export const MAX_TRADES = 1;

/**
 * Part of input_hash. It names the Node major on purpose: the API recomputes a stored scenario only when its recorded
 * engine_version equals the running one (routes/lab.ts), so a different Node major is reported as "not re-run" rather than
 * as a mismatch. output_hash does not contain it, and the golden test shows outputs are equal across Node 22 and 24.
 */
export function engineVersion(nodeMajor = process.versions.node.split(".")[0] ?? "unknown"): string {
  return `${PMAMM_SIM_VERSION}+sdk0.2.0+helpers9aec1550+node${nodeMajor}`;
}

const DEC = /^(?:0|[1-9]\d{0,3})(?:\.\d{1,9})?$/;
function parseDecimal(s: string, field: string): number {
  if (typeof s !== "string" || !DEC.test(s)) throw new SimulationInputError("validation_error", `${field} must be a decimal string with at most 9 decimals`);
  return Number(s);
}
function parseRaw(s: string, field: string): number {
  if (typeof s !== "string" || !/^[1-9]\d{0,14}$/.test(s)) throw new SimulationInputError("validation_error", `${field} must be a positive integer string`);
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n > 1e12) throw new SimulationInputError("validation_error", `${field} out of range (max 1e12 raw units)`);
  return n;
}

const f6 = (n: number) => n.toFixed(6);
const f9 = (n: number) => n.toFixed(9);

export const DISCLOSURES = [
  "float64_estimate",
  "no_solvency_check",
  "no_other_traders",
  "time_decay_modeled_to_as_of_only",
  "no_network_or_rent_fees",
  "hypothetical_states_may_not_be_reachable",
  "authority_resolution",
] as const;

/** Added to `disclosures` only when a trade is too large for the float64 curve solve (output and post-state are then unreliable). */
export const DISCLOSURE_TRADE_OUTSIDE_RANGE = "trade_exceeds_modeled_range" as const;
export interface SimulationOutput {
  observed_ref: { snapshot_hash: string };
  as_of_unix: number;
  state_at_as_of: { class: "observed_rescaled"; price: string; x: string; y: string; l_eff: string; seconds_left: number };
  hypothetical_state: null | { class: "hypothetical"; price: string; x: string; y: string; l_eff: string; derived_from: string[] };
  trades: Array<{
    direction: SwapDirection;
    amount_in_raw: string;
    out: string;
    fee: string;
    avg_price: string;
    min_output: string;
    price_before: string;
    price_after: string;
    post_state_status: string;
    state_used: "observed_rescaled" | "hypothetical";
  }>;
  disclosures: readonly string[];
}

export interface SimulationResult { input_hash: string; output: SimulationOutput; output_hash: string }

/** Pure and deterministic: no clock, no network, no randomness. `raw` must be the snapshot's 443 account bytes. */
export function simulate(raw: Uint8Array, input: SimulationInput): SimulationResult {
  if (input.v !== 1) throw new SimulationInputError("validation_error", "unsupported input version");
  const m: MarketFields = decodeMarket(raw);
  const { as_of_unix: asOf, slippage_bps: slip } = input.config;
  if (!Number.isInteger(asOf)) throw new SimulationInputError("validation_error", "as_of_unix must be an integer");
  if (asOf < m.lastAccrualTs) throw new SimulationInputError("validation_error", "as_of_unix is before the snapshot's last accrual; cannot project backwards");
  if (asOf >= m.endTs) throw new SimulationInputError("validation_error", "as_of_unix must be before the market end");
  if (!Number.isInteger(slip) || slip < 10 || slip > 500) throw new SimulationInputError("validation_error", "slippage_bps must be an integer in 10..500");
  if (m.resolved) throw new SimulationInputError("market_not_eligible", "market is resolved");

  const prices = input.assumptions.filter((a) => a.type === "hypothetical_price");
  const scales = input.assumptions.filter((a) => a.type === "liquidity_scale");
  const trades = input.assumptions.filter((a): a is Extract<Assumption, { type: "trade" }> => a.type === "trade");
  if (prices.length > 1 || scales.length > 1) throw new SimulationInputError("validation_error", "at most one hypothetical_price and one liquidity_scale");
  if (trades.length > MAX_TRADES) throw new SimulationInputError("unsupported", `at most ${MAX_TRADES} trade per scenario in V1 (A17)`);
  if (prices.length + scales.length + trades.length !== input.assumptions.length) throw new SimulationInputError("validation_error", "unknown assumption type");

  const observed = stateAt(m, asOf);
  if (!(observed.lEff > 0)) throw new SimulationInputError("market_not_eligible", "market has no liquidity (zero effective depth)");
  let pool: Pool = { x: observed.x, y: observed.y, lEff: observed.lEff };
  let hypo: SimulationOutput["hypothetical_state"] = null;
  const derivedFrom: string[] = [];

  const p0 = prices[0] as Extract<Assumption, { type: "hypothetical_price" }> | undefined;
  if (p0) {
    const price = parseDecimal(p0.price, "price");
    if (price < PRICE_MIN || price > PRICE_MAX) throw new SimulationInputError("validation_error", `price must be in [${PRICE_MIN}, ${PRICE_MAX}]`);
    pool = reservesFromPrice(price, pool.lEff);
    derivedFrom.push("hypothetical_price");
  }
  const s0 = scales[0] as Extract<Assumption, { type: "liquidity_scale" }> | undefined;
  if (s0) {
    const k = parseDecimal(s0.factor, "factor");
    if (k < 0.01 || k > 100) throw new SimulationInputError("validation_error", "factor must be in [0.01, 100]");
    pool = { x: pool.x * k, y: pool.y * k, lEff: pool.lEff * k };
    derivedFrom.push("liquidity_scale");
  }
  if (derivedFrom.length) hypo = { class: "hypothetical", price: f9(priceOf(pool)), x: f6(pool.x), y: f6(pool.y), l_eff: f6(pool.lEff), derived_from: derivedFrom };

  const tradeOut: SimulationOutput["trades"] = [];
  let outsideRange = false;
  let cur = pool;
  for (const t of trades) {
    if (!SWAP_DIRECTIONS.includes(t.direction)) throw new SimulationInputError("validation_error", "unknown direction");
    const amountIn = parseRaw(t.amount_in_raw, "amount_in_raw");
    const usdcIn = t.direction === "usdcToYes" || t.direction === "usdcToNo";
    const usdcOut = t.direction === "yesToUsdc" || t.direction === "noToUsdc";
    const feeIn = usdcIn ? Math.floor((amountIn * SWAP_FEE_BPS) / 10_000) : 0;
    const dNet = amountIn - feeIn;
    if (dNet <= 0) throw new SimulationInputError("validation_error", "amount too small after fee");
    const gross = Math.max(Math.floor(curveOut(cur, t.direction, dNet)), 0);
    const feeOut = usdcOut ? Math.floor((gross * SWAP_FEE_BPS) / 10_000) : 0;
    const out = gross - feeOut;
    const { pool: after, status } = postTrade(cur, t.direction, dNet);
    if (isOutsideModeledRange(after)) outsideRange = true;
    tradeOut.push({
      direction: t.direction,
      amount_in_raw: String(amountIn),
      out: String(out),
      fee: String(feeIn + feeOut),
      avg_price: f9(out / amountIn),
      min_output: String(Math.floor((out * (10_000 - slip)) / 10_000)),
      price_before: f9(priceOf(cur)),
      price_after: f9(priceOf(after)),
      post_state_status: status,
      state_used: hypo ? "hypothetical" : "observed_rescaled",
    });
    cur = after; // never reached with MAX_TRADES = 1; kept so the engine is correct if the limit is raised after A17 evidence
  }

  const output: SimulationOutput = {
    observed_ref: { snapshot_hash: input.snapshot_hash },
    as_of_unix: asOf,
    state_at_as_of: { class: "observed_rescaled", price: f9(observed.price), x: f6(observed.x), y: f6(observed.y), l_eff: f6(observed.lEff), seconds_left: observed.secondsLeft },
    hypothetical_state: hypo,
    trades: tradeOut,
    disclosures: outsideRange ? [...DISCLOSURES, DISCLOSURE_TRADE_OUTSIDE_RANGE] : DISCLOSURES,
  };
  canonicalJson(output); // asserts the output contains no floats before hashing
  return { input_hash: simInputHash(input), output, output_hash: simOutputHash(output) };
}
