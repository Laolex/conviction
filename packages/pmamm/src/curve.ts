// pm-AMM curve. Port of the curve functions in pm-amm-helpers.ts (vendor/, sha256 recorded in pm-amm-helpers.sha256),
// which are module-private upstream (assumption A15, option b). Source: sparkfun-labs/pm-amm, MIT (see vendor/PM-AMM-LICENSE-MIT.txt).
// Invariant (Paradigm dynamic pm-AMM): x = L(u*Phi(u) + phi(u) - u), y = L(u*Phi(u) + phi(u)), u = (y - x)/L.
// float64 estimation only. The on-chain program uses fixed point and lookup tables (G1 section 6).

import { capitalPhi, phi } from "@pm-amm/sdk/math";

export type SwapDirection = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc" | "yesToNo" | "noToYes";
export const SWAP_DIRECTIONS: readonly SwapDirection[] = ["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc", "yesToNo", "noToYes"];

export interface Pool { x: number; y: number; lEff: number }

const Z_CLAMP = 5.9; // the program clamps the sell-side z to +-5.9

export const base = (u: number): number => u * capitalPhi(u) + phi(u);

function solveU(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
export const xFromY = (y: number, L: number): number => y - L * solveU(base, y / L, true);
export const yFromX = (x: number, L: number): number => {
  const u = solveU((v) => base(v) - v, x / L, false);
  return x + u * L;
};
const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));

/** Gross curve output for `dIn` raw units (after any input fee). Same formulas as the vendored helper. */
export function curveOut(p: Pool, dir: SwapDirection, dIn: number): number {
  const { x, y, lEff: L } = p;
  switch (dir) {
    case "usdcToYes": return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo": return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc": return y - L * base(clampZ((y - x - dIn) / L));
    case "noToUsdc": { const z = clampZ((y - x + dIn) / L); return x - L * (base(z) - z); }
    case "yesToNo": return y - yFromX(x + dIn, L);
    case "noToYes": return x - xFromY(y + dIn, L);
  }
}

export type PostStateStatus = "oracle_validated" | "symmetry_validated" | "derived_not_validated";

/**
 * Pool state after a trade, derived from the same formulas as curveOut.
 * Validation status (assumption A17): only usdcToYes is covered by the protocol's oracle test vectors;
 * usdcToNo is covered by a symmetry property test; the other four are derived and checked only for invariant consistency.
 */
export function postTrade(p: Pool, dir: SwapDirection, dIn: number): { pool: Pool; status: PostStateStatus } {
  const { x, y, lEff: L } = p;
  switch (dir) {
    case "usdcToYes": { const y2 = y + dIn; return { pool: { x: xFromY(y2, L), y: y2, lEff: L }, status: "oracle_validated" }; }
    case "usdcToNo": { const x2 = x + dIn; return { pool: { x: x2, y: yFromX(x2, L), lEff: L }, status: "symmetry_validated" }; }
    case "yesToNo": { const x2 = x + dIn; return { pool: { x: x2, y: yFromX(x2, L), lEff: L }, status: "derived_not_validated" }; }
    case "noToYes": { const y2 = y + dIn; return { pool: { x: xFromY(y2, L), y: y2, lEff: L }, status: "derived_not_validated" }; }
    case "yesToUsdc": { const z = clampZ((y - x - dIn) / L); return { pool: { x: L * (base(z) - z), y: L * base(z), lEff: L }, status: "derived_not_validated" }; }
    case "noToUsdc": { const z = clampZ((y - x + dIn) / L); return { pool: { x: L * (base(z) - z), y: L * base(z), lEff: L }, status: "derived_not_validated" }; }
  }
}

export const priceOf = (p: Pool): number => capitalPhi((p.y - p.x) / p.lEff);

/** Residual of the invariant (y-x)Phi(u) + L phi(u) - y; ~0 on the curve. */
export function invariantResidual(p: Pool): number {
  const u = (p.y - p.x) / p.lEff;
  return (p.y - p.x) * capitalPhi(u) + p.lEff * phi(u) - p.y;
}
/**
 * True when a post-trade pool is not on the pm-AMM curve, which happens when the 200-step bisection in solveU
 * is pinned to the edge of its [-40, 40] interval (a trade far larger than the pool). curveOut and postTrade keep
 * returning the same numbers as the vendored helper; callers use this to say those numbers are not reliable.
 */
export function isOutsideModeledRange(after: Pool): boolean {
  const r = Math.abs(invariantResidual(after));
  return !(Number.isFinite(after.x) && Number.isFinite(after.y) && after.x >= 0 && after.y >= 0 && r <= 1e-6 * after.lEff);
}
