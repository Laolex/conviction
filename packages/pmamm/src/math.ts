import { capitalPhi } from "@pm-amm/sdk/math";
import type { MarketFields } from "./decode";
import { base, priceOf, type Pool } from "./curve";

export interface PoolAt extends Pool { price: number; secondsLeft: number; expired: boolean; resolved: boolean }

/**
 * State of a market as the program would see it at `asOf` (unix seconds), after accrual.
 * Reserves stored at lastAccrualTs are rescaled by L_eff(asOf)/L_eff(lastAccrual), L_eff = L0*sqrt(T-t).
 * Same formulas as marketState() in the vendored helper; equality is asserted in tests.
 * Note: the rescale leaves the price (y-x)/L_eff unchanged; only depth changes.
 */
export function stateAt(m: Pick<MarketFields, "lZero" | "reserveYes" | "reserveNo" | "endTs" | "lastAccrualTs" | "resolved" | "winningSide">, asOf: number): PoolAt {
  const secondsLeft = Math.max(m.endTs - asOf, 0);
  const lEff = m.lZero * Math.sqrt(Math.max(m.endTs - asOf, 1));
  const lLast = m.lZero * Math.sqrt(Math.max(m.endTs - m.lastAccrualTs, 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = m.reserveYes * scale;
  const y = m.reserveNo * scale;
  const price = m.resolved ? (m.winningSide === 1 ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, secondsLeft, expired: secondsLeft === 0, resolved: m.resolved };
}

/**
 * Inverse of the SDK's capitalPhi, by bisection on capitalPhi itself.
 * The SDK's own phiInv is an approximation that is off by up to ~5e-4 in price in the tails (found in G3; see
 * docs/g3/G3-readiness.md). Inverting the same capitalPhi that priceOf uses keeps price -> reserves -> price exact.
 */
export function capitalPhiInverse(p: number): number {
  let lo = -12;
  let hi = 12;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (capitalPhi(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export const PRICE_MIN = 0.0001; // program bounds (pm_math.rs PRICE_LOWER_BOUND / PRICE_UPPER_BOUND)
export const PRICE_MAX = 0.9999;

/**
 * Hypothetical reserves for a chosen YES price P at depth L_eff (not exported by the SDK; ARCH 8.4).
 * u = capitalPhiInverse(P) (exact inverse of the engine's capitalPhi); y = L(u Phi(u) + phi(u)); x = y - uL. A modeling construct: the pool may not be able to reach this state by trading.
 */
export function reservesFromPrice(price: number, lEff: number): Pool {
  if (!(price >= PRICE_MIN && price <= PRICE_MAX)) throw new RangeError(`price must be in [${PRICE_MIN}, ${PRICE_MAX}]`);
  if (!(lEff > 0)) throw new RangeError("lEff must be positive");
  const u = capitalPhiInverse(price);
  const y = lEff * base(u);
  return { x: y - u * lEff, y, lEff };
}

export { priceOf };
