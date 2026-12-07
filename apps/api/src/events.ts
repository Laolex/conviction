import { createHash } from "node:crypto";
import { canonicalJson } from "@conviction/pmamm";
import type { Tx } from "./db";
import { hub } from "./hub";

export interface Actor { userId: string; wallet: string }

export interface EventInput {
  roomId: string;
  type: string;
  actor: Actor | null;
  subjectKind?: string;
  subjectId?: string;
  payload: Record<string, unknown>;
  clientRequestId?: string;
}

export interface StoredEvent {
  room_id: string; seq: string; id: string; type: string; actor_user_id: string | null; actor_wallet: string | null;
  subject_kind: string | null; subject_id: string | null; payload: unknown; created_at: string; event_hash: string;
}

const pending = new WeakMap<Tx, StoredEvent[]>();

/** Returns the stored response for a replayed client_request_id, or null. Call before doing the write. */
export async function replayed(c: Tx, roomId: string, actor: Actor, clientRequestId: string | undefined): Promise<{ response: any; seq: string } | null> {
  if (!clientRequestId) return null;
  const r = await c.query("SELECT response, seq::text FROM room_events WHERE room_id=$1 AND actor_user_id=$2 AND client_request_id=$3", [roomId, actor.userId, clientRequestId]);
  return r.rows[0] ? { response: r.rows[0].response, seq: r.rows[0].seq } : null;
}

/**
 * Append one event in the caller's transaction (ARCH 5.4). The room row lock serialises writers, so seq order = commit order.
 * event_hash = sha256(prev_hash || canonical_json(event)). Broadcast happens only after commit (see flush()).
 */
export async function appendEvent(c: Tx, e: EventInput, response?: unknown): Promise<StoredEvent> {
  const r = await c.query("UPDATE rooms SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq::text AS seq, last_event_hash", [e.roomId]);
  if (!r.rows[0]) throw new Error("room not found");
  const seq: string = r.rows[0].seq;
  const prev: Buffer | null = r.rows[0].last_event_hash;
  const id = (await c.query("SELECT gen_random_uuid() AS id, now() AS t")).rows[0];
  const createdAt = new Date(id.t).toISOString();
  const body = {
    room_id: e.roomId, seq, id: id.id, type: e.type,
    actor_user_id: e.actor?.userId ?? null, actor_wallet: e.actor?.wallet ?? null,
    subject_kind: e.subjectKind ?? null, subject_id: e.subjectId ?? null,
    payload: e.payload, created_at: createdAt,
  };
  const h = createHash("sha256");
  if (prev) h.update(prev);
  h.update(canonicalJson(body));
  const hash = h.digest();
  await c.query(
    `INSERT INTO room_events(room_id, seq, id, type, actor_user_id, actor_wallet, subject_kind, subject_id, payload, client_request_id, response, created_at, prev_hash, event_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [e.roomId, seq, id.id, e.type, body.actor_user_id, body.actor_wallet, body.subject_kind, body.subject_id, JSON.stringify(e.payload),
     e.clientRequestId ?? null, response === undefined ? null : JSON.stringify(response), createdAt, prev, hash],
  );
  await c.query("UPDATE rooms SET last_event_hash = $2 WHERE id = $1", [e.roomId, hash]);
  const ev: StoredEvent = { ...body, event_hash: hash.toString("hex") } as StoredEvent;
  const list = pending.get(c) ?? [];
  list.push(ev);
  pending.set(c, list);
  return ev;
}


/** Detach the events appended on this connection. Call INSIDE the transaction, then broadcast() after COMMIT.
 *  (Pool connections are reused, so the list must not be read after release.) */
export function takePending(c: Tx): StoredEvent[] {
  const list = pending.get(c) ?? [];
  pending.delete(c);
  return list;
}

export function broadcast(list: StoredEvent[]): void {
  for (const ev of list) hub.emit(ev.room_id, ev);
}

/** Recompute a room's hash chain (Conviction-recorded integrity check, TERM 5). */
export async function verifyChain(c: Tx | { query: Tx["query"] }, roomId: string): Promise<{ ok: boolean; events: number; brokenAt?: string }> {
  const r = await c.query("SELECT * FROM room_events WHERE room_id=$1 ORDER BY seq", [roomId]);
  let prev: Buffer | null = null;
  for (const row of r.rows) {
    const body = {
      room_id: row.room_id, seq: String(row.seq), id: row.id, type: row.type, actor_user_id: row.actor_user_id, actor_wallet: row.actor_wallet,
      subject_kind: row.subject_kind, subject_id: row.subject_id, payload: row.payload, created_at: new Date(row.created_at).toISOString(),
    };
    const h = createHash("sha256");
    if (prev) h.update(prev);
    h.update(canonicalJson(body));
    const d = h.digest();
    const prevOk = (prev === null && row.prev_hash === null) || (prev !== null && row.prev_hash && Buffer.compare(prev, row.prev_hash) === 0);
    if (!prevOk || Buffer.compare(d, row.event_hash) !== 0) return { ok: false, events: r.rows.length, brokenAt: String(row.seq) };
    prev = row.event_hash;
  }
  return { ok: true, events: r.rows.length };
}
