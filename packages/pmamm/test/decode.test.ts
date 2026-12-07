import { describe, expect, it } from "vitest";
import { decodeMarket, identityFields, identityEqual, MarketDecodeError, PROGRAM_ID, COLLATERAL_MINT, DEFAULT_PUBKEY } from "../src";
import { fixture, rawOf, anchorMarket } from "./helpers";

describe("market decoding (pinned Anchor coder + IDL)", () => {
  for (const acct of fixture.accounts) {
    it(`decodes ${acct.pda.slice(0, 6)}… and offset-extracted identity fields agree with the coder`, () => {
      expect(acct.owner).toBe(PROGRAM_ID);
      const raw = rawOf(acct);
      const m = decodeMarket(raw);
      const id = identityFields(raw);
      expect(m.authority).toBe(id.authority);
      expect(m.marketId).toBe(id.marketId);
      expect(m.collateralMint).toBe(id.collateralMint);
      expect(m.yesMint).toBe(id.yesMint);
      expect(m.noMint).toBe(id.noMint);
      expect(m.vault).toBe(id.vault);
      expect(m.startTs).toBe(id.startTs);
      expect(m.endTs).toBe(id.endTs);
      expect(m.collateralMint).toBe(COLLATERAL_MINT);
      expect(m.group).toBe(DEFAULT_PUBKEY); // binary, unattached
      expect(m.name.length).toBeGreaterThan(0);
      expect(m.resolved).toBe(false);
      expect(identityEqual(id, identityFields(raw))).toBe(true);
    });
  }
  it("rejects wrong size and wrong discriminator", () => {
    const raw = rawOf(fixture.accounts[0]!);
    expect(() => decodeMarket(raw.slice(0, 442))).toThrow(MarketDecodeError);
    const bad = raw.slice(); bad[0] = (bad[0] ?? 0) ^ 0xff;
    expect(() => decodeMarket(bad)).toThrow(MarketDecodeError);
    expect(() => identityFields(bad)).toThrow(MarketDecodeError);
  });
  it("identity corroboration detects any change in an identity field", () => {
    const raw = rawOf(fixture.accounts[0]!);
    for (const off of [8, 40, 48, 80, 112, 144, 176, 184]) {
      const mut = raw.slice(); mut[off] = (mut[off] ?? 0) ^ 1;
      expect(identityEqual(identityFields(raw), identityFields(mut))).toBe(false);
    }
  });
  it("a volatile-field change does not change identity", () => {
    const raw = rawOf(fixture.accounts[0]!);
    const mut = raw.slice(); mut[216] = (mut[216] ?? 0) ^ 0x10; // inside reserve_yes (bytes 208..223), above the fractional bits
    expect(identityEqual(identityFields(raw), identityFields(mut))).toBe(true);
    expect(decodeMarket(mut).reserveYes).not.toBe(decodeMarket(raw).reserveYes);
  });
  it("sanity: Anchor-decoded object has the BN fields the vendored helper expects", () => {
    const a = anchorMarket(fixture.accounts[0]!);
    expect(typeof a.endTs.toNumber()).toBe("number");
  });
});
