import { BorshAccountsCoder } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import idl from "@pm-amm/sdk/idl/pm_amm.json";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { MARKET_ACCOUNT_SIZE, MARKET_DISCRIMINATOR, MARKET_OFFSETS } from "./constants";

const coder = new BorshAccountsCoder(idl as never);

export interface MarketFields {
  authority: string;
  marketId: string; // u64 as decimal string
  collateralMint: string;
  yesMint: string;
  noMint: string;
  vault: string;
  startTs: number;
  endTs: number;
  lZero: number; // numeric view of the fixed-point field (display/estimation only)
  reserveYes: number;
  reserveNo: number;
  lastAccrualTs: number;
  totalLpShares: number;
  resolved: boolean;
  winningSide: number; // 0 unresolved, 1 YES, 2 NO
  name: string;
  nameBytesUsed: number;
  initialPriceBps: number;
  group: string;
}

export class MarketDecodeError extends Error {}

export function checkMarketShape(raw: Uint8Array): void {
  if (raw.length !== MARKET_ACCOUNT_SIZE) throw new MarketDecodeError(`account length ${raw.length} != ${MARKET_ACCOUNT_SIZE}`);
  for (let i = 0; i < 8; i++) if (raw[i] !== MARKET_DISCRIMINATOR[i]) throw new MarketDecodeError("market discriminator mismatch");
}

/** Decode with the pinned Anchor coder and the pinned IDL (ARCH 7.1). Throws on wrong size or discriminator. */
export function decodeMarket(raw: Uint8Array): MarketFields {
  checkMarketShape(raw);
  const d = coder.decode("Market", Buffer.from(raw)) as Record<string, any>;
  const nameArr: number[] = Array.from(d.name as ArrayLike<number>);
  let used = nameArr.indexOf(0);
  if (used < 0) used = nameArr.length;
  return {
    authority: (d.authority as PublicKey).toBase58(),
    marketId: d.market_id.toString(),
    collateralMint: (d.collateral_mint as PublicKey).toBase58(),
    yesMint: (d.yes_mint as PublicKey).toBase58(),
    noMint: (d.no_mint as PublicKey).toBase58(),
    vault: (d.vault as PublicKey).toBase58(),
    startTs: d.start_ts.toNumber(),
    endTs: d.end_ts.toNumber(),
    lZero: i80f48ToNumber(d.l_zero),
    reserveYes: i80f48ToNumber(d.reserve_yes),
    reserveNo: i80f48ToNumber(d.reserve_no),
    lastAccrualTs: d.last_accrual_ts.toNumber(),
    totalLpShares: i80f48ToNumber(d.total_lp_shares),
    resolved: Boolean(d.resolved),
    winningSide: Number(d.winning_side),
    name: Buffer.from(nameArr.slice(0, used)).toString("utf8"),
    nameBytesUsed: used,
    initialPriceBps: Number(d.initial_price_bps),
    group: (d.group as PublicKey).toBase58(),
  };
}

export interface IdentityFields {
  authority: string;
  marketId: string;
  collateralMint: string;
  yesMint: string;
  noMint: string;
  vault: string;
  startTs: number;
  endTs: number;
}

/** Immutable identity fields read at fixed offsets (used for provider corroboration and memcmp filters). */
export function identityFields(raw: Uint8Array): IdentityFields {
  checkMarketShape(raw);
  const b = Buffer.from(raw);
  const key = (o: number) => new PublicKey(b.subarray(o, o + 32)).toBase58();
  return {
    authority: key(MARKET_OFFSETS.authority),
    marketId: b.readBigUInt64LE(MARKET_OFFSETS.marketId).toString(),
    collateralMint: key(MARKET_OFFSETS.collateralMint),
    yesMint: key(MARKET_OFFSETS.yesMint),
    noMint: key(MARKET_OFFSETS.noMint),
    vault: key(MARKET_OFFSETS.vault),
    startTs: Number(b.readBigInt64LE(MARKET_OFFSETS.startTs)),
    endTs: Number(b.readBigInt64LE(MARKET_OFFSETS.endTs)),
  };
}

export function identityEqual(a: IdentityFields, b: IdentityFields): boolean {
  return (Object.keys(a) as (keyof IdentityFields)[]).every((k) => a[k] === b[k]);
}
