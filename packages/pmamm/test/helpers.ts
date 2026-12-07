import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { BorshAccountsCoder } from "@anchor-lang/core";
import idl from "@pm-amm/sdk/idl/pm_amm.json";

const here = dirname(fileURLToPath(import.meta.url));
export const fx = (name: string) => join(here, "fixtures", name);
export const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));

export interface FixtureAccount { pda: string; owner: string; data_b64: string; data_len: number }
export const fixture = readJson(fx("devnet-markets.json")) as { slot: number; retrieved_at: string; accounts: FixtureAccount[] };
export const rawOf = (a: FixtureAccount) => new Uint8Array(Buffer.from(a.data_b64, "base64"));
const coder = new BorshAccountsCoder(idl as never);
/** Anchor-decoded account with BN fields, the shape the vendored helper expects. */
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
/** The SDK's Program.account namespace camel-cases field names; the raw coder does not. The vendored helper expects camelCase. */
export const anchorMarket = (a: FixtureAccount) => {
  const d = coder.decode("Market", Buffer.from(rawOf(a))) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [camel(k), v])) as any;
};

/** Measured in G3: SDK capitalPhi differs from the scipy oracle by <= 6.9e-8 (phi is exact); reserves err <= 2.6e-7 of depth; swap output <= 1.1e-7 relative. */
export const ORACLE_TOL = 1e-6;
