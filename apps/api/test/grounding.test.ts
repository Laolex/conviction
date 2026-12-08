// G5 stage 1: scenario grounding. Same harness as journey.test.ts (real Devnet read for the snapshot, ephemeral sign-in keys,
// no wallet, no funds, no transaction). Run against a database you own; it creates rooms and rows.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import pg from "pg";
import { build } from "../src/server";
import { config } from "../src/config";
const ORIGIN = config.webOrigin;
let app: Awaited<ReturnType<typeof build>>["app"];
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
let roomId: string, snapId: string;
let thesisA: string, thesisB: string, asm1: string, asm2: string, asmB: string;
let evClaim: string, evSourced: string;
const price = (p: string) => ({ type: "hypothetical_price", price: p });
const trade = { type: "trade", direction: "usdcToYes", amount_in_raw: "1000000" };
const scenarioUrl = () => `/v1/rooms/${roomId}/scenarios`;
const state = async (u: User) => (await get(u, `/v1/rooms/${roomId}/state`)).json();
const revisionOf = async (u: User, revId: string) => {
  for (const s of (await state(u)).scenarios) for (const r of s.revisions) if (r.id === revId) return r;
  throw new Error("revision not in state");
};
beforeAll(async () => {
  ({ app } = await build({ poll: true }));
  A = await signIn(); B = await signIn(); C = await signIn();
  for (const u of [A, B, C]) expect((await post(u, "/v1/me/notices/retention_and_visibility/ack", { version: "1" })).statusCode).toBe(204);
  const marketPda = (await get(A, "/v1/markets")).json().items[0].pda;
  roomId = (await post(A, "/v1/rooms", { client_request_id: crid(), market_pda: marketPda, title: "G5 grounding" })).json().id;
  const inv = (await post(A, `/v1/rooms/${roomId}/invites`, { client_request_id: crid(), max_uses: 1 })).json();
  expect((await post(B, "/v1/invites/accept", { token: inv.url.split("#")[1] })).statusCode).toBe(200);
  snapId = (await post(A, `/v1/rooms/${roomId}/snapshots`, { client_request_id: crid(), label: "S1" })).json().id;
  const ta = (await post(A, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "YES", title: "Underpriced", body: "Reasons.", confidence_bps: 6500, assumptions: [{ text: "Calendar unchanged" }, { text: "Turnout stays high" }] })).json();
  thesisA = ta.thesis_id; [asm1, asm2] = ta.assumption_ids;
  const tb = (await post(B, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "NO", title: "Overpriced", body: "Other reasons.", confidence_bps: 6000, assumptions: [{ text: "Poll is an outlier" }] })).json();
  thesisB = tb.thesis_id; asmB = tb.assumption_ids[0];
  evClaim = (await post(A, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "claim", title: "Hunch", summary: "A feeling" })).json().evidence_id;
  evSourced = (await post(B, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "sourced", title: "Poll", summary: "Aggregate", source_url: "https://example.org/poll", author_stated_retrieved_at: "2026-12-07T10:00:00Z", quoted_content: "Poll shows a 12 point lead." })).json().evidence_id;
});
afterAll(async () => { await app.close(); });
describe("grounded scenarios", () => {
  let groundedRev: string, groundedScenario: string, groundedHash: string, groundedInputHash: string;
  const grounding = () => ({ thesis_id: thesisA, items: [
    { engine_assumption_index: 0, thesis_assumption_id: asm1, evidence_ids: [evSourced, evClaim], rationale: "72% follows from the poll if the calendar holds." },
    { engine_assumption_index: 1, evidence_ids: [evClaim], rationale: "One USDC is a small test trade." },
  ] });
  it("stores a grounding, returns its hash, and shows it on the room state labelled as a claim", async () => {
    const r = await post(A, scenarioUrl(), { client_request_id: crid(), name: "Poll shift", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.72"), trade], grounding: grounding() });
    expect(r.statusCode).toBe(201);
    const j = r.json();
    groundedRev = j.revision.id; groundedScenario = j.scenario.id; groundedHash = j.revision.grounding_hash; groundedInputHash = j.revision.input_hash;
    expect(groundedHash).toMatch(/^[0-9a-f]{64}$/);
    const rev = await revisionOf(B, groundedRev);
    expect(rev.grounding.label).toBe("CLAIM");
    expect(rev.grounding.grounding_hash).toBe(groundedHash);
    expect(rev.grounding.thesis).toMatchObject({ id: thesisA, rev_no: 1, side: "YES" });
    expect(rev.grounding.items.map((i: any) => i.engine_assumption_index)).toEqual([0, 1]);
    expect(rev.grounding.items[0].thesis_assumption.text).toBe("Calendar unchanged");
    expect(rev.grounding.items[0].evidence.map((e: any) => e.id).sort()).toEqual([evSourced, evClaim].sort());
    expect(rev.grounding.flags).toEqual({ cites_retracted_evidence: false, cites_disputed_evidence: false, cites_withdrawn_assumption: false, thesis_retracted: false, open_challenges: 0 });
  });
  it("grounding does not change the engine hashes: the same inputs give the same input_hash and output_hash with or without it", async () => {
    const plain = await post(B, scenarioUrl(), { client_request_id: crid(), name: "Ungrounded twin", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.72"), trade] });
    expect(plain.statusCode).toBe(201);
    expect(plain.json().revision.grounding_hash).toBeNull();
    expect(plain.json().revision.input_hash).toBe(groundedInputHash);
    const rev = await revisionOf(A, plain.json().revision.id);
    expect(rev.grounding).toBeNull();
    expect(rev.simulation.output_hash).toBe((await revisionOf(A, groundedRev)).simulation.output_hash);
  });
  it("lineage verification recomputes the grounding hash", async () => {
    const v = (await get(B, `/v1/verification/scenarios/${groundedScenario}/lineage`)).json();
    expect(v.checks[0].grounding_hash).toBe("pass");
    expect(v.result).toBe("consistent");
  });
  it("rejects groundings that do not hold together", async () => {
    const mk = (g: any, assumptions: any[] = [price("0.6"), trade]) => post(A, scenarioUrl(), { client_request_id: crid(), name: "x", parent: { kind: "snapshot", id: snapId }, assumptions, grounding: g });
    const item = (over: any = {}) => ({ engine_assumption_index: 0, evidence_ids: [evClaim], rationale: "because", ...over });
    expect((await mk({ items: [item({ engine_assumption_index: 2 })] })).statusCode).toBe(400);                      // no such engine assumption
    expect((await mk({ items: [item(), item()] })).statusCode).toBe(400);                                              // index twice
    expect((await mk({ items: [item({ evidence_ids: [] })] })).statusCode).toBe(400);                                 // cites nothing
    expect((await mk({ items: [item({ thesis_assumption_id: asm1 })] })).statusCode).toBe(400);                       // assumption without thesis
    expect((await mk({ thesis_id: thesisA, items: [item({ thesis_assumption_id: asmB })] })).statusCode).toBe(400);   // assumption of another thesis
    expect((await mk({ thesis_id: thesisA, thesis_rev_no: 5, items: [item()] })).statusCode).toBe(400);              // revision that does not exist yet
    expect((await mk({ items: [item({ evidence_ids: [evClaim, evClaim] })] })).statusCode).toBe(400);                // repeated evidence
    expect((await mk({ items: [item({ evidence_ids: [randomUUID()] })] })).statusCode).toBe(404);                    // unknown evidence
    expect((await mk({ items: [item({ rationale: "   " })] })).statusCode).toBe(400);                                 // empty rationale
    expect((await mk({ items: [item(), { ...item(), extra: 1 }] })).statusCode).toBe(400);                            // unknown field
    // An assumption introduced in thesis revision 2 was not part of revision 1.
    const rv = await post(B, `/v1/rooms/${roomId}/theses/${thesisB}/revisions`, { client_request_id: crid(), title: "Overpriced", body: "Other reasons.", confidence_bps: 6000, add_assumptions: [{ text: "Added later" }] });
    expect(rv.statusCode).toBe(201);
    const later = rv.json().assumption_ids[0];
    expect((await mk({ thesis_id: thesisB, thesis_rev_no: 1, items: [item({ thesis_assumption_id: later })] })).statusCode).toBe(400);
    expect((await mk({ thesis_id: thesisB, thesis_rev_no: 2, items: [item({ thesis_assumption_id: later })] })).statusCode).toBe(201);
  });
  it("the scenario is not created when its grounding is invalid (one transaction)", async () => {
    const before = (await state(A)).scenarios.length;
    const r = await post(A, scenarioUrl(), { client_request_id: crid(), name: "never stored", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.6")], grounding: { items: [{ engine_assumption_index: 3, evidence_ids: [evClaim], rationale: "x" }] } });
    expect(r.statusCode).toBe(400);
    expect((await state(A)).scenarios.length).toBe(before);
  });
  it("a challenge can target a grounding; only fitting kinds apply; non-members get 404", async () => {
    const ok = await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "scenario_grounding", target_id: groundedRev, body: "Why 72% and not 65%?" });
    expect(ok.statusCode).toBe(201);
    const wrong = await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "dispute_evidence", target_kind: "scenario_grounding", target_id: groundedRev, body: "no" });
    expect(wrong.statusCode).toBe(400);
    const unknown = await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "scenario_grounding", target_id: randomUUID(), body: "?" });
    expect(unknown.statusCode).toBe(404);
    expect((await post(C, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "scenario_grounding", target_id: groundedRev, body: "?" })).statusCode).toBe(404);
    expect((await revisionOf(A, groundedRev)).grounding.flags.open_challenges).toBe(1);
    expect((await post(B, `/v1/rooms/${roomId}/challenges/${ok.json().challenge_id}/withdraw`, { client_request_id: crid() })).statusCode).toBe(201);
    expect((await revisionOf(A, groundedRev)).grounding.flags.open_challenges).toBe(0);
  });
  it("later disputes, retractions and withdrawals flag the card; the scenario and its hashes do not change", async () => {
    const before = await revisionOf(A, groundedRev);
    // Dispute, then retract, the cited sourced evidence.
    const d = await post(A, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "dispute_evidence", target_kind: "evidence", target_id: evSourced, body: "Outlier." });
    expect(d.statusCode).toBe(201);
    expect((await revisionOf(B, groundedRev)).grounding.flags.cites_disputed_evidence).toBe(true);
    expect((await post(B, `/v1/rooms/${roomId}/evidence/${evSourced}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    let f = (await revisionOf(B, groundedRev)).grounding.flags;
    expect(f.cites_retracted_evidence).toBe(true);
    // A new grounding may not cite retracted evidence.
    const again = await post(A, scenarioUrl(), { client_request_id: crid(), name: "x", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.6")], grounding: { items: [{ engine_assumption_index: 0, evidence_ids: [evSourced], rationale: "x" }] } });
    expect(again.statusCode).toBe(409);
    // Withdraw assumption 2 in thesis revision 2: a grounding on revision 1 stays valid, one on revision 2 is refused.
    const rev2 = await post(A, `/v1/rooms/${roomId}/theses/${thesisA}/revisions`, { client_request_id: crid(), title: "Underpriced", body: "Reasons.", confidence_bps: 6000, withdraw_assumption_ids: [asm2] });
    expect(rev2.statusCode).toBe(201);
    const onRev1 = await post(A, scenarioUrl(), { client_request_id: crid(), name: "old basis", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.6")], grounding: { thesis_id: thesisA, thesis_rev_no: 1, items: [{ engine_assumption_index: 0, thesis_assumption_id: asm2, rationale: "as the thesis stood" }] } });
    expect(onRev1.statusCode).toBe(201);
    expect((await revisionOf(A, onRev1.json().revision.id)).grounding.flags.cites_withdrawn_assumption).toBe(true);
    const onRev2 = await post(A, scenarioUrl(), { client_request_id: crid(), name: "new basis", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.6")], grounding: { thesis_id: thesisA, items: [{ engine_assumption_index: 0, thesis_assumption_id: asm2, rationale: "x" }] } });
    expect(onRev2.statusCode).toBe(400);
    // Nothing about the scenario itself moved.
    const after = await revisionOf(A, groundedRev);
    expect(after.input_hash).toBe(before.input_hash);
    expect(after.simulation.output_hash).toBe(before.simulation.output_hash);
    expect(after.grounding.grounding_hash).toBe(before.grounding.grounding_hash);
    // Retracting the thesis also shows on the card.
    expect((await post(A, `/v1/rooms/${roomId}/theses/${thesisA}/retract`, { client_request_id: crid() })).statusCode).toBe(201);
    f = (await revisionOf(B, groundedRev)).grounding.flags;
    expect(f.thesis_retracted).toBe(true);
    expect((await get(B, `/v1/verification/scenarios/${groundedScenario}/lineage`)).json().result).toBe("consistent");
  });
  it("revisions can carry a grounding, and compare returns it next to each scenario", async () => {
    const fresh = await post(B, scenarioUrl(), { client_request_id: crid(), name: "B's scenario", parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.4")] });
    const rev = await post(B, `${scenarioUrl()}/${fresh.json().scenario.id}/revisions`, { client_request_id: crid(), assumptions: [price("0.4"), trade], grounding: { thesis_id: thesisB, items: [{ engine_assumption_index: 0, thesis_assumption_id: asmB, rationale: "Poll is an outlier, so fade it." }] } });
    expect(rev.statusCode).toBe(201);
    expect(rev.json().revision.rev_no).toBe(2);
    const cmp = (await get(A, `${scenarioUrl()}/compare?ids=${groundedRev},${rev.json().revision.id}`)).json();
    expect(cmp.items[0].grounding.grounding_hash).toBe(groundedHash);
    expect(cmp.items[1].grounding.thesis.id).toBe(thesisB);
  });
  it("rows are insert-only for the application role", async () => {
    const c = new pg.Client({ connectionString: config.appDatabaseUrl() });
    await c.connect();
    try {
      await expect(c.query("UPDATE scenario_groundings SET thesis_id = NULL, thesis_rev_no = NULL WHERE revision_id=$1", [groundedRev])).rejects.toThrow();
      await expect(c.query("DELETE FROM scenario_grounding_items WHERE revision_id=$1", [groundedRev])).rejects.toThrow();
      await expect(c.query("DELETE FROM scenario_grounding_evidence WHERE revision_id=$1", [groundedRev])).rejects.toThrow();
    } finally { await c.end(); }
  });
});
describe("sensitivity sweep (G5 step 2): simulated preview, nothing stored", () => {
  const sweepUrl = () => `/v1/rooms/${roomId}/scenarios/sensitivity`;
  let grounded: string, groundedOnTradeOnly: string, ungrounded: string, groundedStored: any;
  beforeAll(async () => {
    const mk = (u: User, name: string, grounding?: any) => post(u, scenarioUrl(), { client_request_id: crid(), name, parent: { kind: "snapshot", id: snapId }, assumptions: [price("0.72"), trade], ...(grounding ? { grounding } : {}) });
    const g = await mk(A, "swept", { thesis_id: thesisB, items: [{ engine_assumption_index: 0, evidence_ids: [evClaim], rationale: "Price anchored on the hunch." }] });
    expect(g.statusCode).toBe(201);
    grounded = g.json().revision.id;
    groundedOnTradeOnly = (await mk(A, "trade only", { items: [{ engine_assumption_index: 1, evidence_ids: [evClaim], rationale: "Small test trade." }] })).json().revision.id;
    ungrounded = (await mk(A, "plain")).json().revision.id;
    groundedStored = await revisionOf(A, grounded);
  });
  const sweep = (u: User, revision_id: string, band: any = { low: "0.60", high: "0.80", steps: 5 }) => post(u, sweepUrl(), { revision_id, band });
  it("varies only the price: the author's own point reproduces the stored simulation exactly", async () => {
    const r = await sweep(B, grounded);
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.provenance).toMatchObject({ class: "simulated", preview: true, revision_id: grounded });
    expect(j.held_fixed).toEqual([trade]);
    expect(j.varied).toMatchObject({ engine_assumption_index: 0, authors_value: "0.72" });
    const mine = j.points.find((p: any) => p.is_authors_value);
    const stored = groundedStored.simulation.output.trades[0];
    expect(mine.trade.out).toBe(stored.out);
    expect(mine.trade.price_after).toBe(stored.price_after);
    expect(mine.trade.avg_price).toBe(stored.avg_price);
  });
  it("returns the band's grid plus the author's value, ordered, with a plain min/max summary", async () => {
    const j = (await sweep(A, grounded)).json();
    expect(j.points.map((p: any) => p.price)).toEqual(["0.600000000", "0.650000000", "0.700000000", "0.720000000", "0.750000000", "0.800000000"]);
    const after = j.points.map((p: any) => Number(p.trade.price_after));
    for (let i = 1; i < after.length; i++) expect(after[i]).toBeGreaterThanOrEqual(after[i - 1]!); // a higher starting price never ends lower after the same buy
    expect(j.summary.price_after.min).toBe(j.points[0].trade.price_after);
    expect(j.summary.price_after.max).toBe(j.points[j.points.length - 1].trade.price_after);
    const outs = j.points.map((p: any) => BigInt(p.trade.out));
    expect(BigInt(j.summary.out.min)).toBe(outs.reduce((a: bigint, c: bigint) => (a < c ? a : c)));
    expect(j.note).toMatch(/not a forecast/);
  });
  it("is deterministic and writes nothing: no event, no scenario, no simulation", async () => {
    const before = await state(A);
    const one = (await sweep(A, grounded)).json(), two = (await sweep(A, grounded)).json();
    expect(two).toEqual(one);
    const after = await state(A);
    expect(after.as_of_seq).toBe(before.as_of_seq);
    expect(after.scenarios.length).toBe(before.scenarios.length);
    expect(after.room.last_event_hash).toBe(before.room.last_event_hash);
  });
  it("only grounded price inputs can be swept", async () => {
    const a = await sweep(A, ungrounded);
    expect(a.statusCode).toBe(409);
    expect(a.json().code).toBe("not_grounded");
    expect((await sweep(A, groundedOnTradeOnly)).statusCode).toBe(409); // grounded, but not on the price
  });
  it("rejects bad bands and unknown or foreign revisions; non-members get 404", async () => {
    expect((await sweep(A, grounded, { low: "0.80", high: "0.60", steps: 5 })).statusCode).toBe(400);
    expect((await sweep(A, grounded, { low: "0.60", high: "0.60", steps: 5 })).statusCode).toBe(400);
    expect((await sweep(A, grounded, { low: "0.00001", high: "0.5", steps: 5 })).statusCode).toBe(400); // below the program's price bound
    expect((await sweep(A, grounded, { low: "0.6", high: "0.8", steps: 2 })).statusCode).toBe(400);
    expect((await sweep(A, grounded, { low: "0.6", high: "0.8", steps: 22 })).statusCode).toBe(400);
    expect((await sweep(A, grounded, { low: "0.6", high: "0.8", steps: 5, extra: 1 } as any)).statusCode).toBe(400);
    expect((await sweep(A, randomUUID())).statusCode).toBe(404);
    expect((await sweep(C, grounded)).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: sweepUrl(), headers: { origin: ORIGIN }, payload: { revision_id: grounded, band: { low: "0.6", high: "0.8", steps: 5 } } })).statusCode).toBe(401);
  });
  it("flags points where the trade is too large for the float curve model", async () => {
    const big = await post(A, scenarioUrl(), { client_request_id: crid(), name: "huge trade", parent: { kind: "snapshot", id: snapId },
      assumptions: [price("0.5"), { type: "liquidity_scale", factor: "0.01" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "1000000000000" }],
      grounding: { items: [{ engine_assumption_index: 0, evidence_ids: [evClaim], rationale: "x" }] } });
    expect(big.statusCode).toBe(201);
    const j = (await sweep(A, big.json().revision.id)).json();
    expect(j.summary.points_outside_modeled_range).toBeGreaterThan(0);
    expect(j.points.every((p: any) => typeof p.outside_modeled_range === "boolean")).toBe(true);
  });
});
