// Unit tests for the stated-likelihood arithmetic (G5 step 3). No database, no network, no clock.
import { describe, expect, it } from "vitest";
import { MAX_UPDATE_ITEMS, StatedLrError, computeUpdate, formatLr, formatMicro, parseLr, priorYesMicro, updateHash } from "../src/stated-lr";
const lrs = (...xs: string[]) => xs.map(parseLr);
describe("parseLr", () => {
  it("accepts 0.01 to 100 with at most 4 decimals and treats equal values alike", () => {
    expect(parseLr("2")).toBe(parseLr("2.0")); expect(parseLr("2")).toBe(parseLr("2.0000"));
    expect(parseLr("0.01")).toBe(100n); expect(parseLr("100")).toBe(1_000_000n); expect(parseLr("0.5")).toBe(5000n);
    expect(formatLr(parseLr("2.5"))).toBe("2.5000");
  });
  it("rejects everything else instead of rounding it", () => {
    for (const bad of ["0", "0.009", "100.0001", "101", "-1", "1e2", ".5", "1.", "1.23456", "00.5", "1,5", " 2", "", "NaN", "Infinity", "0x10"]) expect(() => parseLr(bad), bad).toThrow(StatedLrError);
    expect(() => parseLr(2 as unknown as string)).toThrow(StatedLrError);
  });
});
describe("priorYesMicro", () => {
  it("is the thesis author's confidence for a YES thesis and its complement for a NO thesis", () => {
    expect(priorYesMicro("YES", 6500)).toBe(650_000); expect(priorYesMicro("NO", 6000)).toBe(400_000);
    expect(priorYesMicro("YES", 100)).toBe(10_000); expect(priorYesMicro("NO", 9900)).toBe(10_000);
  });
  it("refuses confidence outside the stored range, so the prior is never 0 or 1", () => {
    for (const c of [0, 99, 9901, 10_000, 65.5, NaN]) expect(() => priorYesMicro("YES", c)).toThrow(StatedLrError);
  });
});
describe("computeUpdate: hand-checked cases", () => {
  it("a ratio of 1 leaves the prior unchanged", () => expect(computeUpdate(650_000, lrs("1")).posterior_yes_micro).toBe(650_000));
  it("prior 0.5 with ratio 2 gives 2/3, with ratio 4 gives 0.8", () => {
    expect(computeUpdate(500_000, lrs("2")).posterior_yes_micro).toBe(666_667);
    expect(computeUpdate(500_000, lrs("4")).posterior_yes_micro).toBe(800_000);
  });
  it("opposite ratios cancel", () => expect(computeUpdate(300_000, lrs("4", "0.25")).posterior_yes_micro).toBe(300_000));
  it("shows the running posterior after each item, in the order given", () => {
    const r = computeUpdate(500_000, lrs("2", "2"));
    expect(r.steps.map((s) => s.posterior_yes_micro)).toEqual([666_667, 800_000]);
    expect(r.steps.map((s) => s.lr)).toEqual(["2.0000", "2.0000"]);
    expect(formatMicro(r.posterior_yes_micro)).toBe("0.800000");
  });
});
describe("computeUpdate: properties (fixed seed)", () => {
  let seed = 20261208;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const cases = Array.from({ length: 400 }, () => ({
    prior: 10_000 + Math.floor(rnd() * 980_000),
    ratios: Array.from({ length: 1 + Math.floor(rnd() * MAX_UPDATE_ITEMS) }, () => BigInt(100 + Math.floor(rnd() * 999_900))),
  }));
  it("matches an independent floating-point reference to within one millionth", () => {
    // Tolerance: the reference is float64 (relative error ~1e-15 per operation, at most ~25 operations); the exact result is rounded to 1e-6.
    for (const c of cases) {
      const p = c.prior / 1e6; let odds = p / (1 - p);
      for (const r of c.ratios) odds *= Number(r) / 1e4;
      const ref = Math.round((odds / (1 + odds)) * 1e6);
      expect(Math.abs(computeUpdate(c.prior, c.ratios).posterior_yes_micro - ref)).toBeLessThanOrEqual(1);
    }
  });
  it("does not depend on the order of the items", () => {
    for (const c of cases) {
      const a = computeUpdate(c.prior, c.ratios).posterior_yes_micro;
      expect(computeUpdate(c.prior, [...c.ratios].reverse()).posterior_yes_micro).toBe(a);
      expect(computeUpdate(c.prior, [...c.ratios].sort((x, y) => Number(x - y))).posterior_yes_micro).toBe(a);
    }
  });
  it("stays within [0, 1], and a ratio above 1 never lowers the posterior while one below 1 never raises it", () => {
    for (const c of cases) {
      const r = computeUpdate(c.prior, c.ratios);
      expect(r.posterior_yes_micro).toBeGreaterThanOrEqual(0); expect(r.posterior_yes_micro).toBeLessThanOrEqual(1_000_000);
      let prev = c.prior;
      r.steps.forEach((s, i) => { const lr = c.ratios[i]!; if (lr >= 10_000n) expect(s.posterior_yes_micro).toBeGreaterThanOrEqual(prev); else expect(s.posterior_yes_micro).toBeLessThanOrEqual(prev); prev = s.posterior_yes_micro; });
    }
  });
  it("handles the largest possible product without overflow, NaN or a value outside [0, 1]", () => {
    const r = computeUpdate(990_000, Array(MAX_UPDATE_ITEMS).fill(1_000_000n));
    expect(r.posterior_yes_micro).toBe(1_000_000);
    expect(computeUpdate(10_000, Array(MAX_UPDATE_ITEMS).fill(100n)).posterior_yes_micro).toBe(0);
  });
  it("refuses an empty list, too many items, an out-of-range ratio and a degenerate prior", () => {
    expect(() => computeUpdate(500_000, [])).toThrow(StatedLrError);
    expect(() => computeUpdate(500_000, Array(MAX_UPDATE_ITEMS + 1).fill(10_000n))).toThrow(StatedLrError);
    expect(() => computeUpdate(500_000, [99n])).toThrow(StatedLrError);
    expect(() => computeUpdate(0, [10_000n])).toThrow(StatedLrError); expect(() => computeUpdate(1_000_000, [10_000n])).toThrow(StatedLrError);
  });
});
describe("updateHash", () => {
  const E1 = "11111111-1111-4111-8111-111111111111", E2 = "22222222-2222-4222-8222-222222222222", T = "33333333-3333-4333-8333-333333333333";
  const base = { thesisId: T, thesisRevNo: 1, priorYesMicro: 650_000, posteriorYesMicro: 800_000, items: [{ evidenceId: E1, lrScaled: 20_000n, rationale: "a" }, { evidenceId: E2, lrScaled: 5_000n, rationale: "b" }] };
  it("is deterministic, order independent and sensitive to every field", () => {
    const h = updateHash(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(updateHash({ ...base, items: [...base.items].reverse() })).toBe(h);
    for (const changed of [{ thesisRevNo: 2 }, { priorYesMicro: 650_001 }, { posteriorYesMicro: 800_001 }, { thesisId: E1 }, { items: [{ ...base.items[0]!, lrScaled: 20_001n }, base.items[1]!] }, { items: [{ ...base.items[0]!, rationale: "A" }, base.items[1]!] }, { items: [base.items[0]!] }])
      expect(updateHash({ ...base, ...changed })).not.toBe(h);
  });
});
