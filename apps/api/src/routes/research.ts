import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createHash } from "node:crypto";
import { canonicalJson } from "@conviction/pmamm";
import type { Db } from "../db";
import type { Tx } from "../db";
import { clientRequestId, parse, roomWrite, uuid } from "../common";
import { ApiError, bad, conflict, notFound } from "../errors";

const sha = (s: string) => createHash("sha256").update(s).digest();
const assumptionText = z.string().trim().min(1).max(1000);

/** The URL is stored and shown as a warned link; the server never fetches it (SEC 9). */
const safeUrl = z.string().max(2000).refine((u) => {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password) return false;
    const h = x.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":") || h.startsWith("[")) return false; // no IP literals
    return h.includes(".");
  } catch { return false; }
}, "must be an https URL with a public hostname");

async function ensureInRoom(c: Tx, roomId: string, table: "theses" | "evidence" | "assumptions" | "challenges" | "scenario_groundings" | "stated_updates", id: string): Promise<any> {
  const sql = table === "stated_updates"
    ? "SELECT * FROM stated_updates WHERE id=$1"
    : table === "scenario_groundings"
    ? "SELECT g.*, s.room_id FROM scenario_groundings g JOIN scenario_revisions r ON r.id=g.revision_id JOIN scenarios s ON s.id=r.scenario_id WHERE g.revision_id=$1"
    : table === "assumptions"
    ? "SELECT a.*, t.room_id, t.author_user_id AS thesis_author FROM assumptions a JOIN theses t ON t.id=a.thesis_id WHERE a.id=$1"
    : `SELECT * FROM ${table} WHERE id=$1`;
  const r = (await c.query(sql, [id])).rows[0];
  if (!r || r.room_id !== roomId) throw notFound();
  return r;
}

export function researchRoutes(app: FastifyInstance, db: Db) {
  // ------------------------------------------------------------------ theses
  const thesisBody = z.object({
    client_request_id: clientRequestId,
    side: z.enum(["YES", "NO"]),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(8000),
    confidence_bps: z.number().int().min(100).max(9900),
    snapshot_id: uuid.optional(),
    assumptions: z.array(z.object({ text: assumptionText }).strict()).max(20).default([]),
  }).strict();

  app.post<{ Params: { id: string } }>("/v1/rooms/:id/theses", async (req, reply) => {
    const b = parse(thesisBody, req.body);
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      if (b.snapshot_id) {
        const sn = (await c.query("SELECT room_id FROM market_snapshots WHERE id=$1", [b.snapshot_id])).rows[0];
        if (!sn || sn.room_id !== roomId) throw bad("snapshot_id is not a snapshot of this room");
      }
      const t = (await c.query("INSERT INTO theses(room_id, author_user_id, author_wallet, side) VALUES ($1,$2,$3,$4) RETURNING id, created_at", [roomId, actor.userId, actor.wallet, b.side])).rows[0];
      const contentHash = sha(canonicalJson({ title: b.title, body: b.body, confidence_bps: b.confidence_bps, snapshot_id: b.snapshot_id ?? null }));
      await c.query("INSERT INTO thesis_revisions(thesis_id, rev_no, title, body, confidence_bps, snapshot_id, content_hash) VALUES ($1,1,$2,$3,$4,$5,$6)",
        [t.id, b.title, b.body, b.confidence_bps, b.snapshot_id ?? null, contentHash]);
      const ids: string[] = [];
      for (const a of b.assumptions) ids.push((await c.query("INSERT INTO assumptions(thesis_id, introduced_rev, text) VALUES ($1,1,$2) RETURNING id", [t.id, a.text])).rows[0].id);
      return {
        event: { type: "thesis_submitted", subjectKind: "thesis", subjectId: t.id, payload: { side: b.side, title: b.title, rev_no: 1, assumptions: ids.length } },
        response: { thesis_id: t.id, rev_no: 1, assumption_ids: ids, content_hash: contentHash.toString("hex") },
      };
    });
  });

  app.post<{ Params: { id: string; tid: string } }>("/v1/rooms/:id/theses/:tid/revisions", async (req, reply) => {
    const b = parse(z.object({
      client_request_id: clientRequestId,
      title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(8000), confidence_bps: z.number().int().min(100).max(9900),
      snapshot_id: uuid.optional(),
      add_assumptions: z.array(z.object({ text: assumptionText }).strict()).max(20).default([]),
      withdraw_assumption_ids: z.array(uuid).max(20).default([]),
    }).strict(), req.body);
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      const t = await ensureInRoom(c, roomId, "theses", req.params.tid);
      if (t.author_user_id !== actor.userId) throw new ApiError(403, "not_author", "Only the author can revise a thesis. Others can challenge it.");
      if (t.retracted_at) throw conflict("retracted", "This thesis was retracted.");
      const rev = t.current_rev + 1;
      const contentHash = sha(canonicalJson({ title: b.title, body: b.body, confidence_bps: b.confidence_bps, snapshot_id: b.snapshot_id ?? null }));
      await c.query("INSERT INTO thesis_revisions(thesis_id, rev_no, title, body, confidence_bps, snapshot_id, content_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [t.id, rev, b.title, b.body, b.confidence_bps, b.snapshot_id ?? null, contentHash]);
      for (const aid of b.withdraw_assumption_ids) {
        const u = await c.query("UPDATE assumptions SET withdrawn_in_rev=$3 WHERE id=$1 AND thesis_id=$2 AND withdrawn_in_rev IS NULL", [aid, t.id, rev]);
        if (u.rowCount !== 1) throw bad(`assumption ${aid} is not an active assumption of this thesis`);
      }
      const ids: string[] = [];
      for (const a of b.add_assumptions) ids.push((await c.query("INSERT INTO assumptions(thesis_id, introduced_rev, text) VALUES ($1,$2,$3) RETURNING id", [t.id, rev, a.text])).rows[0].id);
      await c.query("UPDATE theses SET current_rev=$2 WHERE id=$1", [t.id, rev]);
      return {
        event: { type: "thesis_revised", subjectKind: "thesis", subjectId: t.id, payload: { rev_no: rev, title: b.title, added: ids.length, withdrawn: b.withdraw_assumption_ids.length } },
        response: { thesis_id: t.id, rev_no: rev, assumption_ids: ids, content_hash: contentHash.toString("hex") },
      };
    });
  });

  app.post<{ Params: { id: string; tid: string } }>("/v1/rooms/:id/theses/:tid/retract", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
      const t = await ensureInRoom(c, req.params.id, "theses", req.params.tid);
      if (t.author_user_id !== actor.userId) throw new ApiError(403, "not_author", "Only the author can retract a thesis.");
      if (t.retracted_at) throw conflict("retracted", "Already retracted.");
      await c.query("UPDATE theses SET retracted_at=now() WHERE id=$1", [t.id]);
      return { event: { type: "thesis_retracted", subjectKind: "thesis", subjectId: t.id, payload: {} }, response: { thesis_id: t.id } };
    });
  });

  // ------------------------------------------------------------------ evidence (TERM 9: server-computed hash over submitted text)
  const evidenceBody = z.discriminatedUnion("kind", [
    z.object({ client_request_id: clientRequestId, kind: z.literal("observed"), title: z.string().trim().min(1).max(160), summary: z.string().trim().min(1).max(4000), snapshot_id: uuid,
      observed_field: z.enum(["probability_yes", "reserve_yes", "reserve_no", "l_eff", "end_ts", "resolved", "authority"]) }).strict(),
    z.object({ client_request_id: clientRequestId, kind: z.literal("sourced"), title: z.string().trim().min(1).max(160), summary: z.string().trim().min(1).max(4000),
      source_url: safeUrl, author_stated_retrieved_at: z.string().datetime(), quoted_content: z.string().min(1).max(20000) }).strict(),
    z.object({ client_request_id: clientRequestId, kind: z.literal("claim"), title: z.string().trim().min(1).max(160), summary: z.string().trim().min(1).max(4000) }).strict(),
  ]);

  app.post<{ Params: { id: string } }>("/v1/rooms/:id/evidence", async (req, reply) => {
    const b = parse(evidenceBody, req.body);
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      let row: any;
      if (b.kind === "observed") {
        const sn = (await c.query("SELECT room_id FROM market_snapshots WHERE id=$1", [b.snapshot_id])).rows[0];
        if (!sn || sn.room_id !== roomId) throw bad("snapshot_id is not a snapshot of this room");
        row = (await c.query("INSERT INTO evidence(room_id, author_user_id, author_wallet, kind, title, summary, snapshot_id, observed_field) VALUES ($1,$2,$3,'observed',$4,$5,$6,$7) RETURNING id",
          [roomId, actor.userId, actor.wallet, b.title, b.summary, b.snapshot_id, b.observed_field])).rows[0];
      } else if (b.kind === "sourced") {
        const text = b.quoted_content.normalize("NFC");
        const h = createHash("sha256").update(Buffer.from(text, "utf8")).digest();
        row = (await c.query(
          `INSERT INTO evidence(room_id, author_user_id, author_wallet, kind, title, summary, source_url, author_stated_retrieved_at, quoted_content, source_content_sha256, content_hash_origin)
           VALUES ($1,$2,$3,'sourced',$4,$5,$6,$7,$8,$9,'author_submitted') RETURNING id`,
          [roomId, actor.userId, actor.wallet, b.title, b.summary, b.source_url, b.author_stated_retrieved_at, text, h])).rows[0];
        row.source_content_sha256 = h.toString("hex");
      } else {
        row = (await c.query("INSERT INTO evidence(room_id, author_user_id, author_wallet, kind, title, summary) VALUES ($1,$2,$3,'claim',$4,$5) RETURNING id",
          [roomId, actor.userId, actor.wallet, b.title, b.summary])).rows[0];
      }
      return {
        event: { type: "evidence_added", subjectKind: "evidence", subjectId: row.id, payload: { kind: b.kind, title: b.title } },
        response: { evidence_id: row.id, kind: b.kind, ...(row.source_content_sha256 ? { source_content_sha256: row.source_content_sha256, content_hash_origin: "author_submitted" } : {}) },
      };
    });
  });

  app.post<{ Params: { id: string; tid: string } }>("/v1/rooms/:id/theses/:tid/evidence", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, evidence_id: uuid, stance: z.enum(["supports", "contradicts"]) }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
      await ensureInRoom(c, req.params.id, "theses", req.params.tid);
      await ensureInRoom(c, req.params.id, "evidence", b.evidence_id);
      await c.query("INSERT INTO thesis_evidence(thesis_id, evidence_id, stance, linked_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [req.params.tid, b.evidence_id, b.stance, actor.userId]);
      return { event: { type: "evidence_linked", subjectKind: "thesis", subjectId: req.params.tid, payload: { evidence_id: b.evidence_id, stance: b.stance } }, response: { linked: true } };
    });
  });

  app.post<{ Params: { id: string; eid: string } }>("/v1/rooms/:id/evidence/:eid/retract", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
      const e = await ensureInRoom(c, req.params.id, "evidence", req.params.eid);
      if (e.author_user_id !== actor.userId) throw new ApiError(403, "not_author", "Only the author can retract evidence.");
      if (e.retracted_at) throw conflict("retracted", "Already retracted.");
      await c.query("UPDATE evidence SET retracted_at=now() WHERE id=$1", [e.id]);
      return { event: { type: "evidence_retracted", subjectKind: "evidence", subjectId: e.id, payload: {} }, response: { evidence_id: e.id } };
    });
  });

  // ------------------------------------------------------------------ challenges
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/challenges", async (req, reply) => {
    const b = parse(z.object({
      client_request_id: clientRequestId,
      kind: z.enum(["challenge_assumption", "contradictory_evidence", "request_clarification", "dispute_evidence"]),
      target_kind: z.enum(["assumption", "evidence", "thesis", "scenario_grounding", "stated_update"]), target_id: uuid,
      body: z.string().trim().min(1).max(4000), evidence_id: uuid.optional(),
    }).strict(), req.body);
    const ok = (b.kind === "challenge_assumption" && b.target_kind === "assumption") || (b.kind === "dispute_evidence" && b.target_kind === "evidence")
      || (b.kind === "contradictory_evidence" && !!b.evidence_id) || b.kind === "request_clarification";
    if (!ok) throw bad("This challenge kind does not apply to that target.");
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      await ensureInRoom(c, roomId, b.target_kind === "thesis" ? "theses" : b.target_kind === "evidence" ? "evidence" : b.target_kind === "scenario_grounding" ? "scenario_groundings" : b.target_kind === "stated_update" ? "stated_updates" : "assumptions", b.target_id);
      if (b.evidence_id) await ensureInRoom(c, roomId, "evidence", b.evidence_id);
      const ch = (await c.query("INSERT INTO challenges(room_id, author_user_id, author_wallet, kind, target_kind, target_id, body, evidence_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [roomId, actor.userId, actor.wallet, b.kind, b.target_kind, b.target_id, b.body, b.evidence_id ?? null])).rows[0];
      return { event: { type: "challenge_opened", subjectKind: "challenge", subjectId: ch.id, payload: { kind: b.kind, target_kind: b.target_kind, target_id: b.target_id } }, response: { challenge_id: ch.id } };
    });
  });

  app.post<{ Params: { id: string; cid: string } }>("/v1/rooms/:id/challenges/:cid/responses", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, body: z.string().trim().min(1).max(4000) }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
      const ch = await ensureInRoom(c, req.params.id, "challenges", req.params.cid);
      const r = (await c.query("INSERT INTO challenge_responses(challenge_id, author_user_id, author_wallet, body) VALUES ($1,$2,$3,$4) RETURNING id", [ch.id, actor.userId, actor.wallet, b.body])).rows[0];
      return { event: { type: "challenge_responded", subjectKind: "challenge", subjectId: ch.id, payload: { response_id: r.id } }, response: { response_id: r.id } };
    });
  });

  for (const action of ["withdraw", "close"] as const) {
    app.post<{ Params: { id: string; cid: string } }>(`/v1/rooms/:id/challenges/:cid/${action}`, async (req, reply) => {
      const b = parse(z.object({ client_request_id: clientRequestId }).strict(), req.body);
      return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
        const ch = await ensureInRoom(c, req.params.id, "challenges", req.params.cid);
        if (ch.author_user_id !== actor.userId) throw new ApiError(403, "not_author", "Only the person who opened the challenge can withdraw or close it.");
        if (ch.withdrawn_at || ch.closed_at) throw conflict("challenge_state", "Challenge is already withdrawn or closed.");
        await c.query(`UPDATE challenges SET ${action === "withdraw" ? "withdrawn_at" : "closed_at"}=now() WHERE id=$1`, [ch.id]);
        return { event: { type: action === "withdraw" ? "challenge_withdrawn" : "challenge_closed", subjectKind: "challenge", subjectId: ch.id, payload: {} }, response: { challenge_id: ch.id } };
      });
    });
  }
}
