import { describe, expect, it } from "vitest";
import { simulate, engineVersion, DISCLOSURE_TRADE_OUTSIDE_RANGE, isOutsideModeledRange, reservesFromPrice, postTrade, snapshotHash, decodeMarket, stateAt, GENESIS_HASH, SimulationInputError, type SimulationInput } from "../src";
import { quoteSwap } from "../vendor/pm-amm-helpers";
import { fixture, rawOf, anchorMarket } from "./helpers";

const acct = fixture.accounts[0]!;
const raw = rawOf(acct);
const m = decodeMarket(raw);
const snapHash = snapshotHash({ genesisHash: GENESIS_HASH, marketPda: acct.pda, slot: fixture.slot, accountData: raw });
const asOf = m.lastAccrualTs + 86_400;
const base = (over: Partial<SimulationInput> = {}): SimulationInput => ({
  v: 1, snapshot_hash: snapHash, engine_version: engineVersion(),
  assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "10000000" }],
  config: { as_of_unix: asOf, slippage_bps: 100 }, ...over,
});

describe("determinism (PRD 4.3: identical inputs, identical outputs)", () => {
  it("same input gives byte-identical output and hashes, 50 runs", () => {
    const first = simulate(raw, base());
    for (let i = 0; i < 50; i++) {
      const r = simulate(raw, base());
      expect(r.output_hash).toBe(first.output_hash);
      expect(r.input_hash).toBe(first.input_hash);
      expect(JSON.stringify(r.output)).toBe(JSON.stringify(first.output));
    }
  });
  it("key order in the input does not change input_hash (canonical JSON)", () => {
    const a = base();
    const b = { config: { slippage_bps: 100, as_of_unix: asOf }, assumptions: a.assumptions, engine_version: a.engine_version, snapshot_hash: a.snapshot_hash, v: 1 } as SimulationInput;
    expect(simulate(raw, b).input_hash).toBe(simulate(raw, a).input_hash);
  });
  it("any change in an input changes input_hash", () => {
    const h = simulate(raw, base()).input_hash;
    expect(simulate(raw, base({ config: { as_of_unix: asOf + 1, slippage_bps: 100 } })).input_hash).not.toBe(h);
    expect(simulate(raw, base({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "10000001" }] })).input_hash).not.toBe(h);
  });
});

describe("observed vs hypothetical vs simulated (PRD 4.3 / ARCH 8.1)", () => {
  it("plain trade uses the observed state and equals the vendored helper's quote", () => {
    const r = simulate(raw, base());
    expect(r.output.hypothetical_state).toBeNull();
    expect(r.output.state_at_as_of.class).toBe("observed_rescaled");
    expect(r.output.trades[0]!.state_used).toBe("observed_rescaled");
    const ref = quoteSwap(anchorMarket(acct), "usdcToYes", 10_000_000, asOf);
    expect(r.output.trades[0]!.out).toBe(String(ref.out));
    expect(r.output.trades[0]!.fee).toBe(String(ref.fee));
    expect(r.output.trades[0]!.post_state_status).toBe("oracle_validated");
  });
  it("a hypothetical price goes under hypothetical_state, never into the observed block", () => {
    const r = simulate(raw, base({ assumptions: [{ type: "hypothetical_price", price: "0.72" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "10000000" }] }));
    expect(r.output.hypothetical_state?.class).toBe("hypothetical");
    expect(Number(r.output.hypothetical_state!.price)).toBeCloseTo(0.72, 8);
    expect(r.output.state_at_as_of.price).toBe(simulate(raw, base()).output.state_at_as_of.price); // observed block unchanged
    expect(Number(r.output.state_at_as_of.price)).toBeCloseTo(stateAt(m, asOf).price, 9);
    expect(r.output.trades[0]!.state_used).toBe("hypothetical");
    expect(Number(r.output.trades[0]!.price_before)).toBeCloseTo(0.72, 8);
  });
  it("liquidity_scale keeps price and scales depth (A16 property)", () => {
    for (const k of ["0.01", "0.5", "2", "100"]) {
      const r = simulate(raw, base({ assumptions: [{ type: "liquidity_scale", factor: k }] }));
      expect(Math.abs(Number(r.output.hypothetical_state!.price) - Number(r.output.state_at_as_of.price))).toBeLessThan(1e-9);
      expect(Number(r.output.hypothetical_state!.l_eff) / Number(r.output.state_at_as_of.l_eff)).toBeCloseTo(Number(k), 6);
    }
  });
  it("output contains every disclosure", () => {
    expect(simulate(raw, base()).output.disclosures).toEqual(expect.arrayContaining(["float64_estimate", "no_solvency_check", "authority_resolution", "hypothetical_states_may_not_be_reachable"]));
  });
});

describe("forks are independent (PRD 4.3)", () => {
  it("two forks from one snapshot: running B does not change A's result, and the raw bytes are untouched", () => {
    const before = Buffer.from(raw).toString("base64");
    const forkA = base({ assumptions: [{ type: "hypothetical_price", price: "0.72" }] });
    const forkB = base({ assumptions: [{ type: "liquidity_scale", factor: "0.5" }] });
    const a1 = simulate(raw, forkA).output_hash;
    simulate(raw, forkB);
    simulate(raw, forkB);
    expect(simulate(raw, forkA).output_hash).toBe(a1);
    expect(Buffer.from(raw).toString("base64")).toBe(before);
    expect(simulate(raw, forkA).output_hash).not.toBe(simulate(raw, forkB).output_hash);
  });
});

describe("input validation", () => {
  const bad = (over: Partial<SimulationInput>) => () => simulate(raw, base(over));
  it("rejects more than one trade in V1 (A17: only usdcToYes post-state is oracle-validated)", () => {
    expect(bad({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "1000000" }, { type: "trade", direction: "usdcToNo", amount_in_raw: "1000000" }] })).toThrow(SimulationInputError);
  });
  it("rejects float-like or malformed decimals and amounts", () => {
    expect(bad({ assumptions: [{ type: "hypothetical_price", price: "7e-1" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "hypothetical_price", price: "1.5" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "hypothetical_price", price: "0.00001" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "1.5" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "-5" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "9999999999999" }] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "liquidity_scale", factor: "0" }] })).toThrow(SimulationInputError);
  });
  it("rejects unknown assumption types and directions", () => {
    expect(bad({ assumptions: [{ type: "price", price: "0.5" } as never] })).toThrow(SimulationInputError);
    expect(bad({ assumptions: [{ type: "trade", direction: "yesToMoon" as never, amount_in_raw: "100" }] })).toThrow(SimulationInputError);
  });
  it("rejects as_of before the snapshot's accrual, at or after market end, and bad slippage", () => {
    expect(bad({ config: { as_of_unix: m.lastAccrualTs - 1, slippage_bps: 100 } })).toThrow(SimulationInputError);
    expect(bad({ config: { as_of_unix: m.endTs, slippage_bps: 100 } })).toThrow(SimulationInputError);
    expect(bad({ config: { as_of_unix: asOf, slippage_bps: 5 } })).toThrow(SimulationInputError);
    expect(bad({ config: { as_of_unix: asOf, slippage_bps: 501 } })).toThrow(SimulationInputError);
  });
  it("rejects a corrupted account", () => {
    const c = raw.slice(); c[0] = (c[0] ?? 0) ^ 1;
    expect(() => simulate(c, base())).toThrow();
  });
});
describe("trades beyond the modeled curve range are disclosed, not silent", () => {
  it("isOutsideModeledRange is false for ordinary trades and true when the solve is pinned to its bound", () => {
    const p = reservesFromPrice(0.5, 1000);
    expect(isOutsideModeledRange(postTrade(p, "usdcToYes", 10).pool)).toBe(false);
    expect(isOutsideModeledRange(postTrade(p, "usdcToYes", 1000 * 100).pool)).toBe(true);
  });
  it("a trade that is small relative to depth carries no extra disclosure", () => {
    const small = simulate(raw, base({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "1000" }] }));
    expect(small.output.disclosures).not.toContain(DISCLOSURE_TRADE_OUTSIDE_RANGE);
  });
  it("a trade far larger than the pool is flagged in the output (and therefore in output_hash)", () => {
    const huge = simulate(raw, base({ assumptions: [{ type: "hypothetical_price", price: "0.5" }, { type: "liquidity_scale", factor: "0.01" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "1000000000000" }] }));
    expect(huge.output.disclosures).toContain(DISCLOSURE_TRADE_OUTSIDE_RANGE);
    const plain = simulate(raw, base({ assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "1000" }] }));
    expect(huge.output_hash).not.toBe(plain.output_hash);
  });
});
