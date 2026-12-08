// G5 stage 1: scenario grounding. A grounding links a scenario revision's engine inputs to a thesis revision, thesis assumptions
// and evidence. It is the participant's CLAIM, recorded and hashed (grounding_hash), never inferred by Conviction, and it is not
// part of input_hash. Design: docs/g4/evidence-to-simulation-design.md.
import { z } from "zod";
import { groundingHash } from "@conviction/pmamm";
import type { Db, Tx } from "../db";
import { hex, uuid } from "../common";
import { bad, conflict, notFound } from "../errors";
export const MAX_GROUNDING_ITEMS = 5;
export const groundingSchema = z.object({
  thesis_id: uuid.optional(),
  thesis_rev_no: z.number().int().min(1).max(10_000).optional(),
  items: z.array(z.object({
    engine_assumption_index: z.number().int().min(0).max(MAX_GROUNDING_ITEMS - 1),
    thesis_assumption_id: uuid.optional(),
    evidence_ids: z.array(uuid).max(10).default([]),
    rationale: z.string().trim().min(1).max(1000),
  }).strict()).min(1).max(MAX_GROUNDING_ITEMS),
}).strict();
export type GroundingInput = z.infer<typeof groundingSchema>;
export interface StoredGrounding { grounding_hash: string }
/** Validates a grounding against the room's records as they stand now, then stores it. Throws ApiError on any violation. */
export async function storeGrounding(
  c: Tx, p: { roomId: string; revisionId: string; revisionInputHash: string; engineAssumptionCount: number; userId: string; grounding: GroundingInput },
): Promise<StoredGrounding> {
  const g = p.grounding;
  if (g.thesis_rev_no !== undefined && !g.thesis_id) throw bad("thesis_rev_no requires thesis_id");
  const seen = new Set<number>();
  for (const it of g.items) {
    if (it.engine_assumption_index >= p.engineAssumptionCount) throw bad(`engine_assumption_index ${it.engine_assumption_index} does not match any assumption of this scenario revision`);
    if (seen.has(it.engine_assumption_index)) throw bad(`engine_assumption_index ${it.engine_assumption_index} appears twice`);
    seen.add(it.engine_assumption_index);
    if (!it.thesis_assumption_id && it.evidence_ids.length === 0) throw bad("each grounding item must cite a thesis assumption or at least one piece of evidence");
    if (it.thesis_assumption_id && !g.thesis_id) throw bad("thesis_assumption_id requires thesis_id");
    if (new Set(it.evidence_ids).size !== it.evidence_ids.length) throw bad("evidence_ids must not repeat within an item");
  }
  let thesisId: string | null = null, thesisRev: number | null = null;
  if (g.thesis_id) {
    const t = (await c.query("SELECT id, room_id, current_rev, retracted_at FROM theses WHERE id=$1", [g.thesis_id])).rows[0];
    if (!t || t.room_id !== p.roomId) throw notFound();
    if (t.retracted_at) throw conflict("retracted", "This thesis was retracted; a new grounding cannot cite it.");
    thesisId = t.id;
    thesisRev = g.thesis_rev_no ?? t.current_rev;
    if (thesisRev! > t.current_rev) throw bad("thesis_rev_no is newer than the thesis's latest revision");
  }
  for (const it of g.items) {
    if (it.thesis_assumption_id) {
      // The assumption must belong to the cited thesis and have been active in the cited revision.
      const a = (await c.query("SELECT introduced_rev, withdrawn_in_rev FROM assumptions WHERE id=$1 AND thesis_id=$2", [it.thesis_assumption_id, thesisId])).rows[0];
      if (!a || a.introduced_rev > thesisRev! || (a.withdrawn_in_rev !== null && a.withdrawn_in_rev <= thesisRev!)) throw bad(`assumption ${it.thesis_assumption_id} was not an active assumption of the cited thesis revision`);
    }
    for (const eid of it.evidence_ids) {
      const e = (await c.query("SELECT room_id, retracted_at FROM evidence WHERE id=$1", [eid])).rows[0];
      if (!e || e.room_id !== p.roomId) throw notFound();
      if (e.retracted_at) throw conflict("retracted", "Retracted evidence cannot be cited by a new grounding.");
    }
  }
  const hash = groundingHash({
    revisionInputHash: p.revisionInputHash, thesisId, thesisRevNo: thesisRev,
    items: g.items.map((i) => ({ engineAssumptionIndex: i.engine_assumption_index, thesisAssumptionId: i.thesis_assumption_id ?? null, evidenceIds: i.evidence_ids, rationale: i.rationale })),
  });
  await c.query("INSERT INTO scenario_groundings(revision_id, thesis_id, thesis_rev_no, grounding_hash, created_by) VALUES ($1,$2,$3,$4,$5)",
    [p.revisionId, thesisId, thesisRev, Buffer.from(hash, "hex"), p.userId]);
  const ordered = [...g.items].sort((a, b) => a.engine_assumption_index - b.engine_assumption_index);
  for (const [n, it] of ordered.entries()) {
    await c.query("INSERT INTO scenario_grounding_items(revision_id, item_no, engine_assumption_index, thesis_assumption_id, rationale) VALUES ($1,$2,$3,$4,$5)",
      [p.revisionId, n, it.engine_assumption_index, it.thesis_assumption_id ?? null, it.rationale]);
    for (const eid of it.evidence_ids) await c.query("INSERT INTO scenario_grounding_evidence(revision_id, item_no, evidence_id) VALUES ($1,$2,$3)", [p.revisionId, n, eid]);
  }
  return { grounding_hash: hash };
}
interface Q { query: Db["query"] }
/** Raw stored rows of one grounding, in the shape the hash is computed from (used by storeGrounding callers and the lineage check). */
export async function recomputeGroundingHash(c: Q, revisionId: string, revisionInputHash: string): Promise<{ stored: string; recomputed: string } | null> {
  const h = (await c.query("SELECT thesis_id, thesis_rev_no, grounding_hash FROM scenario_groundings WHERE revision_id=$1", [revisionId])).rows[0];
  if (!h) return null;
  const items = (await c.query("SELECT item_no, engine_assumption_index, thesis_assumption_id, rationale FROM scenario_grounding_items WHERE revision_id=$1 ORDER BY item_no", [revisionId])).rows;
  const ev = (await c.query("SELECT item_no, evidence_id FROM scenario_grounding_evidence WHERE revision_id=$1", [revisionId])).rows;
  const recomputed = groundingHash({
    revisionInputHash, thesisId: h.thesis_id, thesisRevNo: h.thesis_rev_no,
    items: items.map((i) => ({ engineAssumptionIndex: i.engine_assumption_index, thesisAssumptionId: i.thesis_assumption_id, evidenceIds: ev.filter((e) => e.item_no === i.item_no).map((e) => e.evidence_id), rationale: i.rationale })),
  });
  return { stored: hex(h.grounding_hash)!, recomputed };
}
/**
 * Read model for scenario cards and compare. Everything here is read from immutable rows; `flags` are computed now, so a card
 * shows "grounded on retracted evidence" later without changing the scenario or its hashes.
 */
export async function loadGroundings(c: Q, revisionIds: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  if (!revisionIds.length) return out;
  const heads = (await c.query(
    `SELECT g.revision_id, g.thesis_id, g.thesis_rev_no, g.grounding_hash, g.created_by, g.created_at,
            t.side AS thesis_side, t.retracted_at AS thesis_retracted_at, tr.title AS thesis_title
       FROM scenario_groundings g LEFT JOIN theses t ON t.id=g.thesis_id LEFT JOIN thesis_revisions tr ON tr.thesis_id=g.thesis_id AND tr.rev_no=g.thesis_rev_no
      WHERE g.revision_id = ANY($1::uuid[])`, [revisionIds])).rows;
  if (!heads.length) return out;
  const ids = heads.map((h) => h.revision_id);
  const items = (await c.query(
    `SELECT i.revision_id, i.item_no, i.engine_assumption_index, i.rationale, i.thesis_assumption_id, a.text AS assumption_text, a.withdrawn_in_rev
       FROM scenario_grounding_items i LEFT JOIN assumptions a ON a.id=i.thesis_assumption_id WHERE i.revision_id = ANY($1::uuid[]) ORDER BY i.revision_id, i.item_no`, [ids])).rows;
  const ev = (await c.query(
    `SELECT ge.revision_id, ge.item_no, e.id, e.kind, e.title, e.retracted_at,
            EXISTS (SELECT 1 FROM challenges ch WHERE ch.kind='dispute_evidence' AND ch.target_id=e.id AND ch.withdrawn_at IS NULL AND ch.closed_at IS NULL) AS disputed
       FROM scenario_grounding_evidence ge JOIN evidence e ON e.id=ge.evidence_id WHERE ge.revision_id = ANY($1::uuid[]) ORDER BY e.created_at, e.id`, [ids])).rows;
  const open = (await c.query(
    `SELECT target_id, count(*)::int AS n FROM challenges WHERE target_kind='scenario_grounding' AND target_id = ANY($1::uuid[]) AND withdrawn_at IS NULL AND closed_at IS NULL GROUP BY target_id`, [ids])).rows;
  for (const h of heads) {
    const its = items.filter((i) => i.revision_id === h.revision_id).map((i) => ({
      engine_assumption_index: i.engine_assumption_index, rationale: i.rationale,
      thesis_assumption: i.thesis_assumption_id ? { id: i.thesis_assumption_id, text: i.assumption_text, withdrawn_in_rev: i.withdrawn_in_rev } : null,
      evidence: ev.filter((e) => e.revision_id === h.revision_id && e.item_no === i.item_no).map((e) => ({ id: e.id, kind: e.kind, title: e.title, retracted: !!e.retracted_at, disputed: e.disputed })),
    }));
    const allEv = its.flatMap((i) => i.evidence);
    out.set(h.revision_id, {
      label: "CLAIM", note: "Recorded by the scenario's author. Conviction does not check that the cited evidence supports the chosen value.",
      grounding_hash: hex(h.grounding_hash), created_by: h.created_by, created_at: h.created_at,
      thesis: h.thesis_id ? { id: h.thesis_id, rev_no: h.thesis_rev_no, side: h.thesis_side, title: h.thesis_title } : null,
      items: its,
      flags: {
        cites_retracted_evidence: allEv.some((e) => e.retracted),
        cites_disputed_evidence: allEv.some((e) => e.disputed && !e.retracted),
        cites_withdrawn_assumption: its.some((i) => i.thesis_assumption && i.thesis_assumption.withdrawn_in_rev !== null),
        thesis_retracted: !!h.thesis_retracted_at,
        open_challenges: open.find((o) => o.target_id === h.revision_id)?.n ?? 0,
      },
    });
  }
  return out;
}
