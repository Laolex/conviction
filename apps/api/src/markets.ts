import {
  COLLATERAL_MINT, DEFAULT_PUBKEY, MARKET_ACCOUNT_SIZE, MARKET_OFFSETS, PROGRAM_ID,
  decodeMarket, stateAt, checkMarketShape, type MarketFields,
} from "@conviction/pmamm";
import type { Db } from "./db";
import { call, primary, type AccountRead, getAccount } from "./rpc";

export interface MarketRow {
  pda: string; market_id: string; authority: string; collateral_mint: string; yes_mint: string; no_mint: string; vault: string;
  name: string; name_truncated: boolean; start_ts: Date; end_ts: Date;
}

/** Eligibility filters applied to every account before it is stored (ARCH 7.2). */
export function eligible(owner: string | null, raw: Buffer | null): { ok: true; m: MarketFields } | { ok: false; reason: string } {
  if (!raw) return { ok: false, reason: "account not found" };
  if (owner !== PROGRAM_ID) return { ok: false, reason: "owner is not the pm-AMM program" };
  if (raw.length !== MARKET_ACCOUNT_SIZE) return { ok: false, reason: "not a current-layout Market account" };
  try { checkMarketShape(raw); } catch { return { ok: false, reason: "discriminator mismatch" }; }
  const m = decodeMarket(raw);
  if (m.collateralMint !== COLLATERAL_MINT) return { ok: false, reason: "collateral is not Devnet mUSDC" };
  if (m.group !== DEFAULT_PUBKEY) return { ok: false, reason: "multi-outcome leg (not supported)" };
  return { ok: true, m };
}

export function decodedJson(m: MarketFields) {
  // Numbers that are not safe integers are stored as strings (canonical JSON rule).
  return {
    authority: m.authority, market_id: m.marketId, collateral_mint: m.collateralMint, yes_mint: m.yesMint, no_mint: m.noMint,
    vault: m.vault, start_ts: m.startTs, end_ts: m.endTs, last_accrual_ts: m.lastAccrualTs,
    l_zero: String(m.lZero), reserve_yes: String(m.reserveYes), reserve_no: String(m.reserveNo), total_lp_shares: String(m.totalLpShares),
    resolved: m.resolved, winning_side: m.winningSide, name: m.name, initial_price_bps: m.initialPriceBps, group: m.group,
  };
}

export async function upsert(db: Db, pda: string, slot: number, raw: Buffer, m: MarketFields, label: string) {
  await db.query(
    `INSERT INTO markets(pda, program_id, network, market_id, authority, collateral_mint, yes_mint, no_mint, vault, name, name_truncated, start_ts, end_ts)
     VALUES ($1,$2,'solana-devnet',$3,$4,$5,$6,$7,$8,$9,$10,to_timestamp($11),to_timestamp($12)) ON CONFLICT (pda) DO NOTHING`,
    [pda, PROGRAM_ID, m.marketId, m.authority, m.collateralMint, m.yesMint, m.noMint, m.vault, m.name, m.nameBytesUsed === 64, m.startTs, m.endTs],
  );
  await db.query(
    `INSERT INTO market_cache(market_pda, slot, retrieved_at, rpc_label, raw_account, decoded, resolved, winning_side, stale)
     VALUES ($1,$2,now(),$3,$4,$5,$6,$7,false)
     ON CONFLICT (market_pda) DO UPDATE SET slot=EXCLUDED.slot, retrieved_at=EXCLUDED.retrieved_at, rpc_label=EXCLUDED.rpc_label,
       raw_account=EXCLUDED.raw_account, decoded=EXCLUDED.decoded, resolved=EXCLUDED.resolved, winning_side=EXCLUDED.winning_side,
       stale=false, last_error=NULL, last_error_at=NULL
     WHERE market_cache.slot <= EXCLUDED.slot`,
    [pda, slot, label, raw, JSON.stringify(decodedJson(m)), m.resolved, m.winningSide],
  );
  // First sighting of a resolved market is recorded once (G5 step 4); the scorecard only counts what was stated before this moment.
  if (m.resolved && (m.winningSide === 1 || m.winningSide === 2))
    await db.query("INSERT INTO market_resolutions(market_pda, winning_side, observed_slot, rpc_label, commitment) VALUES ($1,$2,$3,$4,'confirmed') ON CONFLICT (market_pda) DO NOTHING", [pda, m.winningSide, slot, label]);
}

/** Server-side discovery: one filtered getProgramAccounts per curated authority (spike 1 / A10 resolved). Never from a browser. */
export async function refreshMarkets(db: Db, log: (m: string) => void = () => {}): Promise<{ stored: number; skipped: number }> {
  const auths = (await db.query("SELECT authority FROM market_authorities WHERE status = 'curated'")).rows.map((r) => r.authority as string);
  const p = primary();
  let stored = 0, skipped = 0;
  for (const authority of auths) {
    const res = await call<any>(p, "getProgramAccounts", [PROGRAM_ID, {
      encoding: "base64", commitment: "confirmed", withContext: true,
      filters: [{ dataSize: MARKET_ACCOUNT_SIZE }, { memcmp: { offset: MARKET_OFFSETS.authority, bytes: authority } }, { memcmp: { offset: MARKET_OFFSETS.collateralMint, bytes: COLLATERAL_MINT } }],
    }], 30_000);
    const slot: number = res.context.slot;
    for (const a of res.value) {
      const raw = Buffer.from(a.account.data[0], "base64");
      const e = eligible(a.account.owner, raw);
      if (!e.ok) { skipped++; continue; }
      if (e.m.authority !== authority) { skipped++; continue; }
      await upsert(db, a.pubkey, slot, raw, e.m, p.label);
      stored++;
    }
  }
  log(`markets refreshed: ${stored} stored, ${skipped} skipped, provider ${p.label}`);
  return { stored, skipped };
}

export async function markStale(db: Db, err: string) {
  await db.query("UPDATE market_cache SET stale = true, last_error = $1, last_error_at = now()", [err.slice(0, 200)]);
}

/** A fresh read for snapshots and pre-trade quotes. Never served from the cache. */
export async function freshRead(pda: string): Promise<AccountRead> {
  return getAccount(primary(), pda, "confirmed");
}

export function trustOf(authority: string, row?: { label: string; status: string }) {
  return {
    authority,
    authority_status: row ? row.status : "unlisted",
    authority_label: row?.label ?? null,
    resolution_control: "market_authority_only",
    resolution_verified: false,
    note: "Outcome is set by the market authority. Conviction does not verify resolution correctness.",
  };
}

export function stateSummary(decoded: any, asOf = Math.floor(Date.now() / 1000)) {
  const m = {
    lZero: Number(decoded.l_zero), reserveYes: Number(decoded.reserve_yes), reserveNo: Number(decoded.reserve_no),
    endTs: decoded.end_ts, lastAccrualTs: decoded.last_accrual_ts, resolved: decoded.resolved, winningSide: decoded.winning_side,
  };
  const s = stateAt(m, Math.max(asOf, m.lastAccrualTs));
  return { probability_yes: s.price.toFixed(4), reserve_yes_raw: s.x.toFixed(0), reserve_no_raw: s.y.toFixed(0), l_eff: s.lEff.toFixed(0), seconds_left: s.secondsLeft, expired: s.expired };
}
