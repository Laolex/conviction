import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import idl from "@pm-amm/sdk/idl/pm_amm.json";
import { canonicalJson, sha256Hex, PROGRAM_ID, COLLATERAL_MINT, MARKET_DISCRIMINATOR } from "../src";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const expectedOf = (f: string) => readFileSync(f, "utf8").trim().split(/\s+/)[0];

describe("pinned artifacts", () => {
  it("vendored helper matches its recorded SHA-256 (G1 evidence helper)", () => {
    expect(sha(join(root, "vendor/pm-amm-helpers.ts"))).toBe(expectedOf(join(root, "vendor/pm-amm-helpers.sha256")));
    expect(expectedOf(join(root, "vendor/pm-amm-helpers.sha256"))).toBe("9aec15504a39e927fe2a6de57ba318e3837c576189ec988b454a11a42bdca6c6");
  });
  it("test fixtures match their recorded SHA-256", () => {
    for (const f of ["oracle-test-vectors", "devnet-markets"]) {
      expect(sha(join(root, `test/fixtures/${f}.json`))).toBe(expectedOf(join(root, `test/fixtures/${f}.sha256`)));
    }
  });
  it("IDL address is the canonical program id, and its canonical hash is pinned", () => {
    expect((idl as any).address).toBe(PROGRAM_ID);
    const market = (idl as any).accounts.find((a: any) => a.name === "Market");
    expect(market.discriminator).toEqual([...MARKET_DISCRIMINATOR]);
    expect(sha256Hex(canonicalJson(idl))).toMatchInlineSnapshot(`"50a8c9edabb8edd210424da2467940c4b62859514c57e4d929158c4377ddca4b"`);
  });
  it("constants are the G1 values", () => {
    expect(PROGRAM_ID).toBe("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
    expect(COLLATERAL_MINT).toBe("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
  });
});

describe("lookalike repository guard (G1 section 2)", () => {
  // Built from parts so this file does not contain the full string it is looking for.
  const lookalike = ["8V872cTKfH1gC5zBv", "QhrQN2DXSmRNokPPjPsBE46MZNj"].join("");
  it("the other repository's program id appears nowhere in source, vendor or the pinned IDL", () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === "fixtures" || n === "node_modules" ? [] : walk(p)) : [p]; });
    for (const f of [...walk(join(root, "src")), ...walk(join(root, "vendor"))]) expect(readFileSync(f, "utf8")).not.toContain(lookalike);
    expect(JSON.stringify(idl)).not.toContain(lookalike);
  });
});
