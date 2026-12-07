// G3 spike 1 (A10), RPC reads only: can getProgramAccounts filter Market accounts by authority (offset 8) and collateral mint (offset 48)?
const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const AUTH = process.argv[2] ?? "ECNYh6fy"; // prefix or full key
async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result;
}
const t0 = Date.now();
const all = await rpc("getProgramAccounts", [PROGRAM, { encoding: "base64", dataSlice: { offset: 0, length: 80 }, filters: [{ dataSize: 443 }, { memcmp: { offset: 48, bytes: MINT } }] }]);
const tMint = Date.now() - t0;
const { default: bs58 } = await import("bs58").catch(() => ({ default: null }));
const b58 = (buf) => { const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let n = BigInt("0x" + buf.toString("hex")); let s = ""; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = "1" + s; else break; } return s; };
const rows = all.map((a) => { const d = Buffer.from(a.account.data[0], "base64"); return { pda: a.pubkey, authority: b58(d.subarray(8, 40)), mint: b58(d.subarray(48, 80)) }; });
const authority = AUTH.length >= 32 ? AUTH : rows.find((r) => r.authority.startsWith(AUTH))?.authority;
const t1 = Date.now();
const byAuth = await rpc("getProgramAccounts", [PROGRAM, { encoding: "base64", dataSlice: { offset: 0, length: 0 }, filters: [{ dataSize: 443 }, { memcmp: { offset: 8, bytes: authority } }, { memcmp: { offset: 48, bytes: MINT } }] }]);
const tAuth = Date.now() - t1;
const expected = rows.filter((r) => r.authority === authority).map((r) => r.pda).sort();
const got = byAuth.map((a) => a.pubkey).sort();
const slot = (await rpc("getSlot", [{ commitment: "confirmed" }]));
console.log(JSON.stringify({ rpc: RPC.replace(/api-key=[^&]+/, "api-key=REDACTED"), slot, at: new Date().toISOString(),
  mint_filter: { accounts: rows.length, all_have_mint: rows.every((r) => r.mint === MINT), ms: tMint },
  authority_and_mint_filter: { authority, accounts: got.length, equals_client_side_filter: JSON.stringify(got) === JSON.stringify(expected), ms: tAuth } }, null, 1));
