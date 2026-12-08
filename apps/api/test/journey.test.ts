// End-to-end API test of the two-participant research journey (PRD section 5, steps 1 to 10 and 13).
// Uses ephemeral in-memory test keypairs to sign the SIGN-IN message only. No wallet, no funds, no transaction.
// Reads real Devnet market state through the configured RPC providers (read-only).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import pg from "pg";
import { build } from "../src/server";
import { config } from "../src/config";

const ORIGIN = config.webOrigin;
let app: Awaited<ReturnType<typeof build>>["app"];

interface User { kp: nacl.SignKeyPair; address: string; cookie: string; csrf: string }

async function signIn(): Promise<User> {
  const kp = nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const n = await app.inject({ method: "POST", url: "/v1/auth/nonce", headers: { origin: ORIGIN }, payload: { address } });
  expect(n.statusCode).toBe(200);
  const { nonce, message } = n.json();
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)).toString("base64");
  const v = await app.inject({ method: "POST", url: "/v1/auth/verify", headers: { origin: ORIGIN }, payload: { address, nonce, signature } });
  expect(v.statusCode).toBe(200);
  const setCookie = String(v.headers["set-cookie"]);
  expect(setCookie).toContain("__Host-cv_session=");
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/Secure/i);
  expect(setCookie).toMatch(/SameSite=Lax/i);
  expect(setCookie).not.toMatch(/Domain=/i);
  const cookie = setCookie.split(";")[0]!;
  return { kp, address, cookie, csrf: v.json().csrf_token };
}

const H = (u: User) => ({ origin: ORIGIN, cookie: u.cookie, "x-conviction-csrf": u.csrf });
const post = (u: User, url: string, payload: unknown) => app.inject({ method: "POST", url, headers: H(u), payload: payload as any });
const get = (u: User, url: string) => app.inject({ method: "GET", url, headers: { cookie: u.cookie } });
const crid = () => randomUUID();

let A: User, B: User, C: User;
let marketPda: string, roomId: string, snapId: string;

beforeAll(async () => {
  ({ app } = await build({ poll: true }));
  A = await signIn(); B = await signIn(); C = await signIn();
});
afterAll(async () => { await app.close(); });

describe("auth", () => {
  it("a consumed nonce cannot be reused; wrong signature fails; CSRF and Origin are enforced", async () => {
    const kp = nacl.sign.keyPair(); const address = bs58.encode(kp.publicKey);
    const { nonce, message } = (await app.inject({ method: "POST", url: "/v1/auth/nonce", headers: { origin: ORIGIN }, payload: { address } })).json();
    const sig = Buffer.from(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)).toString("base64");
    const bad = Buffer.from(nacl.sign.detached(new TextEncoder().encode(message + "x"), kp.secretKey)).toString("base64");
    expect((await app.inject({ method: "POST", url: "/v1/auth/verify", headers: { origin: ORIGIN }, payload: { address, nonce, signature: bad } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/v1/auth/verify", headers: { origin: ORIGIN }, payload: { address, nonce, signature: sig } })).statusCode).toBe(200);
    const again = await app.inject({ method: "POST", url: "/v1/auth/verify", headers: { origin: ORIGIN }, payload: { address, nonce, signature: sig } });
    expect(again.statusCode).toBe(401);
    expect(again.json().code).toBe("nonce_invalid");
    expect((await app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address } })).statusCode).toBe(403); // no Origin
    expect((await app.inject({ method: "POST", url: "/v1/auth/nonce", headers: { origin: "https://evil.example" }, payload: { address } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/v1/me/notices/retention_and_visibility/ack", headers: { origin: ORIGIN, cookie: A.cookie }, payload: { version: "1" } })).statusCode).toBe(403); // no CSRF token
    expect((await app.inject({ method: "POST", url: "/v1/me/notices/retention_and_visibility/ack", headers: { origin: ORIGIN, cookie: A.cookie, "x-conviction-csrf": "1" }, payload: { version: "1" } })).statusCode).toBe(403); // static header
    expect((await app.inject({ method: "POST", url: "/v1/me/notices/retention_and_visibility/ack", headers: { origin: ORIGIN, cookie: A.cookie, "x-conviction-csrf": B.csrf }, payload: { version: "1" } })).statusCode).toBe(403); // another session's token
  });
});

describe("two-participant research journey", () => {
  it("1-2. discovers real curated Devnet markets with source, slot and retrieval time", async () => {
    const r = await get(A, "/v1/markets");
    expect(r.statusCode).toBe(200);
    const items = r.json().items;
    expect(items.length).toBeGreaterThan(0);
    const m = items[0];
    expect(m.trust.resolution_control).toBe("market_authority_only");
    expect(m.trust.resolution_verified).toBe(false);
    expect(m.state.provenance.class).toBe("observed");
    expect(m.state.provenance.slot).toMatch(/^\d+$/);
    expect(m).not.toHaveProperty("description");
    marketPda = m.pda;
  });

  it("3. room creation requires the retention notice; then A creates a room", async () => {
    const noNotice = await post(A, "/v1/rooms", { client_request_id: crid(), market_pda: marketPda, title: "Is the market right?" });
    expect(noNotice.statusCode).toBe(409);
    expect(noNotice.json().code).toBe("notice_required");
    for (const u of [A, B, C]) expect((await post(u, "/v1/me/notices/retention_and_visibility/ack", { version: "1" })).statusCode).toBe(204);
    const r = await post(A, "/v1/rooms", { client_request_id: crid(), market_pda: marketPda, title: "Is the market right?" });
    expect(r.statusCode).toBe(201);
    roomId = r.json().id;
  });

  it("4. A invites B; the invite is single-use; non-members see 404", async () => {
    expect((await get(B, `/v1/rooms/${roomId}/state`)).statusCode).toBe(404);
    const inv = await post(A, `/v1/rooms/${roomId}/invites`, { client_request_id: crid(), max_uses: 1 });
    expect(inv.statusCode).toBe(201);
    const url: string = inv.json().url;
    expect(url).toMatch(/\/invite#/);
    const token = url.split("#")[1]!;
    expect((await post(B, "/v1/invites/accept", { token })).statusCode).toBe(200);
    expect((await post(C, "/v1/invites/accept", { token })).statusCode).toBe(404); // used up
    expect((await get(C, `/v1/rooms/${roomId}/state`)).statusCode).toBe(404);
  });

  let thesisA: string, thesisB: string, assumptionA: string;
  it("5-6. A submits YES and B submits NO; both see both", async () => {
    const a = await post(A, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "YES", title: "Underpriced", body: "Name recognition.", confidence_bps: 6500, assumptions: [{ text: "Calendar unchanged" }] });
    expect(a.statusCode).toBe(201);
    thesisA = a.json().thesis_id; assumptionA = a.json().assumption_ids[0];
    const b = await post(B, `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: "NO", title: "Overpriced", body: "Field is wide.", confidence_bps: 7000, assumptions: [] });
    expect(b.statusCode).toBe(201);
    thesisB = b.json().thesis_id;
    for (const u of [A, B]) {
      const st = (await get(u, `/v1/rooms/${roomId}/state`)).json();
      expect(st.theses.map((t: any) => t.side).sort()).toEqual(["NO", "YES"]);
    }
  });

  it("idempotency: replaying a client_request_id returns the original and creates no new event", async () => {
    const id = crid();
    const body = { client_request_id: id, side: "YES", title: "Dup", body: "x", confidence_bps: 5000, assumptions: [] };
    const first = await post(A, `/v1/rooms/${roomId}/theses`, body);
    const second = await post(A, `/v1/rooms/${roomId}/theses`, body);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.headers["idempotent-replay"]).toBe("true");
    expect(second.json().thesis_id).toBe(first.json().thesis_id);
    expect(second.json().seq).toBe(first.json().seq);
    const conflict = await post(A, `/v1/rooms/${roomId}/theses`, { ...body, title: "Different" });
    expect(conflict.statusCode).toBe(409);
  });

  it("authorship: B cannot revise or retract A's thesis", async () => {
    const r = await post(B, `/v1/rooms/${roomId}/theses/${thesisA}/revisions`, { client_request_id: crid(), title: "x", body: "y", confidence_bps: 5000 });
    expect(r.statusCode).toBe(403);
    expect((await post(B, `/v1/rooms/${roomId}/theses/${thesisA}/retract`, { client_request_id: crid() })).statusCode).toBe(403);
  });

  it("8. a common snapshot is captured fresh from RPC, hashed, and corroborated on identity fields", async () => {
    const r = await post(A, `/v1/rooms/${roomId}/snapshots`, { client_request_id: crid(), label: "S1" });
    expect(r.statusCode).toBe(201);
    const s = r.json();
    snapId = s.id;
    expect(s.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(["two_provider", "single_source"]).toContain(s.corroboration);
    expect(s.assurance.authenticity).toBe("not_established_for_volatile_fields");
    const raw = (await get(B, `/v1/snapshots/${snapId}/raw`)).json();
    expect(Buffer.from(raw.raw_account_b64, "base64").length).toBe(443);
  });

  let evidenceSourced: string;
  it("7. evidence of all three classes, server-computed source hash, and a linked contradiction", async () => {
    const o = await post(A, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "observed", title: "Price at S1", summary: "From snapshot", snapshot_id: snapId, observed_field: "probability_yes" });
    expect(o.statusCode).toBe(201);
    const quoted = "Poll shows a 12 point lead.";
    const s = await post(B, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "sourced", title: "Poll", summary: "Aggregate", source_url: "https://example.org/poll", author_stated_retrieved_at: "2026-12-07T10:00:00Z", quoted_content: quoted });
    expect(s.statusCode).toBe(201);
    evidenceSourced = s.json().evidence_id;
    const { createHash } = await import("node:crypto");
    expect(s.json().source_content_sha256).toBe(createHash("sha256").update(quoted.normalize("NFC")).digest("hex"));
    const supplied = await post(B, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "sourced", title: "x", summary: "y", source_url: "https://example.org", author_stated_retrieved_at: "2026-12-07T10:00:00Z", quoted_content: "a", source_content_sha256: "00".repeat(32) });
    expect(supplied.statusCode).toBe(400); // author-supplied hash rejected
    expect((await post(B, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "sourced", title: "x", summary: "y", source_url: "http://10.0.0.1/a", author_stated_retrieved_at: "2026-12-07T10:00:00Z", quoted_content: "a" })).statusCode).toBe(400);
    expect((await post(B, `/v1/rooms/${roomId}/evidence`, { client_request_id: crid(), kind: "claim", title: "Hunch", summary: "Just a feeling" })).statusCode).toBe(201);
    expect((await post(B, `/v1/rooms/${roomId}/theses/${thesisB}/evidence`, { client_request_id: crid(), evidence_id: evidenceSourced, stance: "supports" })).statusCode).toBe(201);
  });

  it("challenges: B challenges A's assumption, A responds, dispute is derived and only its author can close it", async () => {
    const ch = await post(B, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "challenge_assumption", target_kind: "assumption", target_id: assumptionA, body: "Calendar moved." });
    expect(ch.statusCode).toBe(201);
    expect((await post(A, `/v1/rooms/${roomId}/challenges/${ch.json().challenge_id}/responses`, { client_request_id: crid(), body: "Only two states." })).statusCode).toBe(201);
    const d = await post(A, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "dispute_evidence", target_kind: "evidence", target_id: evidenceSourced, body: "Outlier poll." });
    expect(d.statusCode).toBe(201);
    let st = (await get(B, `/v1/rooms/${roomId}/state`)).json();
    expect(st.evidence.find((e: any) => e.id === evidenceSourced).disputed).toBe(true);
    expect((await post(B, `/v1/rooms/${roomId}/challenges/${d.json().challenge_id}/close`, { client_request_id: crid() })).statusCode).toBe(403);
    expect((await post(A, `/v1/rooms/${roomId}/challenges/${d.json().challenge_id}/close`, { client_request_id: crid() })).statusCode).toBe(201);
    st = (await get(B, `/v1/rooms/${roomId}/state`)).json();
    expect(st.evidence.find((e: any) => e.id === evidenceSourced).disputed).toBe(false);
    expect((await post(A, `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "challenge_assumption", target_kind: "thesis", target_id: thesisB, body: "x" })).statusCode).toBe(400);
  });

  let revA: string, revB: string, scA: string;
  it("9-10. competing forks from one snapshot are independent, deterministic and comparable", async () => {
    const fa = await post(A, `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: "Poll shift to 72%", parent: { kind: "snapshot", id: snapId },
      assumptions: [{ type: "hypothetical_price", price: "0.72" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "1000000" }] });
    expect(fa.statusCode).toBe(201);
    const fb = await post(B, `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: "Thin liquidity", parent: { kind: "snapshot", id: snapId },
      assumptions: [{ type: "liquidity_scale", factor: "0.5" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "1000000" }] });
    expect(fb.statusCode).toBe(201);
    revA = fa.json().revision.id; revB = fb.json().revision.id; scA = fa.json().scenario.id;
    expect(fa.json().simulation.output.hypothetical_state.class).toBe("hypothetical");
    expect(fa.json().simulation.output.state_at_as_of.class).toBe("observed_rescaled");
    // B revising A's scenario is refused; B can fork it.
    expect((await post(B, `/v1/rooms/${roomId}/scenarios/${scA}/revisions`, { client_request_id: crid(), assumptions: [] })).statusCode).toBe(403);
    const fork = await post(B, `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: "Fork of A", parent: { kind: "scenario_revision", id: revA },
      assumptions: [{ type: "hypothetical_price", price: "0.60" }] });
    expect(fork.statusCode).toBe(201);
    // A revises its own scenario; B's scenario output is unchanged.
    const beforeB = fb.json().simulation.output_hash;
    expect((await post(A, `/v1/rooms/${roomId}/scenarios/${scA}/revisions`, { client_request_id: crid(), assumptions: [{ type: "hypothetical_price", price: "0.80" }] })).statusCode).toBe(201);
    const st = (await get(A, `/v1/rooms/${roomId}/state`)).json();
    const bRow = st.scenarios.find((s: any) => s.revisions[0].id === revB);
    expect(bRow.revisions[0].simulation.output_hash).toBe(beforeB);
    // Multi-trade is refused in V1.
    const multi = await post(A, `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: "x", parent: { kind: "snapshot", id: snapId },
      assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "1000" }, { type: "trade", direction: "usdcToNo", amount_in_raw: "1000" }] });
    expect(multi.statusCode).toBe(422);
    const cmp = await get(B, `/v1/rooms/${roomId}/scenarios/compare?ids=${revA},${revB}`);
    expect(cmp.statusCode).toBe(200);
    expect(cmp.json().all_same_snapshot).toBe(true);
    expect(cmp.json().deltas[0].output_diff.length).toBeGreaterThan(0);
  });

  it("curve preview: monotonic price impact from the snapshot, hypothetical curve starts at its price, members only", async () => {
    const r = await post(A, `/v1/rooms/${roomId}/scenarios/curve`, { snapshot_id: snapId, max_amount_raw: "5000000", points: 12, hypothetical: [{ type: "hypothetical_price", price: "0.60" }] });
    expect(r.statusCode).toBe(200);
    const c = r.json();
    expect(c.provenance.class).toBe("simulated");
    expect(c.provenance.preview).toBe(true);
    const after = c.observed.map((p: any) => Number(p.price_after));
    for (let i = 1; i < after.length; i++) expect(after[i]).toBeGreaterThanOrEqual(after[i - 1]);
    expect(Number(c.hypothetical[0].price_before)).toBeCloseTo(0.6, 6);
    expect(c.decay.length).toBe(41);
    expect(Number(c.decay[0].l_eff)).toBeGreaterThan(Number(c.decay[40].l_eff));
    expect((await post(C, `/v1/rooms/${roomId}/scenarios/curve`, { snapshot_id: snapId })).statusCode).toBe(404);
    const st = (await get(A, `/v1/rooms/${roomId}/state`)).json();
    expect(Number(st.snapshots[0].probability_yes)).toBeGreaterThan(0);
  });

  it("13. verification: snapshot integrity, market identity, scenario lineage and event chain", async () => {
    const v = (await get(B, `/v1/verification/snapshots/${snapId}`)).json();
    expect(v.integrity.result).toBe("consistent");
    expect(["identity_match", "unavailable"]).toContain(v.identity.result);
    expect(v.authenticity.status).toBe("not_established_for_volatile_fields");
    const l = (await get(B, `/v1/verification/scenarios/${scA}/lineage`)).json();
    expect(l.result).toBe("consistent");
    expect(l.chain[0].kind).toBe("snapshot");
    const ch = (await get(A, `/v1/verification/rooms/${roomId}/chain`)).json();
    expect(ch.ok).toBe(true);
    expect(ch.events).toBeGreaterThan(10);
  });

  it("history persists and is ordered; events cannot be edited in the database", async () => {
    const ev = (await get(B, `/v1/rooms/${roomId}/events?after_seq=0`)).json().items;
    const seqs = ev.map((e: any) => Number(e.seq));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs[0]).toBe(1);
    const c = new pg.Client({ connectionString: config.appDatabaseUrl() });
    await c.connect();
    try {
      await expect(c.query("UPDATE room_events SET type='x' WHERE room_id=$1", [roomId])).rejects.toThrow();
      await expect(c.query("DELETE FROM market_snapshots WHERE id=$1", [snapId])).rejects.toThrow();
      await expect(c.query("UPDATE market_snapshots SET label='x' WHERE id=$1", [snapId])).rejects.toThrow();
      await expect(c.query("UPDATE thesis_revisions SET title='x' WHERE thesis_id=$1", [thesisA])).rejects.toThrow();
      await expect(c.query("INSERT INTO market_authorities(authority,label,status,added_by) VALUES ('11111111111111111111111111111112','x','curated','t')")).rejects.toThrow();
      await expect(c.query("INSERT INTO verifications(subject_kind,subject_id,verifier_version,fact_basis,corroboration,result,checks) VALUES ('transaction_observation','x','t','chain','two_provider','verified','[]')")).rejects.toThrow();
    } finally { await c.end(); }
  });
});
