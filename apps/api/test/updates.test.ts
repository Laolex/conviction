// G5 steps 3 and 4: stated-likelihood updates and the outcome scorecard. Same harness as journey.test.ts (real Devnet read for the
// market list, ephemeral sign-in keys, no wallet, no funds, no transaction). Run against a database you own.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import pg from "pg";
import { decodeMarket } from "@conviction/pmamm";
import { build } from "../src/server";
import { config } from "../src/config";
import { upsert } from "../src/markets";
const ORIGIN = config.webOrigin;
let app: Awaited<ReturnType<typeof build>>["app"];
let db: Awaited<ReturnType<typeof build>>["db"];
interface User { address: string; cookie: string; csrf: string }
async function signIn(): Promise<User> {
  const kp = nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const n = await app.inject({ method: "POST", url: "/v1/auth/nonce", headers: { origin: ORIGIN }, payload: { address } });
  const { nonce, message } = n.json();
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)).toString("base64");
  const v = await app.inject({ method: "POST", url: "/v1/auth/verify", headers: { origin: ORIGIN }, payload: { address, nonce, signature } });
  expect(v.statusCode).toBe(200);
  return { address, cookie: String(v.headers["set-cookie"]).split(";")[0]!, csrf: v.json().csrf_token };
}
const H = (u: User) => ({ origin: ORIGIN, cookie: u.cookie, "x-conviction-csrf": u.csrf });
const post = (u: User, url: string, payload: unknown) => app.inject({ method: "POST", url, headers: H(u), payload: payload as any });
const get = (u: User, url: string) => app.inject({ method: "GET", url, headers: { cookie: u.cookie } });
const crid = () => randomUUID();
let A: User, B: User, C: User;
let markets: any[];
async function newRoom(owner: User, member: User | null, marketPda: string, title: string): Promise<string> {
  const id = (await post(owner, "/v1/rooms", { client_request_id: crid(), market_pda: marketPda, title })).json().id as string;
  if (member) {
    const inv = (await post(owner, `/v1/rooms/${id}/invites`, { client_request_id: crid(), max_uses: 1 })).json();
    expect((await post(member, "/v1/invites/accept", { token: inv.url.split("#")[1] })).statusCode).toBe(200);
  }
  return id;
}
beforeAll(async () => {
  ({ app, db } = await build({ poll: true }));
  A = await signIn(); B = await signIn(); C = await signIn();
  for (const u of [A, B, C]) expect((await post(u, "/v1/me/notices/retention_and_visibility/ack", { version: "1" })).statusCode).toBe(204);
  markets = (await get(A, "/v1/markets")).json().items;
  expect(markets.length).toBeGreaterThanOrEqual(5);
});
afterAll(async () => { await app.close(); });
// ====================================================================== step 3
describe("stated-likelihood updates (G5 step 3)", () => {
  let roomId: string, thesisYes: string, thesisNo: string, e1: string, e2: string, e3: string;
  const state = async (u: User) => (await get(u, `/v1/rooms/${roomId}/state`)).json();
  const url = (p = "") => `/v1/rooms/${roomId}/stated-updates${p}`;
  const items = (...xs: Array<[string, string]>) => xs.map(([evidence_id, lr]) => ({ evidence_id, lr, rationale: `why ${lr}` }));
  beforeAll(async () => {
    roomId = await newRoom(A, B, markets[0].pda, "G5 stated updates");
    thesisYes = (await post(A, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "YES", title: "Underpriced", body: "Reasons.", confidence_bps: 6500 })).json().thesis_id;
    thesisNo = (await post(B, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "NO", title: "Overpriced", body: "Other.", confidence_bps: 6000 })).json().thesis_id;
    const claim = async (u: User, t: string) => (await post(u, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "claim", title: t, summary: "s" })).json().evidence_id as string;
    e1 = await claim(A, "one"); e2 = await claim(B, "two"); e3 = await claim(A, "three");
  });
  it("preview does the arithmetic on the stated numbers and writes nothing", async () => {
    const before = await state(A);
    const r = await post(B, url("/preview"), { thesis_id: thesisYes, items: [{ evidence_id: e1, lr: "4" }] });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.preview).toBe(true); expect(j.label).toBe("CLAIM"); expect(j.method).toBe("stated-lr-v1");
    expect(j.prior.yes).toBe("0.650000");
    expect(j.steps).toEqual([{ evidence_id: e1, lr: "4.0000", posterior_yes: "0.881356" }]); // 0.65 / 0.35 x 4 = 7.428571 odds
    expect(j.posterior.yes).toBe("0.881356");
    expect(j.disclosures).toEqual(expect.arrayContaining(["likelihood_ratios_multiplied_assuming_independence", "not_a_market_probability", "not_calibrated", "stated_inputs_are_claims"]));
    expect(j.note).toMatch(/not an estimate of the market/);
    const after = await state(A);
    expect(after.as_of_seq).toBe(before.as_of_seq); expect(after.stated_updates).toEqual([]);
  });
  it("a NO thesis starts from the complement of its stated confidence", async () => {
    const j = (await post(A, url("/preview"), { thesis_id: thesisNo, items: [{ evidence_id: e1, lr: "1" }] })).json();
    expect(j.prior.yes).toBe("0.400000"); expect(j.posterior.yes).toBe("0.400000");
    expect(j.prior.from).toMatch(/complement/);
  });
  it("records an update with its hash; the room state shows it as a CLAIM whose stored hash and posterior recompute", async () => {
    const body = { thesis_id: thesisYes, items: items([e1, "2"], [e2, "0.5"], [e3, "3"]) };
    const cr = crid();
    const r = await post(A, url(), { client_request_id: cr, ...body });
    expect(r.statusCode).toBe(201);
    const j = r.json();
    expect(j.update_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(j.steps.map((s: any) => s.posterior_yes)).toEqual(["0.787879", "0.650000", "0.847826"]);
    const replay = await post(A, url(), { client_request_id: cr, ...body });
    expect(replay.statusCode).toBe(200); expect(replay.headers["idempotent-replay"]).toBe("true");
    expect((await state(B)).stated_updates.length).toBe(1);
    const u = (await state(B)).stated_updates[0];
    expect(u).toMatchObject({ id: j.update_id, update_hash: j.update_hash, integrity: "consistent", label: "CLAIM", author_wallet: A.address });
    expect(u.posterior.yes).toBe("0.847826");
    expect(u.items.map((i: any) => i.lr)).toEqual(["2.0000", "0.5000", "3.0000"]);
    expect(u.thesis).toMatchObject({ id: thesisYes, rev_no: 1, side: "YES", confidence_bps: 6500 });
    expect(u.flags).toEqual({ cites_retracted_evidence: false, cites_disputed_evidence: false, thesis_retracted: false, open_challenges: 0 });
  });
  it("the same inputs given in another order record the same hash and posterior", async () => {
    const a = (await post(B, url(), { client_request_id: crid(), thesis_id: thesisNo, items: items([e1, "2"], [e2, "5"]) })).json();
    const b = (await post(B, url(), { client_request_id: crid(), thesis_id: thesisNo, items: items([e2, "5"], [e1, "2"]) })).json();
    expect(b.update_hash).toBe(a.update_hash); expect(b.posterior.yes).toBe(a.posterior.yes);
  });
  it("rejects inputs that are not valid claims, with nothing recorded", async () => {
    const before = (await state(A)).stated_updates.length;
    const rec = (extra: any) => post(A, url(), { client_request_id: crid(), thesis_id: thesisYes, items: items([e1, "2"]), ...extra });
    const bad = async (p: Promise<any>, code: number) => expect((await p).statusCode).toBe(code);
    await bad(rec({ items: items([e1, "0"]) }), 400);
    await bad(rec({ items: items([e1, "0.009"]) }), 400);
    await bad(rec({ items: items([e1, "100.5"]) }), 400);
    await bad(rec({ items: items([e1, "1.23456"]) }), 400);
    await bad(rec({ items: items([e1, "1e1"]) }), 400);
    await bad(rec({ items: items([e1, "2"], [e1, "3"]) }), 400);                                  // same evidence twice
    await bad(rec({ items: [] }), 400);
    await bad(rec({ items: Array.from({ length: 11 }, (_, i) => ({ evidence_id: randomUUID(), lr: "2", rationale: `r${i}` })) }), 400);
    await bad(rec({ items: [{ evidence_id: e1, lr: "2" }] }), 400);                              // a recorded claim needs its reason
    await bad(rec({ items: [{ evidence_id: e1, lr: "2", rationale: "x", extra: 1 }] }), 400);
    await bad(rec({ thesis_rev_no: 9 }), 400);
    await bad(rec({ extra: true }), 400);
    await bad(rec({ items: items([randomUUID(), "2"]) }), 404);
    await bad(rec({ thesis_id: randomUUID() }), 404);
    await bad(post(C, url(), { client_request_id: crid(), thesis_id: thesisYes, items: items([e1, "2"]) }), 404);            // not a member
    await bad(post(C, url("/preview"), { thesis_id: thesisYes, items: [{ evidence_id: e1, lr: "2" }] }), 404);
    expect((await app.inject({ method: "POST", url: url("/preview"), headers: { origin: ORIGIN }, payload: { thesis_id: thesisYes, items: [{ evidence_id: e1, lr: "2" }] } })).statusCode).toBe(401);
    expect((await post(A, url("/preview"), { thesis_id: thesisYes, items: [{ evidence_id: e1, lr: "1e1" }] })).statusCode).toBe(400);
    expect((await state(A)).stated_updates.length).toBe(before);
    // The preview does not require the reason; recording does.
    expect((await post(A, url("/preview"), { thesis_id: thesisYes, items: [{ evidence_id: e1, lr: "2" }] })).statusCode).toBe(200);
  });
  it("a challenge can target an update; only fitting kinds apply; non-members get 404", async () => {
    const up = (await state(A)).stated_updates[0].id;
    const ok = await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "stated_update", target_id: up, body: "Why 3 for the third item?" });
    expect(ok.statusCode).toBe(201);
    expect((await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "dispute_evidence", target_kind: "stated_update", target_id: up, body: "no" })).statusCode).toBe(400);
    expect((await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "stated_update", target_id: randomUUID(), body: "?" })).statusCode).toBe(404);
    expect((await post(C, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "stated_update", target_id: up, body: "?" })).statusCode).toBe(404);
    expect((await state(A)).stated_updates.find((u: any) => u.id === up).flags.open_challenges).toBe(1);
  });
  it("later disputes and retractions flag the update; its numbers, hash and integrity do not change", async () => {
    const before = (await state(A)).stated_updates[0];
    expect((await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "dispute_evidence", target_kind: "evidence", target_id: e1, body: "Doubtful." })).statusCode).toBe(201);
    expect((await state(B)).stated_updates[0].flags.cites_disputed_evidence).toBe(true);
    expect((await post(A, `/v1/rooms/${roomId}/evidence/${e1}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    expect((await post(A, `/v1/rooms/${roomId}/evidence/${e3}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    const retractedUse = await post(A, url(), { client_request_id: crid(), thesis_id: thesisYes, items: items([e3, "2"]) });
    expect(retractedUse.statusCode).toBe(409);
    expect((await post(A, `/v1/rooms/${roomId}/theses/${thesisYes}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    expect((await post(A, url(), { client_request_id: crid(), thesis_id: thesisYes, items: items([e2, "2"]) })).statusCode).toBe(409); // retracted thesis
    const after = (await state(B)).stated_updates[0];
    expect(after.flags).toMatchObject({ cites_retracted_evidence: true, thesis_retracted: true });
    expect(after.update_hash).toBe(before.update_hash); expect(after.posterior).toEqual(before.posterior); expect(after.integrity).toBe("consistent");
  });
  it("rows are insert-only for the application role", async () => {
    const c = new pg.Client({ connectionString: config.appDatabaseUrl() });
    await c.connect();
    try {
      await expect(c.query("UPDATE stated_updates SET posterior_yes_micro = 1")).rejects.toThrow();
      await expect(c.query("DELETE FROM stated_update_items")).rejects.toThrow();
    } finally { await c.end(); }
  });
});
// ====================================================================== step 4
describe("outcome scorecard (G5 step 4)", () => {
  const record = (marketPda: string, side: 1 | 2) => db.query("INSERT INTO market_resolutions(market_pda, winning_side, observed_slot, rpc_label, commitment) VALUES ($1,$2,1,'test','confirmed')", [marketPda, side]);
  const card = async (u: User, roomId: string) => (await get(u, `/v1/rooms/${roomId}/scorecard`)).json();
  let roomYesWins: string;
  it("before resolution there is nothing to score", async () => {
    roomYesWins = await newRoom(A, B, markets[1].pda, "scorecard YES wins");
    const j = await card(A, roomYesWins);
    expect(j.status).toBe("not_resolved"); expect(j.resolution).toBeNull(); expect(j.theses).toEqual([]);
    expect(j.limits.join(" ")).toMatch(/one data point/i);
  });
  it("scores the confidence stated before the resolution was first observed, per thesis, exactly", async () => {
    const th = async (u: User, side: string, c: number, title: string) => (await post(u, `/v1/rooms/${roomYesWins}/theses`, { client_request_id: crid(), side, title, body: "b", confidence_bps: c })).json().thesis_id as string;
    const tYes = await th(A, "YES", 7000, "yes thesis"), tNo = await th(B, "NO", 6000, "no thesis"), tGone = await th(A, "YES", 8000, "withdrawn early");
    expect((await post(A, `/v1/rooms/${roomYesWins}/theses/${tYes}/revisions`, { client_request_id: crid(), title: "yes thesis", body: "b", confidence_bps: 9000 })).statusCode).toBe(201);
    expect((await post(A, `/v1/rooms/${roomYesWins}/theses/${tGone}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    await record(markets[1].pda, 1); // YES wins; observed now
    // A participant who sees the answer revises and adds a thesis. Neither can change what is scored.
    expect((await post(A, `/v1/rooms/${roomYesWins}/theses/${tYes}/revisions`, { client_request_id: crid(), title: "yes thesis", body: "b", confidence_bps: 9900 })).statusCode).toBe(201);
    const tLate = await th(B, "YES", 9900, "created after the answer");
    const j = await card(B, roomYesWins);
    expect(j.status).toBe("resolved");
    expect(j.resolution).toMatchObject({ outcome: "YES", observed_slot: "1", rpc_label: "test", provenance: { class: "observed" } });
    expect(j.resolution.provenance.note).toMatch(/not verified/);
    expect(j.provenance_note).toMatch(/does not verify/);
    expect(j.theses.map((t: any) => t.thesis_id)).toEqual([tYes, tNo, tGone, tLate]); // creation order, not ranked by score
    const [y, n, gone, late] = j.theses;
    expect(y).toMatchObject({ scored: true, rev_no: 2, confidence_bps: 9000, thesis_won: true, brier: "0.01000000", reference_brier_at_50_percent: "0.25000000", revised_after_resolution_observed: true });
    expect(n).toMatchObject({ scored: true, rev_no: 1, confidence_bps: 6000, thesis_won: false, brier: "0.36000000", revised_after_resolution_observed: false });
    expect(gone).toMatchObject({ scored: false, reason: "retracted_before_resolution_observed" });
    expect(late).toMatchObject({ scored: false, reason: "created_after_resolution_observed" });
    expect(JSON.stringify({ ...j, limits: undefined })).not.toMatch(/rank|leaderboard|best forecaster/i); // only the disclaimer text may use the word
    expect(Object.keys(j)).not.toContain("authors"); // no per-person aggregate
  });
  it("a NO outcome scores the other way round", async () => {
    const room = await newRoom(A, B, markets[2].pda, "scorecard NO wins");
    const tYes = (await post(A, `/v1/rooms/${room}/theses`, { client_request_id: crid(), side: "YES", title: "y", body: "b", confidence_bps: 7000 })).json().thesis_id;
    const tNo = (await post(B, `/v1/rooms/${room}/theses`, { client_request_id: crid(), side: "NO", title: "n", body: "b", confidence_bps: 100 })).json().thesis_id;
    await record(markets[2].pda, 2);
    const j = await card(A, room);
    expect(j.resolution.outcome).toBe("NO");
    expect(j.theses.find((t: any) => t.thesis_id === tYes)).toMatchObject({ thesis_won: false, brier: "0.49000000" });
    expect(j.theses.find((t: any) => t.thesis_id === tNo)).toMatchObject({ thesis_won: true, brier: "0.98010000" }); // 1% confidence in a winning side is a bad forecast
  });
  it("only members can read it", async () => {
    expect((await get(C, `/v1/rooms/${roomYesWins}/scorecard`)).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/rooms/${roomYesWins}/scorecard` })).statusCode).toBe(401);
  });
  it("the poller records the first sighting of a resolved market once and never rewrites it", async () => {
    const pda: string = markets[3].pda;
    const row = (await db.query("SELECT raw_account, slot::text FROM market_cache WHERE market_pda=$1", [pda])).rows[0];
    const raw = Buffer.from(row.raw_account);
    const m = decodeMarket(new Uint8Array(raw));
    expect(m.resolved).toBe(false);
    const room = await newRoom(A, null, pda, "resolved, observed by the poller"); // rooms cannot be opened on a resolved market, so create it first
    await upsert(db, pda, Number(row.slot) + 1, raw, m, "test");
    expect((await db.query("SELECT count(*)::int AS n FROM market_resolutions WHERE market_pda=$1", [pda])).rows[0].n).toBe(0); // unresolved: nothing recorded
    await upsert(db, pda, Number(row.slot) + 2, raw, { ...m, resolved: true, winningSide: 1 }, "test-a");
    await upsert(db, pda, Number(row.slot) + 3, raw, { ...m, resolved: true, winningSide: 2 }, "test-b"); // a later, different reading
    const r = (await db.query("SELECT winning_side, observed_slot::text AS slot, rpc_label FROM market_resolutions WHERE market_pda=$1", [pda])).rows;
    expect(r).toEqual([{ winning_side: 1, slot: String(Number(row.slot) + 2), rpc_label: "test-a" }]);
    expect((await card(A, room)).status).toBe("resolved");
  });
  it("a cache that says resolved without a recorded observation is reported as such, not scored", async () => {
    const pda: string = markets[4].pda;
    const room = await newRoom(A, null, pda, "cache only");
    await db.query("UPDATE market_cache SET resolved=true, winning_side=1 WHERE market_pda=$1", [pda]);
    const j = await card(A, room);
    expect(j.status).toBe("resolved_not_yet_recorded"); expect(j.theses).toEqual([]);
  });
  it("resolution rows are insert-only", async () => {
    const c = new pg.Client({ connectionString: config.appDatabaseUrl() });
    await c.connect();
    try {
      await expect(c.query("UPDATE market_resolutions SET winning_side = 2")).rejects.toThrow();
      await expect(c.query("DELETE FROM market_resolutions")).rejects.toThrow();
    } finally { await c.end(); }
  });
});
