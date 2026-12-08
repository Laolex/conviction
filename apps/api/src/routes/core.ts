import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { COLLATERAL_MINT, GENESIS_HASH, NETWORK, PROGRAM_ID, PMAMM_SIM_VERSION, engineVersion } from "@conviction/pmamm";
import type { Db } from "../db";
import { tx } from "../db";
import { COOKIE, csrfToken, issueNonce, revokeSession, setSessionCookie, verifySignIn, checkOrigin } from "../auth";
import { NOTICES, NOTICE_VERSION, actorOf, clientRequestId, hex, membership, parse, requireNotice, requireSession, requireWrite, roomWrite, type NoticeKind } from "../common";
import { ApiError, conflict, notFound } from "../errors";
import { appendEvent, broadcast, takePending } from "../events";
import { providerStatus } from "../rpc";
import { stateSummary, trustOf } from "../markets";
import { config } from "../config";
import { loadGroundings } from "./grounding";
import { loadStatedUpdates } from "./updates";

const sha256 = (s: string) => createHash("sha256").update(s).digest();

export function coreRoutes(app: FastifyInstance, db: Db) {
  // ------------------------------------------------------------------ public config and health
  app.get("/v1/config/public", async () => ({
    network: NETWORK, genesis_hash: GENESIS_HASH, program_id: PROGRAM_ID, collateral_mint: COLLATERAL_MINT,
    sdk_version: "0.2.0", engine_version: engineVersion(), sim_version: PMAMM_SIM_VERSION,
    slippage_bounds: { min: 10, max: 500, default: 100 }, execution_enabled: false,
    execution_note: "Trading is not enabled in this build. The research, snapshot, scenario and verification features are.",
  }));
  app.get("/v1/healthz", async () => ({
    ok: providerStatus.some((p) => p.ok),
    providers: providerStatus.map((p) => ({ label: p.label, operator: p.operator, ok: p.ok, error: p.error })),
  }));

  // ------------------------------------------------------------------ auth (API 2)
  app.post("/v1/auth/nonce", async (req) => {
    checkOrigin(req);
    const b = parse(z.object({ address: z.string().min(32).max(44) }).strict(), req.body);
    return issueNonce(db, b.address);
  });
  app.post("/v1/auth/verify", async (req, reply) => {
    checkOrigin(req);
    const b = parse(z.object({ address: z.string().min(32).max(44), nonce: z.string().min(16).max(64), signature: z.string().min(80).max(100) }).strict(), req.body);
    const r = await verifySignIn(db, b.address, b.nonce, b.signature, req.cookies[COOKIE]);
    setSessionCookie(reply, r.token, r.expiresAt);
    return { user: r.user, wallet: r.wallet, expires_at: r.expiresAt.toISOString(), csrf_token: csrfToken(r.sessionId) };
  });
  app.post("/v1/auth/logout", async (req, reply) => {
    checkOrigin(req);
    const t = req.cookies[COOKIE];
    if (t) await revokeSession(db, t);
    reply.clearCookie(COOKIE, { path: "/", secure: true, httpOnly: true, sameSite: "lax" });
    reply.code(204);
    return null;
  });
  app.get("/v1/me", async (req) => {
    const s = requireSession(req);
    const u = (await db.query("SELECT id, display_name FROM users WHERE id=$1", [s.userId])).rows[0];
    return { user: u, wallet: s.wallet, session: { expires_at: s.expiresAt }, csrf_token: csrfToken(s.id) };
  });
  app.patch("/v1/me", async (req) => {
    const s = requireWrite(req);
    const b = parse(z.object({ display_name: z.string().trim().min(1).max(40) }).strict(), req.body);
    const u = (await db.query("UPDATE users SET display_name=$2 WHERE id=$1 RETURNING id, display_name", [s.userId, b.display_name])).rows[0];
    return { user: u };
  });
  app.get("/v1/me/notices", async (req) => {
    const s = requireSession(req);
    const acks = new Set((await db.query("SELECT notice_kind FROM notice_acknowledgements WHERE user_id=$1 AND notice_version=$2", [s.userId, NOTICE_VERSION])).rows.map((r) => r.notice_kind));
    return { required: (Object.keys(NOTICES) as NoticeKind[]).map((k) => ({ kind: k, version: NOTICE_VERSION, text: NOTICES[k], acknowledged: acks.has(k) })) };
  });
  app.post<{ Params: { kind: string } }>("/v1/me/notices/:kind/ack", async (req, reply) => {
    const s = requireWrite(req);
    if (!(req.params.kind in NOTICES)) throw notFound();
    parse(z.object({ version: z.literal(NOTICE_VERSION) }).strict(), req.body);
    await db.query("INSERT INTO notice_acknowledgements(user_id, notice_kind, notice_version) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [s.userId, req.params.kind, NOTICE_VERSION]);
    reply.code(204);
    return null;
  });

  // ------------------------------------------------------------------ markets (API 3)
  app.get<{ Querystring: { status?: string; trust?: string } }>("/v1/markets", async (req) => {
    const status = req.query.status ?? "open";
    const rows = (await db.query(
      `SELECT m.*, c.slot, c.retrieved_at, c.rpc_label, c.decoded, c.resolved, c.winning_side, c.stale, a.label, a.status AS auth_status,
              (SELECT count(*) FROM rooms r WHERE r.market_pda = m.pda)::int AS room_count
         FROM markets m JOIN market_cache c ON c.market_pda = m.pda LEFT JOIN market_authorities a ON a.authority = m.authority
        WHERE coalesce(a.status,'unlisted') <> 'blocked' AND ($1 = 'all' OR coalesce(a.status,'unlisted') = 'curated')
        ORDER BY m.end_ts DESC, m.name`,
      [req.query.trust === "all" ? "all" : "curated"],
    )).rows;
    const now = Math.floor(Date.now() / 1000);
    const items = rows.map((r) => {
      const st = stateSummary(r.decoded, now);
      return {
        pda: r.pda, market_id: r.market_id, question: r.name, question_truncated: r.name_truncated,
        protocol: { name: "pm-AMM", program_id: r.program_id, network: r.network, collateral_mint: r.collateral_mint },
        status: { resolved: r.resolved, winning_side: r.winning_side === 0 ? null : r.winning_side === 1 ? "YES" : "NO", expired: st.expired, end_ts: Math.floor(new Date(r.end_ts).getTime() / 1000), seconds_left: st.seconds_left },
        trust: trustOf(r.authority, r.label ? { label: r.label, status: r.auth_status } : undefined),
        state: {
          probability_yes: st.probability_yes,
          liquidity: { reserve_yes_raw: st.reserve_yes_raw, reserve_no_raw: st.reserve_no_raw, l_eff: st.l_eff },
          provenance: { class: "observed", tier: "cache", slot: String(r.slot), retrieved_at: r.retrieved_at, source: `solana-devnet rpc:${r.rpc_label}`, stale: r.stale, age_seconds: Math.round((Date.now() - new Date(r.retrieved_at).getTime()) / 1000) },
        },
        rooms: { count: r.room_count },
      };
    }).filter((m) => status === "all" || (status === "open" ? !m.status.resolved && !m.status.expired : status === "resolved" ? m.status.resolved : m.status.expired));
    return { items };
  });

  // ------------------------------------------------------------------ rooms (API 4)
  app.post("/v1/rooms", async (req, reply) => {
    const s = requireWrite(req);
    const b = parse(z.object({ client_request_id: clientRequestId, market_pda: z.string().min(32).max(44), title: z.string().trim().min(1).max(120) }).strict(), req.body);
    await requireNotice(db, s.userId, "retention_and_visibility");
    let events: any[] = [];
    const room = await tx(db, s.userId, async (c) => {
      const m = (await c.query(
        `SELECT m.pda, c.resolved, a.status FROM markets m JOIN market_cache c ON c.market_pda=m.pda LEFT JOIN market_authorities a ON a.authority=m.authority WHERE m.pda=$1`, [b.market_pda])).rows[0];
      if (!m) throw conflict("market_not_eligible", "Market is not known to Conviction.");
      if (m.status !== "curated" && !config.allowUnlistedMarketRooms) throw conflict("market_not_eligible", "Rooms can only be created for markets from curated creators.");
      if (m.resolved) throw conflict("market_not_eligible", "Market is already resolved.");
      const r = (await c.query("INSERT INTO rooms(market_pda, title, created_by) VALUES ($1,$2,$3) RETURNING id, market_pda, title, status, created_at", [b.market_pda, b.title, s.userId])).rows[0];
      await c.query("INSERT INTO memberships(room_id, user_id, wallet_address, role) VALUES ($1,$2,$3,'owner')", [r.id, s.userId, s.wallet]);
      const body = { id: r.id, market_pda: r.market_pda, title: r.title, status: r.status, role: "owner", created_at: r.created_at };
      const ev = await appendEvent(c, { roomId: r.id, type: "room_created", actor: actorOf(s), subjectKind: "room", subjectId: r.id, payload: { title: r.title, market_pda: r.market_pda }, clientRequestId: b.client_request_id }, { request_hash: "", body });
      events = takePending(c);
      return { ...body, last_seq: ev.seq };
    });
    broadcast(events);
    reply.code(201);
    return room;
  });

  app.get("/v1/rooms", async (req) => {
    const s = requireSession(req);
    const r = await db.query(
      `SELECT r.id, r.title, r.status, r.market_pda, r.created_at, r.last_seq::text, m.role, mk.name AS market_question,
              (SELECT count(*) FROM memberships x WHERE x.room_id=r.id AND x.status='active')::int AS members,
              (SELECT max(created_at) FROM room_events e WHERE e.room_id=r.id) AS last_activity
         FROM rooms r JOIN memberships m ON m.room_id=r.id AND m.user_id=$1 AND m.status='active' JOIN markets mk ON mk.pda=r.market_pda
        ORDER BY last_activity DESC NULLS LAST`, [s.userId]);
    return { items: r.rows };
  });

  app.get<{ Params: { id: string } }>("/v1/rooms/:id/state", async (req) => {
    const s = requireSession(req);
    const roomId = req.params.id;
    await membership(db, roomId, s.userId);
    return roomState(db, roomId);
  });

  app.get<{ Params: { id: string }; Querystring: { after_seq?: string; limit?: string } }>("/v1/rooms/:id/events", async (req) => {
    const s = requireSession(req);
    await membership(db, req.params.id, s.userId);
    const after = /^\d+$/.test(req.query.after_seq ?? "0") ? req.query.after_seq ?? "0" : "0";
    const limit = Math.min(Math.max(Number(req.query.limit ?? 200) || 200, 1), 500);
    const r = await db.query(
      `SELECT room_id, seq::text, id, type, actor_user_id, actor_wallet, subject_kind, subject_id, payload, created_at, encode(event_hash,'hex') AS event_hash
         FROM room_events WHERE room_id=$1 AND room_events.seq > $2 ORDER BY room_events.seq LIMIT $3`, [req.params.id, after, limit]);
    return { items: r.rows };
  });

  app.patch<{ Params: { id: string } }>("/v1/rooms/:id", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, status: z.enum(["open", "closed"]) }).strict(), req.body);
    return roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c) => {
      await c.query("UPDATE rooms SET status=$2 WHERE id=$1", [req.params.id, b.status]);
      return { event: { type: b.status === "closed" ? "room_closed" : "room_reopened", subjectKind: "room", subjectId: req.params.id, payload: {} }, response: { status: b.status } };
    }, { allowClosed: true, ownerOnly: true });
  });

  // ------------------------------------------------------------------ invites (API 4; token in URL fragment, body-only accept)
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/invites", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, expires_in_hours: z.number().int().min(1).max(168).default(48), max_uses: z.number().int().min(1).max(20).default(1) }).strict(), req.body);
    const token = randomBytes(16).toString("base64url");
    const res = await roomWrite(db, req, reply, req.params.id, b.client_request_id, b, async (c, actor) => {
      const inv = (await c.query("INSERT INTO room_invites(room_id, token_hash, created_by, expires_at, max_uses) VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval, $5) RETURNING id, expires_at",
        [req.params.id, sha256(token), actor.userId, String(b.expires_in_hours), b.max_uses])).rows[0];
      return { event: { type: "invite_created", subjectKind: "invite", subjectId: inv.id, payload: { max_uses: b.max_uses } }, response: { invite_id: inv.id, expires_at: inv.expires_at } };
    }, { ownerOnly: true });
    // The token is returned once and never stored in plain form; a replayed request cannot return it again.
    if (reply.statusCode === 200) return { ...res, url: null, note: "Replay: the invite token is only shown once. Create a new invite." };
    return { ...res, url: `${config.webOrigin}/invite#${token}` };
  });

  app.post("/v1/invites/accept", async (req, reply) => {
    const s = requireWrite(req);
    const b = parse(z.object({ token: z.string().min(16).max(64) }).strict(), req.body);
    await requireNotice(db, s.userId, "retention_and_visibility");
    let events: any[] = [];
    const out = await tx(db, s.userId, async (c) => {
      const inv = (await c.query(
        `UPDATE room_invites SET uses = uses + 1 WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now() AND uses < max_uses RETURNING room_id`, [sha256(b.token)])).rows[0];
      if (!inv) throw notFound();
      const existing = (await c.query("SELECT status FROM memberships WHERE room_id=$1 AND user_id=$2", [inv.room_id, s.userId])).rows[0];
      if (existing?.status === "active") throw conflict("already_member", "You are already a member of this room.");
      if (existing) await c.query("UPDATE memberships SET status='active', status_changed_at=now() WHERE room_id=$1 AND user_id=$2", [inv.room_id, s.userId]);
      else await c.query("INSERT INTO memberships(room_id, user_id, wallet_address, role) VALUES ($1,$2,$3,'participant')", [inv.room_id, s.userId, s.wallet]);
      await appendEvent(c, { roomId: inv.room_id, type: "member_joined", actor: actorOf(s), subjectKind: "member", subjectId: s.userId, payload: { wallet: s.wallet } });
      events = takePending(c);
      return { room_id: inv.room_id, role: "participant" };
    });
    broadcast(events);
    reply.code(200);
    return out;
  });
}

export async function roomState(db: Db, roomId: string) {
  const one = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rows;
  const room = (await one(
    `SELECT r.id, r.title, r.status, r.market_pda, r.created_at, r.last_seq::text AS last_seq, encode(r.last_event_hash,'hex') AS last_event_hash,
            m.name AS question, m.name_truncated, m.authority, m.end_ts, m.yes_mint, m.no_mint, a.label AS authority_label, a.status AS authority_status,
            c.decoded, c.slot, c.retrieved_at, c.rpc_label, c.stale
       FROM rooms r JOIN markets m ON m.pda=r.market_pda LEFT JOIN market_cache c ON c.market_pda=m.pda LEFT JOIN market_authorities a ON a.authority=m.authority
      WHERE r.id=$1`, [roomId]))[0];
  if (!room) throw notFound();
  const members = await one(`SELECT m.user_id, u.display_name, m.wallet_address AS wallet, m.role, m.status, m.joined_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.room_id=$1 ORDER BY m.joined_at`, [roomId]);
  const theses = await one(
    `SELECT t.id, t.side, t.author_user_id, t.author_wallet, t.created_at, t.retracted_at, t.current_rev,
            (SELECT json_agg(json_build_object('rev_no',r.rev_no,'title',r.title,'body',r.body,'confidence_bps',r.confidence_bps,'snapshot_id',r.snapshot_id,'created_at',r.created_at,'content_hash',encode(r.content_hash,'hex')) ORDER BY r.rev_no)
               FROM thesis_revisions r WHERE r.thesis_id=t.id) AS revisions,
            (SELECT json_agg(json_build_object('id',a.id,'text',a.text,'introduced_rev',a.introduced_rev,'withdrawn_in_rev',a.withdrawn_in_rev) ORDER BY a.introduced_rev, a.id)
               FROM assumptions a WHERE a.thesis_id=t.id) AS assumptions,
            (SELECT json_agg(json_build_object('evidence_id',te.evidence_id,'stance',te.stance,'linked_by',te.linked_by)) FROM thesis_evidence te WHERE te.thesis_id=t.id) AS evidence_links
       FROM theses t WHERE t.room_id=$1 ORDER BY t.created_at`, [roomId]);
  const evidence = await one(
    `SELECT e.id, e.kind, e.title, e.summary, e.author_user_id, e.author_wallet, e.snapshot_id, e.observed_field, e.source_url, e.author_stated_retrieved_at,
            e.quoted_content, encode(e.source_content_sha256,'hex') AS source_content_sha256, e.content_hash_origin, e.recorded_at, e.retracted_at,
            EXISTS (SELECT 1 FROM challenges c WHERE c.kind='dispute_evidence' AND c.target_id=e.id AND c.withdrawn_at IS NULL AND c.closed_at IS NULL) AS disputed
       FROM evidence e WHERE e.room_id=$1 ORDER BY e.created_at`, [roomId]);
  const challenges = await one(
    `SELECT c.id, c.kind, c.target_kind, c.target_id, c.body, c.evidence_id, c.author_user_id, c.author_wallet, c.created_at, c.withdrawn_at, c.closed_at,
            (SELECT json_agg(json_build_object('id',r.id,'body',r.body,'author_user_id',r.author_user_id,'author_wallet',r.author_wallet,'created_at',r.created_at) ORDER BY r.created_at)
               FROM challenge_responses r WHERE r.challenge_id=c.id) AS responses
       FROM challenges c WHERE c.room_id=$1 ORDER BY c.created_at`, [roomId]);
  const snapshots = await one(
    `SELECT id, market_pda, slot::text, retrieved_at, rpc_label, corroboration, secondary_observation, encode(hash,'hex') AS hash, label, captured_by, captured_wallet, created_at, decoded
       FROM market_snapshots WHERE room_id=$1 ORDER BY created_at`, [roomId]);
  const scenarios = await one(
    `SELECT s.id, s.name, s.author_user_id, s.author_wallet, s.parent_snapshot_id, s.parent_revision_id, s.root_snapshot_id, s.created_at,
            (SELECT json_agg(json_build_object('id',r.id,'rev_no',r.rev_no,'assumptions',r.assumptions,'config',r.config,'engine_version',r.engine_version,
                    'input_hash',encode(r.input_hash,'hex'),'created_at',r.created_at,
                    'simulation',(SELECT json_build_object('id',m.id,'output',m.output,'output_hash',encode(m.output_hash,'hex'),'engine_version',m.engine_version) FROM simulations m WHERE m.revision_id=r.id LIMIT 1))
                    ORDER BY r.rev_no) FROM scenario_revisions r WHERE r.scenario_id=s.id) AS revisions
       FROM scenarios s WHERE s.room_id=$1 ORDER BY s.created_at`, [roomId]);
  const groundings = await loadGroundings(db, scenarios.flatMap((s: any) => (s.revisions ?? []).map((r: any) => r.id)));
  for (const s of scenarios) for (const r of s.revisions ?? []) r.grounding = groundings.get(r.id) ?? null;
  const stated_updates = await loadStatedUpdates(db, roomId);
  const now = Math.floor(Date.now() / 1000);
  return {
    as_of_seq: room.last_seq,
    room: {
      id: room.id, title: room.title, status: room.status, created_at: room.created_at, last_event_hash: room.last_event_hash,
      market: {
        pda: room.market_pda, question: room.question, question_truncated: room.name_truncated, end_ts: room.end_ts,
        trust: trustOf(room.authority, room.authority_label ? { label: room.authority_label, status: room.authority_status } : undefined),
        state: room.decoded ? { ...stateSummary(room.decoded, now), provenance: { class: "observed", tier: "cache", slot: String(room.slot), retrieved_at: room.retrieved_at, source: `solana-devnet rpc:${room.rpc_label}`, stale: room.stale } } : null,
      },
    },
    members, theses, evidence, challenges,
    // Observed P(YES) of each snapshot at its own accrual time, computed by the pinned engine (not by the browser).
    snapshots: snapshots.map((x: any) => ({ ...x, probability_yes: stateSummary(x.decoded, x.decoded.last_accrual_ts).probability_yes, l_eff_at_capture: stateSummary(x.decoded, Math.floor(new Date(x.retrieved_at).getTime() / 1000)).l_eff })),
    scenarios, stated_updates,
  };
}

export { ApiError, hex };
