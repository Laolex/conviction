import { describe, expect, it } from "vitest";
import { capitalPhi, phiInv } from "@pm-amm/sdk/math";
import { capitalPhiInverse, decodeMarket, reservesFromPrice, stateAt, priceOf, invariantResidual, PRICE_MIN, PRICE_MAX } from "../src";
import { marketState } from "../vendor/pm-amm-helpers";
import { fixture, rawOf, anchorMarket, readJson, fx, ORACLE_TOL } from "./helpers";

const vectors = readJson(fx("oracle-test-vectors.json"));
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));

// (ORACLE_TOL lives in helpers.ts.) Tolerance against the protocol's oracle vectors. The oracle (oracle/pm_amm_math.py) uses exact scipy normal functions;
// the engine uses the SDK's approximate capitalPhi/phi, measured at up to ~1.2e-7 relative difference on these vectors.
// 1e-9 (the G2 plan's target) is therefore not achievable with the SDK math; 1e-6 is used and recorded in G3-readiness.md.

describe("capitalPhiInverse", () => {
  it("is an exact inverse of the SDK capitalPhi across the program's price range", () => {
    // 1e-9, not 1e-12: the SDK capitalPhi returns 0.5000000005 at 0, so prices within ~5e-10 of 0.5 are not exactly attainable.
    for (const p of [0.0001, 0.0005, 0.001, 0.01, 0.05, 0.5, 0.95, 0.99, 0.999, 0.9999]) expect(Math.abs(capitalPhi(capitalPhiInverse(p)) - p)).toBeLessThan(1e-9);
  });
  it("records the finding: the SDK phiInv is not an exact inverse in the tails (so it is not used)", () => {
    expect(Math.abs(capitalPhi(phiInv(0.0005)) - 0.0005)).toBeGreaterThan(1e-4);
  });
});

describe("reservesFromPrice (ARCH 8.4 validation gates)", () => {
  it("gate 1: matches the protocol's oracle vectors (reserves, L_eff = 1000), tol ORACLE_TOL", () => {
    const rows = vectors.reserves.l_eff_1000 as Array<{ price: number; l_eff: number; x: number; y: number }>;
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows) {
      const got = reservesFromPrice(r.price, r.l_eff);
      // Error measured against pool depth L: the small side of a lopsided pool makes plain relative error misleading.
      // Measured max |err|/L = 2.6e-7 (G3, SDK capitalPhi vs scipy).
      expect(Math.abs(got.x - r.x) / r.l_eff, `x at p=${r.price}`).toBeLessThan(ORACLE_TOL);
      expect(Math.abs(got.y - r.y) / r.l_eff, `y at p=${r.price}`).toBeLessThan(ORACLE_TOL);
    }
  });
  it("gate 2: invariant residual is ~0 on a price x depth grid", () => {
    for (const L of [1, 10, 1000, 476975, 1e7]) for (const p of [0.0001, 0.001, 0.05, 0.1705, 0.5, 0.72, 0.95, 0.9999]) {
      const s = reservesFromPrice(p, L);
      expect(Math.abs(invariantResidual(s)), `L=${L} p=${p}`).toBeLessThan(1e-9 * L + 1e-12);
    }
  });
  it("gate 3: round trip price -> reserves -> price", () => {
    for (const L of [10, 1000, 476975]) for (const p of [0.0001, 0.01, 0.3, 0.5, 0.72, 0.99, 0.9999]) {
      expect(Math.abs(priceOf(reservesFromPrice(p, L)) - p)).toBeLessThan(1e-9);
    }
  });
  it("rejects prices outside the program's bounds and non-positive depth", () => {
    expect(() => reservesFromPrice(PRICE_MIN / 2, 1000)).toThrow(RangeError);
    expect(() => reservesFromPrice(PRICE_MAX + 1e-5, 1000)).toThrow(RangeError);
    expect(() => reservesFromPrice(0.5, 0)).toThrow(RangeError);
    expect(() => reservesFromPrice(NaN, 10)).toThrow(RangeError);
  });
});

describe("stateAt equals the vendored helper's marketState (G1 evidence helper)", () => {
  for (const acct of fixture.accounts) {
    for (const dt of [0, 3600, 86400, 30 * 86400]) {
      it(`${acct.pda.slice(0, 6)}… at last_accrual + ${dt}s`, () => {
        const m = decodeMarket(rawOf(acct));
        const asOf = m.lastAccrualTs + dt;
        const mine = stateAt(m, asOf);
        const ref = marketState(anchorMarket(acct), asOf);
        expect(rel(mine.x, ref.x)).toBeLessThan(1e-12);
        expect(rel(mine.y, ref.y)).toBeLessThan(1e-12);
        expect(rel(mine.lEff, ref.lEff)).toBeLessThan(1e-12);
        expect(Math.abs(mine.price - ref.price)).toBeLessThan(1e-12);
      });
    }
  }
  it("gate 4 (live consistency): reservesFromPrice(price, lEff) reproduces stored reserves within 1e-6 relative", () => {
    for (const acct of fixture.accounts) {
      const m = decodeMarket(rawOf(acct));
      const s = stateAt(m, m.lastAccrualTs);
      if (!(s.price > PRICE_MIN && s.price < PRICE_MAX)) continue;
      const r = reservesFromPrice(s.price, s.lEff);
      expect(rel(r.y, s.y), acct.pda).toBeLessThan(1e-6);
      expect(rel(r.x, s.x), acct.pda).toBeLessThan(1e-6);
    }
  });
  it("time passage rescales depth but leaves the price unchanged", () => {
    const m = decodeMarket(rawOf(fixture.accounts[0]!));
    const a = stateAt(m, m.lastAccrualTs), b = stateAt(m, m.lastAccrualTs + 86400);
    expect(Math.abs(a.price - b.price)).toBeLessThan(1e-12);
    expect(b.lEff).toBeLessThan(a.lEff);
  });
  it("price is capitalPhi((y-x)/L)", () => {
    const s = stateAt(decodeMarket(rawOf(fixture.accounts[0]!)), 1796480000);
    expect(Math.abs(s.price - capitalPhi((s.y - s.x) / s.lEff))).toBeLessThan(1e-15);
  });
});
