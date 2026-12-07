import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { config } from "./config";
import type { Db } from "./db";
import { COOKIE, csrfToken, loadSession } from "./auth";
import { hub } from "./hub";

const MAX_REPLAY = 1000;

/** API 9: Origin + cookie at upgrade; first message must be hello with the CSRF token; events in seq order. */
export function wsRoutes(app: FastifyInstance, db: Db) {
  app.get("/v1/ws", { websocket: true }, async (socket: WebSocket, req) => {
    if (req.headers.origin !== config.webOrigin) { socket.close(1008, "origin"); return; }
    const session = await loadSession(db, req.cookies[COOKIE]);
    if (!session) { socket.close(1008, "unauthenticated"); return; }
    let helloed = false;
    const rooms = new Map<string, { lastSent: bigint; replaying: boolean; buffer: any[] }>();
    let msgs = 0;
    const rate = setInterval(() => { msgs = 0; }, 1000);
    const send = (o: unknown) => { if (socket.readyState === 1) socket.send(JSON.stringify(o)); };

    const deliver = (roomId: string, ev: any) => {
      const st = rooms.get(roomId);
      if (!st) return;
      if (st.replaying) { st.buffer.push(ev); return; }
      const seq = BigInt(ev.seq);
      if (seq <= st.lastSent) return;
      st.lastSent = seq;
      send({ t: "event", room_id: roomId, event: ev });
    };
    const off = hub.on(async (roomId, ev: any) => {
      if (!rooms.has(roomId)) return;
      if (ev.type === "member_removed" && ev.subject_id === session.userId) { rooms.delete(roomId); send({ t: "error", code: "not_member", room_id: roomId }); return; }
      deliver(roomId, ev);
    });

    socket.on("message", async (data) => {
      if (++msgs > 20) { socket.close(1008, "rate"); return; }
      if (data.toString().length > 4096) { socket.close(1009, "too large"); return; }
      let m: any;
      try { m = JSON.parse(data.toString()); } catch { send({ t: "error", code: "bad_message" }); return; }
      if (!helloed) {
        if (m.t === "hello" && m.csrf === csrfToken(session.id)) { helloed = true; send({ t: "hello_ok" }); }
        else socket.close(1008, "csrf");
        return;
      }
      if (m.t === "ping") { send({ t: "pong" }); return; }
      if (m.t === "unsubscribe") { rooms.delete(String(m.room_id)); return; }
      if (m.t === "subscribe") {
        const roomId = String(m.room_id ?? "");
        const after = /^\d+$/.test(String(m.after_seq ?? "0")) ? BigInt(m.after_seq ?? 0) : 0n;
        const mem = await db.query("SELECT 1 FROM memberships WHERE room_id=$1 AND user_id=$2 AND status='active'", [/^[0-9a-f-]{36}$/i.test(roomId) ? roomId : "00000000-0000-0000-0000-000000000000", session.userId]);
        if (!mem.rowCount) { send({ t: "error", code: "not_member", room_id: roomId }); return; }
        const st = { lastSent: after, replaying: true, buffer: [] as any[] };
        rooms.set(roomId, st);
        const head = (await db.query("SELECT last_seq::text FROM rooms WHERE id=$1", [roomId])).rows[0].last_seq;
        if (BigInt(head) - after > BigInt(MAX_REPLAY)) { rooms.delete(roomId); send({ t: "resync_required", room_id: roomId, reason: "gap_too_large", state_url: `/v1/rooms/${roomId}/state` }); return; }
        send({ t: "subscribed", room_id: roomId, head_seq: head, replay_from: String(after + 1n) });
        const r = await db.query(
          `SELECT room_id, seq::text, id, type, actor_user_id, actor_wallet, subject_kind, subject_id, payload, created_at, encode(event_hash,'hex') AS event_hash
             FROM room_events WHERE room_id=$1 AND room_events.seq > $2 ORDER BY room_events.seq`, [roomId, after.toString()]);
        for (const ev of r.rows) { st.lastSent = BigInt(ev.seq); send({ t: "event", room_id: roomId, event: ev }); }
        st.replaying = false;
        for (const ev of st.buffer.splice(0)) deliver(roomId, ev);
        send({ t: "replay_done", room_id: roomId, head_seq: st.lastSent.toString() });
      }
    });
    socket.on("close", () => { off(); clearInterval(rate); });
  });
}
