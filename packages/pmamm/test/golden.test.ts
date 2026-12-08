import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { simulate, snapshotHash, decodeMarket, GENESIS_HASH, PMAMM_SIM_VERSION } from "../src";
import { fixture, rawOf, fx } from "./helpers";

// 162 output hashes produced identically on Node 22.23.5 and Node 24.19.0 (G3 spike 13, A19).
// Regenerated on Node 24 for pmamm-sim/1.1.0: 65 outputs that exceed the modeled curve range gained a disclosure; the other 97 are unchanged. Node 22 not re-run.
const golden = readFileSync(fx("golden-sim-hashes.txt"), "utf8").trim().split("\n").map((l) => l.split(" "));
describe("golden simulation hashes (cross-Node determinism)", () => {
  it(`reproduces all ${golden.length} recorded hashes on Node ${process.versions.node}`, () => {
    for (const [pda6, dir, amt, hyp, expected] of golden) {
      const a = fixture.accounts.find((x) => x.pda.startsWith(pda6!))!;
      const raw = rawOf(a); const m = decodeMarket(raw);
      const h = snapshotHash({ genesisHash: GENESIS_HASH, marketPda: a.pda, slot: fixture.slot, accountData: raw });
      const assumptions: any[] = [{ type: "trade", direction: dir, amount_in_raw: amt }];
      if (hyp !== "-") assumptions.unshift({ type: "hypothetical_price", price: hyp });
      const r = simulate(raw, { v: 1, snapshot_hash: h, engine_version: PMAMM_SIM_VERSION, assumptions, config: { as_of_unix: m.lastAccrualTs + 3600, slippage_bps: 100 } });
      expect(r.output_hash, `${pda6} ${dir} ${amt} ${hyp}`).toBe(expected);
    }
  });
});
