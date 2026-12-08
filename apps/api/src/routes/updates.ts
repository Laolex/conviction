// G5 steps 3 and 4.
//  - Stated-likelihood updates: a participant's claimed likelihood ratios applied to a thesis's stated confidence ("stated-lr-v1").
//  - Outcome scorecard: after the market's creator resolves it, a Brier score per thesis from the confidence stated before
//    Conviction first observed the resolution. Per thesis only; no ranking of people; one outcome is one data point.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db, Tx } from "../db";
import { clientRequestId, hex, membership, parse, requireSession, roomWrite, uuid } from "../common";
import { ApiError, bad, conflict, notFound } from "../errors";
import {
  MAX_UPDATE_ITEMS, STATED_LR_DISCLOSURES, STATED_LR_METHOD, StatedLrError, computeUpdate, formatLr, formatMicro, parseLr, priorYesMicro, updateHash,
} from "../stated-lr";
interface Q { query: Db["query"] }
const lrText = z.string().max(12);
const itemSchema = z.object({ evidence_id: uuid, lr: lrText, rationale: z.string().trim().min(1).max(500).optional() }).strict();
const bodySchema = z.object({
  thesis_id: uuid, thesis_rev_no: z.number().int().min(1).max(10_000).optional(),
  items: z.array(itemSchema).min(1).max(MAX_UPDATE_ITEMS),
}).strict();
/** Checks a request against the room's records and computes the arithmetic. Shared by preview and record, so they cannot disagree. */
async function evaluate(c: Q, roomId: string, b: z.infer<typeof bodySchema>, requireRationale: boolean) {
  const t = (await c.query(
    `SELECT t.id, t.room_id, t.side, t.current_rev, t.retracted_at FROM theses t WHERE t.id=$1`, [b.thesis_id])).rows[0];
  if (!t || t.room_id !== roomId) throw notFound();
  if (t.retracted_at) throw conflict("retracted", "This thesis was retracted; a new update cannot start from it.");
  const revNo = b.thesis_rev_no ?? t.current_rev;
  if (revNo > t.current_rev) throw bad("thesis_rev_no is newer than the thesis's latest revision");
  const rev = (await c.query("SELECT rev_no, title, confidence_bps FROM thesis_revisions WHERE thesis_id=$1 AND rev_no=$2", [t.id, revNo])).rows[0];
  if (!rev) throw bad("thesis_rev_no does not exist");
  if (new Set(b.items.map((i) => i.evidence_id)).size !== b.items.length) throw bad("each piece of evidence can appear once per update");
  const lrs: bigint[] = [];
  for (const it of b.items) {
    try { lrs.push(parseLr(it.lr)); } catch (e) { if (e instanceof StatedLrError) throw bad(e.message); throw e; }
    if (requireRationale && !it.rationale) throw bad("each likelihood ratio needs a short reason");
    const e = (await c.query("SELECT room_id, retracted_at FROM evidence WHERE id=$1", [it.evidence_id])).rows[0];
    if (!e || e.room_id !== roomId) throw notFound();
    if (e.retracted_at) throw conflict("retracted", "Retracted evidence cannot be used in a new update.");
  }
  const prior = priorYesMicro(t.side, rev.confidence_bps);
  const result = computeUpdate(prior, lrs);
  return { thesis: { id: t.id, side: t.side as "YES" | "NO", rev_no: revNo, title: rev.title as string, confidence_bps: rev.confidence_bps as number }, lrs, prior, result };
}
const arithmetic = (side: string, confidenceBps: number, prior: number, steps: { lr: string; posterior_yes_micro: number }[], posterior: number, ids: string[]) => ({
  method: STATED_LR_METHOD,
  prior: { yes: formatMicro(prior), from: `${side} thesis confidence ${(confidenceBps / 100).toFixed(2)}%${side === "NO" ? " (P(YES) is the complement)" : ""}` },
  steps: steps.map((s, i) => ({ evidence_id: ids[i], lr: s.lr, posterior_yes: formatMicro(s.posterior_yes_micro) })),
  posterior: { yes: formatMicro(posterior) },
  disclosures: STATED_LR_DISCLOSURES,
  label: "CLAIM",
  note: "Arithmetic on numbers the participants stated. It is not an estimate of the market's probability, it is not calibrated, and it assumes the pieces of evidence are independent given the outcome.",
});
/** Read model: recomputed from the stored rows, with the stored hash and posterior checked against the recomputation. */
export async function loadStatedUpdates(c: Q, roomId: string): Promise<any[]> {
  const ups = (await c.query(
    `SELECT u.*, t.side, t.retracted_at AS thesis_retracted_at, tr.title, tr.confidence_bps
       FROM stated_updates u JOIN theses t ON t.id=u.thesis_id JOIN thesis_revisions tr ON tr.thesis_id=u.thesis_id AND tr.rev_no=u.thesis_rev_no
      WHERE u.room_id=$1 ORDER BY u.created_at, u.id`, [roomId])).rows;
  if (!ups.length) return [];
  const ids = ups.map((u) => u.id);
  const items = (await c.query(
    `SELECT i.update_id, i.item_no, i.evidence_id, i.lr_scaled, i.rationale, e.kind, e.title, e.retracted_at,
            EXISTS (SELECT 1 FROM challenges ch WHERE ch.kind='dispute_evidence' AND ch.target_id=e.id AND ch.withdrawn_at IS NULL AND ch.closed_at IS NULL) AS disputed
       FROM stated_update_items i JOIN evidence e ON e.id=i.evidence_id WHERE i.update_id = ANY($1::uuid[]) ORDER BY i.update_id, i.item_no`, [ids])).rows;
  const open = (await c.query(
    "SELECT target_id, count(*)::int AS n FROM challenges WHERE target_kind='stated_update' AND target_id = ANY($1::uuid[]) AND withdrawn_at IS NULL AND closed_at IS NULL GROUP BY target_id", [ids])).rows;
  return ups.map((u) => {
    const its = items.filter((i) => i.update_id === u.id);
    const lrs = its.map((i) => BigInt(i.lr_scaled));
    const prior = priorYesMicro(u.side, u.confidence_bps);
    const r = computeUpdate(prior, lrs);
    const recomputedHash = updateHash({ thesisId: u.thesis_id, thesisRevNo: u.thesis_rev_no, priorYesMicro: u.prior_yes_micro, posteriorYesMicro: u.posterior_yes_micro,
      items: its.map((i) => ({ evidenceId: i.evidence_id, lrScaled: BigInt(i.lr_scaled), rationale: i.rationale })) });
    const consistent = prior === u.prior_yes_micro && r.posterior_yes_micro === u.posterior_yes_micro && recomputedHash === hex(u.update_hash);
    return {
      id: u.id, created_at: u.created_at, author_user_id: u.author_user_id, author_wallet: u.author_wallet,
      thesis: { id: u.thesis_id, rev_no: u.thesis_rev_no, side: u.side, title: u.title, confidence_bps: u.confidence_bps },
      update_hash: hex(u.update_hash), integrity: consistent ? "consistent" : "inconsistent",
      ...arithmetic(u.side, u.confidence_bps, prior, r.steps, r.posterior_yes_micro, its.map((i) => i.evidence_id)),
      items: its.map((i) => ({ evidence_id: i.evidence_id, kind: i.kind, title: i.title, lr: formatLr(BigInt(i.lr_scaled)), rationale: i.rationale, retracted: !!i.retracted_at, disputed: i.disputed })),
      flags: {
        cites_retracted_evidence: its.some((i) => i.retracted_at), cites_disputed_evidence: its.some((i) => i.disputed && !i.retracted_at),
        thesis_retracted: !!u.thesis_retracted_at, open_challenges: open.find((o) => o.target_id === u.id)?.n ?? 0,
      },
    };
  });
}
const brier = (cBps: number, won: boolean): string => {
  const n = (cBps - (won ? 10_000 : 0)) ** 2; // exact: (c - outcome)^2 with c in bps is n / 10^8
  return `${Math.floor(n / 1e8)}.${String(n % 1e8).padStart(8, "0")}`;
};
export function updateRoutes(app: FastifyInstance, db: Db) {
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/stated-updates/preview", async (req) => {
    const s = requireSession(req);
    const b = parse(bodySchema, req.body);
    await membership(db, req.params.id, s.userId);
    const e = await evaluate(db, req.params.id, b, false);
    return { preview: true, thesis: e.thesis, ...arithmetic(e.thesis.side, e.thesis.confidence_bps, e.prior, e.result.steps, e.result.posterior_yes_micro, b.items.map((i) => i.evidence_id)) };
  });
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/stated-updates", async (req, reply) => {
    const b = parse(bodySchema.extend({ client_request_id: clientRequestId }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c: Tx, actor) => {
      const e = await evaluate(c, req.params.id, b, true);
      const hash = updateHash({ thesisId: e.thesis.id, thesisRevNo: e.thesis.rev_no, priorYesMicro: e.prior, posteriorYesMicro: e.result.posterior_yes_micro,
        items: b.items.map((i, k) => ({ evidenceId: i.evidence_id, lrScaled: e.lrs[k]!, rationale: i.rationale! })) });
      const u = (await c.query(
        `INSERT INTO stated_updates(room_id, thesis_id, thesis_rev_no, method, prior_yes_micro, posterior_yes_micro, update_hash, author_user_id, author_wallet)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [req.params.id, e.thesis.id, e.thesis.rev_no, STATED_LR_METHOD, e.prior, e.result.posterior_yes_micro, Buffer.from(hash, "hex"), actor.userId, actor.wallet])).rows[0];
      for (const [k, it] of b.items.entries())
        await c.query("INSERT INTO stated_update_items(update_id, item_no, evidence_id, lr_scaled, rationale) VALUES ($1,$2,$3,$4,$5)", [u.id, k, it.evidence_id, e.lrs[k]!.toString(), it.rationale]);
      return {
        event: { type: "stated_update_recorded", subjectKind: "stated_update", subjectId: u.id, payload: { thesis_id: e.thesis.id, thesis_rev_no: e.thesis.rev_no, update_hash: hash, items: b.items.length } },
        response: { update_id: u.id, update_hash: hash, ...arithmetic(e.thesis.side, e.thesis.confidence_bps, e.prior, e.result.steps, e.result.posterior_yes_micro, b.items.map((i) => i.evidence_id)) },
      };
    });
  });
  // ------------------------------------------------------------------ outcome scorecard (G5 step 4)
  app.get<{ Params: { id: string } }>("/v1/rooms/:id/scorecard", async (req) => {
    const s = requireSession(req);
    const m = await membership(db, req.params.id, s.userId);
    const res = (await db.query("SELECT winning_side, observed_slot::text AS observed_slot, observed_at, rpc_label FROM market_resolutions WHERE market_pda=$1", [m.marketPda])).rows[0];
    const common = {
      provenance_note: "The market's creator sets the outcome. Conviction does not verify it, and there is no oracle or dispute process.",
      limits: [
        "One resolved market is one data point. A single Brier score cannot show whether someone forecasts well.",
        "Scores are per thesis. Conviction does not rank people.",
        "Only the confidence stated before Conviction first observed the resolution is scored. The exact time of resolution on chain is not known to Conviction.",
      ],
    };
    if (!res) {
      const cache = (await db.query("SELECT resolved FROM market_cache WHERE market_pda=$1", [m.marketPda])).rows[0];
      return { status: cache?.resolved ? "resolved_not_yet_recorded" : "not_resolved", resolution: null, theses: [], ...common };
    }
    const yesWon = res.winning_side === 1;
    const theses = (await db.query(
      `SELECT t.id, t.side, t.author_user_id, t.author_wallet, t.created_at, t.retracted_at,
              (SELECT json_agg(json_build_object('rev_no',r.rev_no,'title',r.title,'confidence_bps',r.confidence_bps,'created_at',r.created_at) ORDER BY r.rev_no) FROM thesis_revisions r WHERE r.thesis_id=t.id) AS revisions
         FROM theses t WHERE t.room_id=$1 ORDER BY t.created_at, t.id`, [req.params.id])).rows;
    const cutoff = new Date(res.observed_at).getTime();
    return {
      status: "resolved",
      resolution: {
        outcome: yesWon ? "YES" : "NO", observed_at: res.observed_at, observed_slot: res.observed_slot, rpc_label: res.rpc_label,
        provenance: { class: "observed", note: "First seen as resolved by Conviction at this time; resolved by the market's creator, not verified." },
      },
      theses: theses.map((t) => {
        const head = { thesis_id: t.id, side: t.side, author_user_id: t.author_user_id, author_wallet: t.author_wallet };
        if (new Date(t.created_at).getTime() > cutoff) return { ...head, scored: false, reason: "created_after_resolution_observed" };
        if (t.retracted_at && new Date(t.retracted_at).getTime() <= cutoff) return { ...head, scored: false, reason: "retracted_before_resolution_observed" };
        const before = (t.revisions as any[]).filter((r) => new Date(r.created_at).getTime() <= cutoff);
        const last = before[before.length - 1];
        if (!last) return { ...head, scored: false, reason: "no_revision_before_resolution_observed" };
        const won = (t.side === "YES") === yesWon;
        return {
          ...head, scored: true, rev_no: last.rev_no, title: last.title, confidence_bps: last.confidence_bps, thesis_won: won,
          brier: brier(last.confidence_bps, won), reference_brier_at_50_percent: "0.25000000",
          revised_after_resolution_observed: (t.revisions as any[]).length > before.length,
          label: "CLAIM scored against an outcome set by the market creator",
        };
      }),
      ...common,
    };
  });
  void ApiError;
}
