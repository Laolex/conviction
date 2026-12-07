import { createHash } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { canonicalJson } from "@conviction/pmamm";
import type { Db, Tx } from "./db";
import { tx } from "./db";
import { ApiError, bad, conflict, notFound } from "./errors";
import { appendEvent, broadcast, replayed, takePending, type Actor, type EventInput, type StoredEvent } from "./events";
import { checkCsrf, checkOrigin, type Session } from "./auth";

declare module "fastify" {
  interface FastifyRequest { session: Session | null }
}

export const NOTICE_VERSION = "1";
export const NOTICES = {
  retention_and_visibility:
    "Your contributions, and the wallet address that made them, are visible to every member of the room and are kept permanently. There is no deletion in this version. Do not post personal data.",
  devnet_and_resolution:
    "Conviction runs on Solana Devnet only, with test tokens. Markets are resolved by their creator. There is no oracle or dispute process, and Conviction does not verify outcomes.",
} as const;
export type NoticeKind = keyof typeof NOTICES;

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw bad("Request body is not valid.", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}

export function requireSession(req: FastifyRequest): Session {
  if (!req.session) throw new ApiError(401, "unauthenticated", "Sign in with your wallet first.");
  return req.session;
}

/** For state-changing requests: session + Origin + session-bound CSRF token (API 1.1). */
export function requireWrite(req: FastifyRequest): Session {
  checkOrigin(req);
  const s = requireSession(req);
  checkCsrf(req, s);
  return s;
}

export const actorOf = (s: Session): Actor => ({ userId: s.userId, wallet: s.wallet });

export async function requireNotice(db: Db | Tx, userId: string, kind: NoticeKind) {
  const r = await db.query("SELECT 1 FROM notice_acknowledgements WHERE user_id=$1 AND notice_kind=$2 AND notice_version=$3", [userId, kind, NOTICE_VERSION]);
  if (!r.rowCount) throw conflict("notice_required", "Please read and acknowledge the notice first.", { kind, version: NOTICE_VERSION, text: NOTICES[kind] });
}

export interface Membership { role: "owner" | "participant"; roomStatus: "open" | "closed"; marketPda: string }

/** Non-members get 404 (no existence leak, API 12 item 2). */
export async function membership(c: Db | Tx, roomId: string, userId: string, forUpdate = false): Promise<Membership> {
  if (!/^[0-9a-f-]{36}$/i.test(roomId)) throw notFound();
  const r = await c.query(
    `SELECT m.role, r.status, r.market_pda FROM memberships m JOIN rooms r ON r.id = m.room_id
      WHERE m.room_id = $1 AND m.user_id = $2 AND m.status = 'active' ${forUpdate ? "FOR UPDATE OF r" : ""}`,
    [roomId, userId],
  );
  if (!r.rows[0]) throw notFound();
  return { role: r.rows[0].role, roomStatus: r.rows[0].status, marketPda: r.rows[0].market_pda };
}

export const requestHash = (body: unknown) => createHash("sha256").update(canonicalJson(stripUndefined(body))).digest("hex");
function stripUndefined(v: any): any {
  if (Array.isArray(v)) return v.map(stripUndefined);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, typeof x === "number" && !Number.isInteger(x) ? String(x) : stripUndefined(x)]));
  return v;
}

/**
 * Idempotent room write (ARCH 5.5): replay returns the stored response; same id with a different body is 409.
 * `fn` does the domain writes and returns {event, response}; the event and the domain rows commit together.
 */
export async function roomWrite(
  db: Db, req: FastifyRequest, reply: FastifyReply, roomId: string, clientRequestId: string, body: unknown,
  fn: (c: Tx, actor: Actor, m: Membership) => Promise<{ event: Omit<EventInput, "roomId" | "actor" | "clientRequestId">; response: Record<string, unknown> }>,
  opts: { allowClosed?: boolean; ownerOnly?: boolean } = {},
) {
  const s = requireWrite(req);
  const actor = actorOf(s);
  const rh = requestHash(body);
  try {
    let events: StoredEvent[] = [];
    const out = await tx(db, s.userId, async (c) => {
      const m = await membership(c, roomId, s.userId, true);
      const prior = await replayed(c, roomId, actor, clientRequestId);
      if (prior) {
        if (prior.response?.request_hash !== rh) throw conflict("idempotency_conflict", "This client_request_id was already used with a different request.");
        return { replay: true, response: { ...prior.response.body, seq: prior.seq } };
      }
      if (!opts.allowClosed && m.roomStatus !== "open") throw conflict("room_closed", "This room is closed.");
      if (opts.ownerOnly && m.role !== "owner") throw new ApiError(403, "forbidden", "Only the room owner can do this.");
      const { event, response } = await fn(c, actor, m);
      const ev = await appendEvent(c, { ...event, roomId, actor, clientRequestId }, { request_hash: rh, body: response });
      events = takePending(c);
      return { replay: false, response: { ...response, seq: ev.seq } };
    });
    broadcast(events);
    if (out.replay) reply.header("Idempotent-Replay", "true").code(200);
    else reply.code(201);
    return out.response;
  } catch (e: any) {
    if (e?.code === "23505" && String(e?.constraint ?? "").includes("room_events_idem")) {
      // A concurrent duplicate committed first: return its stored response.
      const r = await db.query("SELECT response, seq::text FROM room_events WHERE room_id=$1 AND actor_user_id=$2 AND client_request_id=$3", [roomId, actor.userId, clientRequestId]);
      if (r.rows[0]) { reply.header("Idempotent-Replay", "true").code(200); return { ...r.rows[0].response.body, seq: r.rows[0].seq }; }
    }
    throw e;
  }
}

export const uuid = z.string().uuid();
export const clientRequestId = z.string().uuid();
export const hex = (b: Buffer | null | undefined) => (b ? Buffer.from(b).toString("hex") : null);
