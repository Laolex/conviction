// Spike 13 (A19): emits golden simulation hashes so outputs can be compared byte for byte across Node majors.
import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { simulate, snapshotHash, decodeMarket, GENESIS_HASH, PMAMM_SIM_VERSION, SWAP_DIRECTIONS } from "../src";
import { fixture, rawOf } from "../test/helpers";
it("golden", () => {
  const rows: string[] = [];
  for (const a of fixture.accounts) {
    const raw = rawOf(a); const m = decodeMarket(raw);
    const h = snapshotHash({ genesisHash: GENESIS_HASH, marketPda: a.pda, slot: fixture.slot, accountData: raw });
    for (const dir of SWAP_DIRECTIONS) for (const amt of ["1000000", "10000000", "100000000"]) for (const hyp of [null, "0.72", "0.03"]) {
      const assumptions: any[] = [{ type: "trade", direction: dir, amount_in_raw: amt }];
      if (hyp) assumptions.unshift({ type: "hypothetical_price", price: hyp });
      // engine_version is pinned here (not node-specific) so the hashes compare engine output only
      const r = simulate(raw, { v: 1, snapshot_hash: h, engine_version: PMAMM_SIM_VERSION, assumptions, config: { as_of_unix: m.lastAccrualTs + 3600, slippage_bps: 100 } });
      rows.push(`${a.pda.slice(0, 6)} ${dir} ${amt} ${hyp ?? "-"} ${r.output_hash}`);
    }
  }
  writeFileSync(process.env.GOLDEN_OUT ?? "/tmp/golden.txt", rows.join("\n") + "\n");
});
