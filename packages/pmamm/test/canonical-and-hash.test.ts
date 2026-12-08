import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex, snapshotHash, snapshotPreimage, GENESIS_HASH } from "../src";

describe("canonicalJson", () => {
  it("sorts keys, drops whitespace, is order independent", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "x"], c: { z: 1, y: 2 } })).toBe('{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it("rejects floats, unsafe integers and undefined", () => {
    expect(() => canonicalJson({ a: 0.5 })).toThrow();
    expect(() => canonicalJson({ a: Number.MAX_SAFE_INTEGER + 2 })).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson({ a: NaN })).toThrow();
  });
  it("encodes bigint as a decimal integer", () => expect(canonicalJson({ a: 5n })).toBe('{"a":5}'));
});

describe("sha256Hex", () => {
  it("matches the known SHA-256 of 'abc'", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("snapshotHash (ARCH 8.2)", () => {
  const bytes = new Uint8Array(443).fill(7);
  const parts = { genesisHash: GENESIS_HASH, marketPda: "3wW37bDRXWWPk9L6aeMU4JjAtVbaYJxBmLUMYBKmsGwU", slot: 530408996, accountData: bytes };
  it("is stable (golden)", () => {
    expect(snapshotHash(parts)).toMatchInlineSnapshot(`"7390bcd17020540d225a85dc0948caa0102a62aa509569ee2cca708b774fc8e4"`);
  });
  it("changes when any bound field changes, ignores retrieval metadata", () => {
    const h = snapshotHash(parts);
    expect(snapshotHash({ ...parts, slot: parts.slot + 1 })).not.toBe(h);
    expect(snapshotHash({ ...parts, marketPda: "5D12EHE4Y69kPgXXd19TDScC2KSeqWZjbGy8qEg5RKkj" })).not.toBe(h);
    const b2 = bytes.slice(); b2[100] = (b2[100] ?? 0) ^ 1;
    expect(snapshotHash({ ...parts, accountData: b2 })).not.toBe(h);
    expect(snapshotHash({ ...parts, genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" })).not.toBe(h);
  });
  it("preimage is reproducible from raw bytes and slot only", () => {
    const pre = JSON.parse(snapshotPreimage(parts));
    expect(Object.keys(pre).sort()).toEqual(["account_data_b64", "genesis_hash", "market_pda", "network", "program_id", "slot", "v"]);
    expect(Buffer.from(pre.account_data_b64, "base64").length).toBe(443);
  });
});
import { groundingHash, simInputHash } from "../src";
describe("groundingHash (G5)", () => {
  const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
  const base = { revisionInputHash: "ab".repeat(32), thesisId: A, thesisRevNo: 2, items: [
    { engineAssumptionIndex: 1, thesisAssumptionId: null, evidenceIds: [C, B], rationale: "why one" },
    { engineAssumptionIndex: 0, thesisAssumptionId: B, evidenceIds: [], rationale: "why zero" },
  ] };
  it("is deterministic and independent of item and evidence order", () => {
    const shuffled = { ...base, items: [{ ...base.items[1]! }, { ...base.items[0]!, evidenceIds: [B, C] }] };
    expect(groundingHash(base)).toBe(groundingHash(shuffled));
    expect(groundingHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("changes when any field changes, including the revision input hash", () => {
    const h = groundingHash(base);
    expect(groundingHash({ ...base, revisionInputHash: "cd".repeat(32) })).not.toBe(h);
    expect(groundingHash({ ...base, thesisRevNo: 3 })).not.toBe(h);
    expect(groundingHash({ ...base, thesisId: null, thesisRevNo: null })).not.toBe(h);
    expect(groundingHash({ ...base, items: [{ ...base.items[0]!, rationale: "why one!" }, base.items[1]!] })).not.toBe(h);
    expect(groundingHash({ ...base, items: [{ ...base.items[0]!, evidenceIds: [B] }, base.items[1]!] })).not.toBe(h);
  });
  it("is separated from the simulation hashes by its domain prefix", () => {
    expect(groundingHash(base)).not.toBe(simInputHash({ v: 1, revision_input_hash: base.revisionInputHash }));
  });
});
