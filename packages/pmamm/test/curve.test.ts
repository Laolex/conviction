import { describe, expect, it } from "vitest";
import { SWAP_DIRECTIONS, curveOut, postTrade, priceOf, invariantResidual, decodeMarket, stateAt, reservesFromPrice, SWAP_FEE_BPS, type SwapDirection } from "../src";
import { quoteSwap } from "../vendor/pm-amm-helpers";
import { fixture, rawOf, anchorMarket, readJson, fx, ORACLE_TOL } from "./helpers";

const vectors = readJson(fx("oracle-test-vectors.json"));
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));

// Mirror of the program's fee rules, using the port, to compare against the vendored quoteSwap.
function myQuote(raw: Uint8Array, dir: SwapDirection, amountIn: number, now: number) {
  const s = stateAt(decodeMarket(raw), now);
  const usdcIn = dir === "usdcToYes" || dir === "usdcToNo";
  const usdcOut = dir === "yesToUsdc" || dir === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * SWAP_FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, dir, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * SWAP_FEE_BPS) / 10_000) : 0;
  return { out: gross - feeOut, fee: feeIn + feeOut };
}

describe("curve port equals the vendored helper on real Devnet accounts, all six directions", () => {
  const now = 1796480000;
  for (const acct of fixture.accounts) for (const dir of SWAP_DIRECTIONS) for (const amt of [1_000, 100_000, 1_000_000, 10_000_000, 100_000_000]) {
    it(`${acct.pda.slice(0, 6)}… ${dir} ${amt}`, () => {
      const ref = quoteSwap(anchorMarket(acct), dir, amt, now);
      const mine = myQuote(rawOf(acct), dir, amt, now);
      expect(mine.out).toBe(ref.out);
      expect(mine.fee).toBe(ref.fee);
    });
  }
  it("reproduces the G1 evidence values for market 3wW37b… (usdcToYes)", () => {
    // G1 recorded these at the market state of 2026-12-05; the pool has not been traded since, per the unchanged reserves
    // seen in the fixture. If this fails because someone traded the market, the cross-check above remains the real gate.
    const acct = fixture.accounts[0]!;
    const got = [1_000_000, 10_000_000, 100_000_000].map((a) => myQuote(rawOf(acct), "usdcToYes", a, 1796480000).out);
    expect(got).toEqual([1474901, 10297662, 19533168]);
  });
});

describe("oracle swap vectors (buy YES with net USDC, p = 0.5, L = 1000): spike 12 / A17 for usdcToYes", () => {
  const rows = vectors.swap["at_p_0.5"] as Array<any>;
  for (const r of rows) {
    it(`delta_in ${r.delta_in}`, () => {
      const pool = { x: r.x, y: r.y, lEff: r.l_eff };
      expect(rel(curveOut(pool, "usdcToYes", r.delta_in), r.output)).toBeLessThan(ORACLE_TOL);
      const { pool: after, status } = postTrade(pool, "usdcToYes", r.delta_in);
      expect(status).toBe("oracle_validated");
      expect(rel(after.x, r.x_new)).toBeLessThan(ORACLE_TOL);
      expect(rel(after.y, r.y_new)).toBeLessThan(ORACLE_TOL);
      expect(Math.abs(priceOf(after) - r.price_new)).toBeLessThan(ORACLE_TOL);
    });
  }
  it("floored output differs from the oracle's floored output by at most 1 raw unit (float64 vs fixed point)", () => {
    for (const r of rows) {
      const mine = Math.floor(curveOut({ x: r.x, y: r.y, lEff: r.l_eff }, "usdcToYes", r.delta_in));
      expect(Math.abs(mine - Math.floor(r.output)), `delta_in ${r.delta_in}`).toBeLessThanOrEqual(1);
    }
  });
  it("covers only usdc->yes (so multi-trade stays disabled in V1)", () => {
    expect(new Set(rows.map((r) => `${r.side_in}->${r.side_out}`))).toEqual(new Set(["usdc->yes"]));
  });
});

describe("post-trade states stay on the invariant curve for every direction (consistency, not oracle validation)", () => {
  // Pools must lie on the pm-AMM curve; build them from (price, depth).
  const pools = [reservesFromPrice(0.5, 1000), reservesFromPrice(0.1705, 476975), reservesFromPrice(0.9, 40000), reservesFromPrice(0.02, 96556)];
  for (const p of pools) for (const dir of SWAP_DIRECTIONS) for (const frac of [0.001, 0.01, 0.1]) {
    it(`${dir} ${(frac * 100).toFixed(1)}% of depth on ${p.lEff}`, () => {
      const d = frac * p.lEff;
      const { pool: a } = postTrade(p, dir, d);
      expect(Math.abs(invariantResidual(a))).toBeLessThan(1e-7 * p.lEff);
      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
    });
  }
  it("usdcToNo is the mirror image of usdcToYes (symmetry validation)", () => {
    const p = reservesFromPrice(0.3, 20000);
    const mirror = { x: p.y, y: p.x, lEff: p.lEff };
    for (const d of [10, 500, 5000]) {
      const a = postTrade(p, "usdcToNo", d).pool, b = postTrade(mirror, "usdcToYes", d).pool;
      expect(rel(a.x, b.y)).toBeLessThan(1e-9); expect(rel(a.y, b.x)).toBeLessThan(1e-9);
      expect(rel(curveOut(p, "usdcToNo", d), curveOut(mirror, "usdcToYes", d))).toBeLessThan(1e-9);
      expect(Math.abs(priceOf(a_(p, d)) - (1 - priceOf(postTrade(mirror, "usdcToYes", d).pool)))).toBeLessThan(1e-9);
    }
    function a_(pp: any, d: number) { return postTrade(pp, "usdcToNo", d).pool; }
  });
  it("buying YES raises the YES price; buying NO lowers it; more input never gives less output", () => {
    const p = reservesFromPrice(0.5, 20000);
    let prev = 0;
    for (const d of [10, 100, 1000, 5000, 20000]) {
      const o = curveOut(p, "usdcToYes", d); expect(o).toBeGreaterThan(prev); prev = o;
      expect(priceOf(postTrade(p, "usdcToYes", d).pool)).toBeGreaterThan(priceOf(p));
      expect(priceOf(postTrade(p, "usdcToNo", d).pool)).toBeLessThan(priceOf(p));
    }
  });
});
