import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowRight, Camera, CheckCircle2, ChevronRight, Circle, Copy, Database, ExternalLink, Eye, FileText, FlaskConical,
  Globe2, Hash, History, Info, Layers3, Link2, MessageSquare, Plus, Radio, Send, Shield, ShieldCheck, TrendingDown, TrendingUp, Users, Zap,
} from "lucide-react";
import { api, crid, fmtTime, pct, question, short, usdc } from "../api";
import { CountUp, DisagreementPlot, Ring, SnapshotStrip } from "../viz";
import { Avatar, Corr, Err, Modal, NeedSignIn, Note, PageHeading, PanelHead, Prov, Tag, ago, copy, until, useAction, useRoute, useSession } from "./ui";
import { activeAssumptions, challengesOn, evLabel, isLive, isOpen, journeySteps, latest, member, snapP, who } from "./model";
import { Lab } from "./lab";
import { Scorecard, StatedUpdateBox } from "./updates";
import { SnapshotInspector } from "./snapshot";

// ------------------------------------------------------------------ data: canonical state from the server, live events over WS
function useRoom(roomId: string) {
  const { me } = useSession();
  const [state, setState] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [conn, setConn] = useState<"connecting" | "live" | "offline">("connecting");
  const [error, setError] = useState<unknown>(null);
  const lastSeq = useRef("0");
  const load = useCallback(async () => {
    try { setState(await api("GET", `/v1/rooms/${roomId}/state`)); }
    catch (e) { setError(e); }
  }, [roomId]);
  useEffect(() => { setState(null); setError(null); load(); }, [load]);
  useEffect(() => {
    if (!me) return;
    let ws: WebSocket | null = null, stop = false, delay = 1000, timer: any;
    const open = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/v1/ws`);
      ws.onopen = () => { ws!.send(JSON.stringify({ t: "hello", csrf: me.csrf_token })); };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.t === "hello_ok") ws!.send(JSON.stringify({ t: "subscribe", room_id: roomId, after_seq: lastSeq.current }));
        if (msg.t === "subscribed") { setConn("live"); delay = 1000; }
        if (msg.t === "event") {
          const ev = msg.event;
          if (BigInt(ev.seq) <= BigInt(lastSeq.current)) return;
          lastSeq.current = ev.seq;
          setEvents((x) => [...x, ev]);
          clearTimeout(timer); timer = setTimeout(load, 150); // no optimistic updates
        }
        if (msg.t === "resync_required") { lastSeq.current = "0"; setEvents([]); load(); }
      };
      ws.onclose = () => { setConn("offline"); if (!stop) setTimeout(open, delay = Math.min(delay * 2, 15000)); };
    };
    open();
    const ping = setInterval(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: "ping" })); }, 20000);
    return () => { stop = true; clearInterval(ping); ws?.close(); };
  }, [me, roomId, load]);
  return { state, events, conn, error, reload: load };
}

/** Full recorded event list (for the activity feed and the Activity tab); refetched when live events arrive. */
function useEvents(roomId: string, liveCount: number) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => { api("GET", `/v1/rooms/${roomId}/events?after_seq=0&limit=500`).then((r) => setItems(r.items)).catch(() => {}); }, [roomId, liveCount]);
  return items;
}

// ------------------------------------------------------------------ room shell
export function Room({ roomId, tab }: { roomId: string; tab: string }) {
  const { me } = useSession();
  const { go } = useRoute();
  const room = useRoom(roomId);
  const events = useEvents(roomId, room.events.length);
  const [thesisModal, setThesisModal] = useState<{ side: "YES" | "NO"; revise?: any } | null>(null);
  const [evidenceModal, setEvidenceModal] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeTarget | null>(null);
  if (!me) return <><PageHeading title="Conviction Room" /><NeedSignIn what="open this room" /></>;
  if (room.error) return <><PageHeading title="Conviction Room" /><Err e={room.error} /></>;
  if (!room.state) return <><PageHeading title="Loading room…" /><div className="room-grid">{[0, 1, 2].map((i) => <div key={i} className="panel skeleton tall" />)}</div></>;
  const s = room.state;
  const q = question(s.room.market.question, s.room.market.question_truncated);
  const isOwner = member(s, me.user.id)?.role === "owner";
  const live = s.theses.filter(isLive).length;
  const tabs: [string, string, number | null][] = [
    ["overview", "Overview", null], ["theses", "Theses", live], ["evidence", "Evidence", s.evidence.filter(isLive).length],
    ["scenarios", "Scenario Lab", s.scenarios.length], ["snapshot", "Snapshot", s.snapshots.length], ["activity", "Activity", null],
    ["verify", "Verification", null], ["execute", "Execute", null],
  ];
  const ctx: RoomCtx = { s, roomId, events, openThesis: (side, revise) => setThesisModal({ side, revise }), openEvidence: () => setEvidenceModal(true), openChallenge: setChallenge };
  const activeMembers = s.members.filter((m: any) => m.status === "active");
  return (
    <>
      <PageHeading eyebrow="CONVICTION ROOM" title={s.room.title} detail="Competing theses. Attributed evidence. Reproducible scenario analysis."
        actions={<>{isOwner && <InviteButton roomId={roomId} />}<button className="button button-secondary" onClick={() => go(`/rooms/${roomId}/scenarios`)}><FlaskConical size={15} /> Scenario Lab</button></>} />
      <div className="room-banner">
        <div className="sol-token">◎</div>
        <div className="room-banner-copy">
          <div className="room-kicker"><Tag tone={s.room.status === "open" ? "green" : "neutral"}>ROOM {s.room.status.toUpperCase()}</Tag><span className="mono">#{roomId.slice(0, 8)}</span><span>·</span><span><Users size={13} /> {activeMembers.length} participant{activeMembers.length === 1 ? "" : "s"}</span><span>·</span><span className={`conn conn-${room.conn}`}><i /> {room.conn}</span></div>
          <h2 title={q.cut ? "The on-chain name is limited to 64 bytes and appears cut off." : undefined}>{q.text}</h2>
          <p>Binary market · pm-AMM · ends {fmtTime(s.room.market.end_ts)} · resolved by its creator, no oracle; Conviction does not verify outcomes</p>
        </div>
        <div className="room-banner-right">
          <div className="member-stack">{activeMembers.slice(0, 4).map((m: any) => <Avatar key={m.user_id} name={m.display_name} wallet={m.wallet} you={m.user_id === me.user.id} />)}</div>
          <div className="banner-tags"><Tag tone="purple">DEVNET</Tag><Tag tone={s.room.market.trust.authority_status === "curated" ? "green" : "amber"}>{s.room.market.trust.authority_label ?? "creator"}</Tag></div>
        </div>
      </div>
      <div className="room-tabs" role="tablist">{tabs.map(([k, label, n]) => (
        <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => go(`/rooms/${roomId}${k === "overview" ? "" : `/${k}`}`)}>
          {label}{n !== null && <span>{n}</span>}
          {tab === k && <motion.div layoutId="tab-underline" className="tab-underline" />}
        </button>))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          {tab === "overview" && <Overview {...ctx} />}
          {tab === "theses" && <ThesesTab {...ctx} />}
          {tab === "evidence" && <EvidenceTab {...ctx} />}
          {tab === "scenarios" && <Lab s={s} roomId={roomId} />}
          {tab === "snapshot" && <SnapshotInspector s={s} roomId={roomId} />}
          {tab === "activity" && <ActivityTab {...ctx} />}
          {tab === "verify" && <VerifyTab {...ctx} />}
          {tab === "execute" && <ExecuteTab {...ctx} />}
        </motion.div>
      </AnimatePresence>
      <ThesisModal open={!!thesisModal} side={thesisModal?.side ?? "YES"} revise={thesisModal?.revise} s={s} roomId={roomId} onClose={() => setThesisModal(null)} />
      <Modal open={evidenceModal} eyebrow={`CONVICTION ROOM · #${roomId.slice(0, 8)}`} title="Add evidence" onClose={() => setEvidenceModal(false)}>
        <EvidenceForm s={s} roomId={roomId} done={() => setEvidenceModal(false)} />
      </Modal>
      <ChallengeModal target={challenge} s={s} roomId={roomId} onClose={() => setChallenge(null)} />
    </>
  );
}

interface RoomCtx { s: any; roomId: string; events: any[]; openThesis: (side: "YES" | "NO", revise?: any) => void; openEvidence: () => void; openChallenge: (t: ChallengeTarget) => void }

function InviteButton({ roomId }: { roomId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const act = useAction();
  return (
    <>
      <button className="button button-secondary" disabled={act.busy} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/invites`, { client_request_id: crid(), max_uses: 1, expires_in_hours: 48 })); if (r?.url) setUrl(r.url); }}><Link2 size={15} /> Invite</button>
      <Modal open={!!url} eyebrow="SINGLE-USE INVITE" title="Invite one participant" onClose={() => setUrl(null)}>
        <p className="modal-text">This link works once and expires in 48 hours. It is shown only now; Conviction stores only its hash.</p>
        <div className="hash-line"><code>{url}</code><button className="icon-button" onClick={() => copy(url!, "Invite link")}><Copy size={14} /></button></div>
        <button className="button button-primary button-full" onClick={() => copy(url!, "Invite link")}><Copy size={15} /> Copy link</button>
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ Overview (three columns, prototype layout, real data)
function Overview(ctx: RoomCtx) {
  const { s, roomId, events } = ctx;
  const { me } = useSession();
  const { go } = useRoute();
  const st = s.room.market.state;
  const p = st ? Number(st.probability_yes) : null;
  const snap = s.snapshots[s.snapshots.length - 1];
  const delta = p !== null && snap ? (p - snapP(snap)) * 100 : null;
  const theses = s.theses.filter(isLive);
  const [selThesis, setSelThesis] = useState<string | null>(theses[0]?.id ?? null);
  const evidence = s.evidence.filter(isLive);
  const [selEv, setSelEv] = useState<string | null>(evidence[0]?.id ?? null);
  const t = s.theses.find((x: any) => x.id === selThesis) ?? theses[0];
  const ev = s.evidence.find((x: any) => x.id === selEv) ?? evidence[0];
  const steps = journeySteps(s);
  const done = steps.filter((x) => x[1]).length;
  const next = steps.find((x) => !x[1]);
  const stances = theses.map((x: any) => { const r = latest(x); return { id: x.id, who: who(s, x.author_user_id, x.author_wallet), side: x.side, confidence: r.confidence_bps / 10000, title: r.title, mine: x.author_user_id === me!.user.id }; });
  const scen = s.scenarios.map((sc: any) => { const r = sc.revisions[sc.revisions.length - 1]; const o = r?.simulation?.output; return o ? { sc, r, start: Number((o.hypothetical_state ?? o.state_at_as_of).price), after: o.trades[0] ? Number(o.trades[0].price_after) : null, hyp: !!o.hypothetical_state } : null; }).filter(Boolean).slice(-3);
  const recent = [...events].slice(-5).reverse();
  return (
    <div className="room-grid">
      {/* ---------------- left */}
      <div className="column-stack">
        <section className="panel summary-panel">
          <PanelHead eyebrow="MARKET CONTEXT" title="Room summary" right={st ? <Prov kind="observed">CACHE</Prov> : undefined} />
          {st ? <>
            <div className="summary-price"><span>YES market price</span><strong><CountUp value={(p ?? 0) * 100} format={(v) => `${v.toFixed(1)}%`} /></strong>
              {delta !== null && Math.abs(delta) >= 0.05 && <span className={delta > 0 ? "positive" : "negative"} title="Change since the latest snapshot this room captured">{delta > 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />} {delta > 0 ? "+" : ""}{delta.toFixed(1)} pts</span>}</div>
            <div className="meter"><motion.span initial={{ width: 0 }} animate={{ width: `${(p ?? 0) * 100}%` }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} /></div>
            <div className="stat-grid">
              <div><span>NO price</span><strong>{pct(String(1 - (p ?? 0)))}</strong></div>
              <div><span>Depth L</span><strong>{Number(st.l_eff).toLocaleString()}</strong></div>
              <div><span>Market end</span><strong>{until(s.room.market.end_ts)}</strong></div>
              <div><span>Snapshots</span><strong>{s.snapshots.length ? `${s.snapshots.length} · @${snap.slot}` : "none"}</strong></div>
            </div>
            <div className="panel-foot"><span><Radio size={13} /> Cached market state · slot {st.provenance.slot}{st.provenance.stale ? " · STALE" : ""}</span><span>Updated {ago(st.provenance.retrieved_at)}</span></div>
          </> : <div className="empty-row">No cached state for this market.</div>}
        </section>

        <section className="panel trust-panel">
          <PanelHead title="Market trust" right={<Tag tone="amber">Creator resolved</Tag>} />
          <div className="trust-row"><div className="trust-icon"><Shield size={17} /></div><div><strong>Resolution authority</strong><span>{s.room.market.trust.note ?? "The market creator controls YES / NO resolution."}</span></div><a className="text-button" href={`https://solscan.io/account/${s.room.market.trust.authority}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Creator</a></div>
          <div className="trust-row"><div className="trust-icon blue"><Database size={17} /></div><div><strong>Market identity</strong><span>{snap ? "Identity fields at the latest snapshot" : "No snapshot yet"}</span></div>{snap ? <Corr c={snap.corroboration} /> : <Tag>—</Tag>}</div>
          <div className="trust-note"><Info size={14} /> A curated creator is not proof that a future resolution will be correct.</div>
        </section>

        <section className="panel thesis-panel" id="theses">
          <PanelHead eyebrow="COMPETING POSITIONS" title={<>Room theses <span className="count-badge">{theses.length}</span></>} right={<button className="button button-small button-secondary" onClick={() => ctx.openThesis("YES")}><Plus size={14} /> Add thesis</button>} />
          <AnimatePresence initial={false}>
            {theses.map((x: any) => <ThesisSummary key={x.id} t={x} s={s} selected={t?.id === x.id} onClick={() => setSelThesis(x.id)} />)}
          </AnimatePresence>
          {theses.length === 0 && <div className="empty-row">No theses yet. Argue YES or NO.</div>}
          <button className="add-dashed" onClick={() => ctx.openThesis(theses.some((x: any) => x.side === "YES") && !theses.some((x: any) => x.side === "NO") ? "NO" : "YES")}><Plus size={16} /> Submit a competing thesis</button>
        </section>
      </div>

      {/* ---------------- centre */}
      <div className="column-stack center-stack">
        <section className="panel">
          <PanelHead eyebrow="WHERE THE ROOM STANDS" title={<><Users size={17} /> Disagreement</>} right={<button className="button button-primary button-small" onClick={() => go(`/rooms/${roomId}/scenarios`)}><Zap size={14} /> Open Scenario Lab</button>} />
          <DisagreementPlot stances={stances} market={p} marketLabel={st ? `CACHE @${st.provenance.slot}` : "no cached state"} />
          {scen.length > 0 ? <div className="scenario-results">{scen.map((x: any, i: number) => {
            const d = x.after !== null ? (x.after - x.start) * 100 : null;
            return (
              <motion.button key={x.sc.id} className={`scenario-result ${["blue", "green", "orange"][i % 3]}-result`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 * i }} onClick={() => go(`/rooms/${roomId}/scenarios`)}>
                <span>{x.sc.name}</span><strong>{x.after !== null ? pct(String(x.after)) : pct(String(x.start))}</strong>
                <small>{d !== null ? `${d >= 0 ? "+" : ""}${d.toFixed(1)} pts from ${pct(String(x.start))} ${x.hyp ? "hyp." : "obs."}` : "no trade"} · r{x.r.rev_no}</small>
              </motion.button>);
          })}</div> : <div className="empty-row">No scenarios yet. Run one in the Scenario Lab.</div>}
          <div className="simulation-disclaimer"><Info size={13} /><span>Dots are participants' stated confidence (<b>CLAIM</b>). Scenario tiles are the YES price after one <b>SIMULATED</b> trade from a snapshot, not forecasts.</span></div>
        </section>

        <section className="panel evidence-panel" id="evidence">
          <PanelHead eyebrow="RESEARCH INPUTS" title={<>Evidence in this room <span className="count-badge">{evidence.length}</span></>} right={<button className="button button-small button-secondary" onClick={ctx.openEvidence}><Plus size={14} /> Add evidence</button>} />
          <AnimatePresence initial={false}>
            {evidence.slice(-4).reverse().map((e: any) => <EvidenceRow key={e.id} e={e} s={s} selected={ev?.id === e.id} onClick={() => setSelEv(e.id)} />)}
          </AnimatePresence>
          {evidence.length === 0 && <div className="empty-row">No evidence yet.</div>}
          {ev && <div className="evidence-detail">
            <div className="detail-label">SELECTED EVIDENCE · {ev.id.slice(0, 8).toUpperCase()}</div>
            <p>{ev.summary}</p>
            {ev.kind === "sourced" && <p className="muted small">Quoted by its author from <span className="mono">{ev.source_url}</span>. Conviction did not fetch or verify this content.</p>}
            <div className="evidence-actions">
              <button className="text-button" onClick={() => ctx.openChallenge({ kind: "evidence", evidence: ev })}>Dispute this evidence</button>
              <button className="text-button" onClick={() => go(`/rooms/${roomId}/evidence`)}>Full record <ChevronRight size={12} /></button>
              <button className="text-button" onClick={() => copy(ev.id, "Evidence reference")}>Copy reference <Copy size={12} /></button>
            </div>
          </div>}
        </section>
      </div>

      {/* ---------------- right */}
      <div className="column-stack">
        <section className="panel activity-panel">
          <PanelHead title="Room activity" right={<button className="text-button" onClick={() => go(`/rooms/${roomId}/activity`)}>View all</button>} />
          <div className="activity-feed">
            <AnimatePresence initial={false}>
              {recent.map((e) => (
                <motion.div key={e.seq} layout className="activity-item" initial={{ opacity: 0, x: -12, backgroundColor: "rgba(139,114,255,.16)" }} animate={{ opacity: 1, x: 0, backgroundColor: "rgba(139,114,255,0)" }} transition={{ duration: 0.5 }}>
                  <Avatar name={member(s, e.actor_user_id)?.display_name} wallet={e.actor_wallet} you={e.actor_user_id === me!.user.id} size="sm" />
                  <div><p><strong>{e.actor_user_id === me!.user.id ? "You" : who(s, e.actor_user_id, e.actor_wallet)}</strong> {evLabel(e)}</p><span>#{e.seq} · {ago(e.created_at)}</span></div>
                </motion.div>))}
            </AnimatePresence>
            {recent.length === 0 && <div className="empty-row">Nothing yet.</div>}
          </div>
          <div className="online-row"><span className="live-dot" /> {s.members.filter((m: any) => m.status === "active").length} members · <Prov kind="recorded" />
            <div className="online-faces">{s.members.slice(0, 3).map((m: any) => <Avatar key={m.user_id} name={m.display_name} wallet={m.wallet} size="sm" />)}</div></div>
        </section>

        <SnapshotCard s={s} roomId={roomId} />

        <section className="panel">
          <PanelHead title="Research progress" right={<Tag tone={done === steps.length ? "green" : "purple"}>{done}/{steps.length}</Tag>} />
          <div className="progress-block">
            <Ring done={done} total={steps.length} size={64} />
            <div className="checklist">{steps.map(([label, ok]) => <span key={label} className={ok ? "ok" : ""}>{ok ? <CheckCircle2 size={13} /> : <Circle size={13} />} {label}</span>)}</div>
          </div>
          <div className="muted small">{next ? <>Next: {next[2]}</> : <>Research complete. <button className="text-button" onClick={() => go(`/rooms/${roomId}/verify`)}>Verify it <ArrowRight size={12} /></button></>}</div>
        </section>

        {t && <section className="panel selected-panel">
          <PanelHead title="Selected thesis" right={<Tag tone={t.side === "YES" ? "green" : "red"}>{t.side}</Tag>} />
          <strong>{latest(t).title}</strong>
          <p>{latest(t).body.length > 220 ? `${latest(t).body.slice(0, 220)}…` : latest(t).body}</p>
          <div className="selected-links">
            <button onClick={() => ctx.openChallenge({ kind: "thesis", thesis: t })}><MessageSquare size={14} /> Challenge</button>
            <button onClick={() => go(`/rooms/${roomId}/scenarios`)}><FlaskConical size={14} /> Test in scenario</button>
            <button onClick={() => go(`/rooms/${roomId}/theses`)}><FileText size={14} /> Full thesis</button>
          </div>
        </section>}
      </div>
    </div>
  );
}

function ThesisSummary({ t, s, selected, onClick }: { t: any; s: any; selected: boolean; onClick: () => void }) {
  const r = latest(t);
  const ch = challengesOn(s, "thesis", t.id).length + activeAssumptions(t).reduce((n: number, a: any) => n + challengesOn(s, "assumption", a.id).length, 0);
  const c = r.confidence_bps / 100;
  return (
    <motion.button layout="position" className={`thesis-card ${selected ? "selected" : ""}`} onClick={onClick} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
      <div className="thesis-top"><Tag tone={t.side === "YES" ? "green" : "red"}>{t.side} THESIS</Tag><span className="thesis-id">rev {r.rev_no}</span></div>
      <strong>{r.title}</strong>
      <p>{r.body.length > 160 ? `${r.body.slice(0, 160)}…` : r.body}</p>
      <div className="thesis-bottom">
        <div className="confidence"><span>Confidence <Prov kind="claim" /></span><strong>{c.toFixed(0)}%</strong><div className="confidence-track"><motion.i initial={{ width: 0 }} animate={{ width: `${c}%` }} transition={{ duration: 0.8 }} style={{ background: t.side === "YES" ? "var(--green)" : "var(--red)" }} /></div></div>
        <div className="thesis-meta"><span><FileText size={12} />{(t.evidence_links ?? []).length} evidence</span><span><MessageSquare size={12} />{ch} challenges</span></div>
      </div>
      <div className="thesis-author"><Avatar name={member(s, t.author_user_id)?.display_name} wallet={t.author_wallet} size="sm" /> {who(s, t.author_user_id, t.author_wallet)} <span>· {ago(r.created_at ?? t.created_at)}</span></div>
    </motion.button>
  );
}

const evIcon = (k: string) => k === "observed" ? <Globe2 size={16} /> : k === "sourced" ? <FileText size={16} /> : <MessageSquare size={16} />;
const evTone = (k: string) => k === "observed" ? "ev-blue" : k === "sourced" ? "ev-green" : "ev-amber";
function EvidenceRow({ e, s, selected, onClick }: { e: any; s: any; selected: boolean; onClick: () => void }) {
  return (
    <motion.button layout="position" className={`evidence-row ${selected ? "selected" : ""}`} onClick={onClick} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
      <div className={`evidence-icon ${evTone(e.kind)}`}>{evIcon(e.kind)}</div>
      <div className="evidence-copy"><strong>{e.title}</strong>
        <span>{e.kind === "sourced" ? (() => { try { return new URL(e.source_url).host; } catch { return e.source_url; } })() : e.kind === "observed" ? `snapshot field ${e.observed_field}` : "participant statement"} · {who(s, e.author_user_id, e.author_wallet)}</span>
        <div className="evidence-meta"><Prov kind={e.kind} /> {e.disputed && <Tag tone="amber">DISPUTED</Tag>}<span>{ago(e.recorded_at)}</span></div></div>
      <ChevronRight size={16} className="muted-icon" />
    </motion.button>
  );
}

function SnapshotCard({ s, roomId }: { s: any; roomId: string }) {
  const { go } = useRoute();
  const [label, setLabel] = useState("");
  const act = useAction();
  const snap = s.snapshots[s.snapshots.length - 1];
  return (
    <section className="panel snapshot-card">
      <PanelHead title={<><Layers3 size={16} /> Latest snapshot</>} right={snap ? <Prov kind="observed">OBSERVED @{snap.slot}</Prov> : <Tag>None yet</Tag>} />
      {snap ? <>
        <div className="snapshot-visual"><div className="snapshot-glyph"><Hash size={27} /><span>STATE</span></div>
          <div><strong>{snap.label ?? "Snapshot"} · P(YES) {pct(String(snapP(snap)))}</strong><span>Slot {Number(snap.slot).toLocaleString()}</span><span>Captured {ago(snap.retrieved_at)} by {short(snap.captured_wallet)}</span></div></div>
        <div className="hash-line"><span>SHA-256</span><code>{snap.hash.slice(0, 6)}…{snap.hash.slice(-6)}</code><button className="icon-button" onClick={() => copy(snap.hash, "Snapshot hash")} aria-label="Copy hash"><Copy size={13} /></button></div>
        <div className="snapshot-status">
          <span><CheckCircle2 size={14} /> Record hash stored; recompute it on Verification</span>
          {snap.corroboration === "two_provider" ? <span><CheckCircle2 size={14} /> Identity fields matched on 2 configured providers</span> : <span className="warn"><AlertTriangle size={14} /> Identity checked on {snap.corroboration === "single_source" ? "1 provider" : "no second provider"}</span>}
          <span className="warn"><AlertTriangle size={14} /> Authenticity of volatile fields not established</span>
        </div>
        <SnapshotStrip points={s.snapshots.map((x: any) => ({ id: x.id, t: new Date(x.retrieved_at).getTime() / 1000, p: snapP(x), slot: String(x.slot), label: x.label ?? null, corroboration: x.corroboration }))} />
      </> : <div className="empty-row">Capture one so both sides argue from the same observed state.</div>}
      <div className="capture-row">
        <input placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
        <button className="button button-primary" disabled={act.busy || s.room.status !== "open"} onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/snapshots`, { client_request_id: crid(), ...(label ? { label } : {}) }), "Snapshot captured from the chain").then(() => setLabel(""))}>
          <Camera size={15} /> {act.busy ? "Reading chain…" : "Capture"}</button>
      </div>
      <div className="muted tiny">Reads the market fresh from Solana. Never copied from the cache.</div>
      <Err e={act.error} />
      {snap && <button className="button button-secondary button-full" onClick={() => go(`/rooms/${roomId}/snapshot`)}>Inspect snapshot <ArrowRight size={14} /></button>}
    </section>
  );
}

// ------------------------------------------------------------------ Theses tab (full records: assumptions, challenges, revisions)
function ThesesTab(ctx: RoomCtx) {
  const { s } = ctx;
  return (
    <>
    <Scorecard s={s} roomId={ctx.roomId} />
    <div className="board">
      {(["YES", "NO"] as const).map((side) => (
        <section key={side} className="column-stack">
          <div className={`side-head side-${side}`}><span>{side} theses</span><button className="button button-small button-secondary" onClick={() => ctx.openThesis(side)}><Plus size={14} /> New {side} thesis</button></div>
          <AnimatePresence initial={false}>
            {s.theses.filter((t: any) => t.side === side).sort((a: any, b: any) => Number(!!a.retracted_at) - Number(!!b.retracted_at)).map((t: any) => (
              <motion.div key={t.id} layout="position" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}>
                <ThesisCard t={t} {...ctx} />
              </motion.div>))}
          </AnimatePresence>
          {s.theses.filter((t: any) => t.side === side).length === 0 && <div className="panel empty-row">No {side} thesis yet.</div>}
        </section>
      ))}
    </div>
    </>
  );
}

function ThesisCard({ t, s, roomId, openThesis, openChallenge }: { t: any } & RoomCtx) {
  const { me } = useSession();
  const r = latest(t);
  const mine = t.author_user_id === me!.user.id;
  const act = useAction();
  const linked = (t.evidence_links ?? []).map((l: any) => ({ ...l, e: s.evidence.find((e: any) => e.id === l.evidence_id) })).filter((l: any) => l.e);
  const snap = s.snapshots.find((x: any) => x.id === r.snapshot_id);
  return (
    <div className={`panel thesis-full ${t.retracted_at ? "retracted" : ""}`}>
      <div className="thesis-top"><Tag tone={t.side === "YES" ? "green" : "red"}>{t.side} THESIS</Tag><span className="thesis-id">rev {r.rev_no}{t.revisions.length > 1 ? ` of ${t.revisions.length}` : ""}</span></div>
      <h3>{r.title}</h3>
      <div className="thesis-author"><Avatar name={member(s, t.author_user_id)?.display_name} wallet={t.author_wallet} size="sm" /> {who(s, t.author_user_id, t.author_wallet)} <span>· {fmtTime(r.created_at ?? t.created_at)}</span>{t.retracted_at && <Tag tone="amber">RETRACTED</Tag>}</div>
      <p className="body">{r.body}</p>
      <div className="confidence wide"><span>Confidence <Prov kind="claim" /></span><strong>{(r.confidence_bps / 100).toFixed(0)}%</strong><div className="confidence-track"><i style={{ width: `${r.confidence_bps / 100}%`, background: t.side === "YES" ? "var(--green)" : "var(--red)" }} /></div></div>
      {snap && <div className="muted small">Reasoned from snapshot {snap.label ?? ""} @{snap.slot}</div>}
      <div className="sub-label">ASSUMPTIONS</div>
      {activeAssumptions(t).length === 0 && <div className="muted small">None stated.</div>}
      <ul className="assumption-list">{activeAssumptions(t).map((a: any) => {
        const ch = challengesOn(s, "assumption", a.id), open = ch.filter(isOpen);
        return <li key={a.id}>
          <div className="row-between"><span>{a.text}</span>
            <span className="row-gap">{open.length ? <Tag tone="amber">{open.length} open challenge{open.length > 1 ? "s" : ""}</Tag> : ch.length ? <Tag tone="green">answered</Tag> : <span className="muted small">unchallenged</span>}
              <button className="text-button" onClick={() => openChallenge({ kind: "assumption", id: a.id, text: a.text })}><MessageSquare size={12} /> Challenge</button></span></div>
          {ch.map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
        </li>;
      })}</ul>
      {linked.length > 0 && <><div className="sub-label">EVIDENCE</div><ul className="assumption-list">{linked.map((l: any) => <li key={l.evidence_id}><Prov kind={l.e.kind} /> {l.e.title} <span className="muted">({l.stance})</span> {l.e.disputed && <Tag tone="amber">DISPUTED</Tag>}</li>)}</ul></>}
      {challengesOn(s, "thesis", t.id).map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
      {t.revisions.length > 1 && <details className="revisions"><summary>Earlier revisions ({t.revisions.length - 1})</summary>{t.revisions.slice(0, -1).reverse().map((x: any) => <div key={x.rev_no} className="rev-old"><b>rev {x.rev_no}</b> · {x.title} · {(x.confidence_bps / 100).toFixed(0)}% · {fmtTime(x.created_at)}<p>{x.body}</p></div>)}</details>}
      <StatedUpdateBox t={t} s={s} roomId={roomId} />
      <div className="card-actions">
        <button className="text-button" onClick={() => openChallenge({ kind: "thesis", thesis: t })}><MessageSquare size={13} /> Ask for clarification</button>
        <LinkEvidence t={t} s={s} roomId={roomId} />
        {mine && !t.retracted_at && <button className="button button-small button-secondary" onClick={() => openThesis(t.side, t)}>Revise</button>}
        {mine && !t.retracted_at && <button className="button button-small button-secondary" disabled={act.busy} onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/theses/${t.id}/retract`, { client_request_id: crid() }), "Thesis retracted")}>Retract</button>}
      </div>
      <Err e={act.error} />
    </div>
  );
}

function LinkEvidence({ t, s, roomId }: { t: any; s: any; roomId: string }) {
  const [eid, setEid] = useState("");
  const [stance, setStance] = useState("supports");
  const act = useAction();
  const options = s.evidence.filter(isLive);
  if (!options.length) return null;
  return (
    <span className="row-gap">
      <select className="select-small" value={eid} onChange={(e) => setEid(e.target.value)}><option value="">Link evidence…</option>{options.map((e: any) => <option key={e.id} value={e.id}>[{e.kind}] {e.title}</option>)}</select>
      {eid && <><select className="select-small" value={stance} onChange={(e) => setStance(e.target.value)}><option value="supports">supports</option><option value="contradicts">contradicts</option></select>
        <button className="button button-small button-secondary" onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/theses/${t.id}/evidence`, { client_request_id: crid(), evidence_id: eid, stance }), "Evidence linked"); if (r) setEid(""); }}>Link</button></>}
      <Err e={act.error} />
    </span>
  );
}

function ThesisModal({ open, side, revise, s, roomId, onClose }: { open: boolean; side: "YES" | "NO"; revise?: any; s: any; roomId: string; onClose: () => void }) {
  const { me } = useSession();
  const [f, setF] = useState<any>({});
  const [withdraw, setWithdraw] = useState<string[]>([]);
  const act = useAction();
  useEffect(() => {
    if (!open) return;
    const r = revise ? latest(revise) : null;
    setF({ side, title: r?.title ?? "", body: r?.body ?? "", conf: r ? r.confidence_bps / 100 : 60, assumptions: "", snap: s.snapshots[s.snapshots.length - 1]?.id ?? "" });
    setWithdraw([]); act.setError(null);
  }, [open]);
  const add = (f.assumptions ?? "").split("\n").map((x: string) => x.trim()).filter(Boolean).map((text: string) => ({ text }));
  const submit = async () => {
    const res = await act.run(() => revise
      ? api("POST", `/v1/rooms/${roomId}/theses/${revise.id}/revisions`, { client_request_id: crid(), title: f.title, body: f.body, confidence_bps: Math.round(f.conf * 100), ...(f.snap ? { snapshot_id: f.snap } : {}), add_assumptions: add, withdraw_assumption_ids: withdraw })
      : api("POST", `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side: f.side, title: f.title, body: f.body, confidence_bps: Math.round(f.conf * 100), ...(f.snap ? { snapshot_id: f.snap } : {}), assumptions: add }),
      revise ? "Revision published" : `${f.side} thesis published`);
    if (res) onClose();
  };
  return (
    <Modal open={open} eyebrow={`CONVICTION ROOM · #${roomId.slice(0, 8)}`} title={revise ? "Revise your thesis" : "Submit a thesis"} onClose={onClose}>
      {!revise && <div className="segmented">{(["YES", "NO"] as const).map((x) => <button key={x} className={`seg seg-${x} ${f.side === x ? "on" : ""}`} onClick={() => setF({ ...f, side: x })}>{x} thesis</button>)}</div>}
      <label className="field-label">Thesis statement<input placeholder="State the claim you want to investigate" value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={160} /></label>
      <label className="field-label">Reasoning<textarea rows={4} placeholder="Explain the causal logic and what could disprove this thesis…" value={f.body ?? ""} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={8000} /></label>
      <label className="field-label">Assumptions, one per line<textarea rows={2} placeholder="Others can challenge each assumption separately" value={f.assumptions ?? ""} onChange={(e) => setF({ ...f, assumptions: e.target.value })} /></label>
      {revise && activeAssumptions(revise).length > 0 && <div className="field-label">Withdraw assumptions<div className="chip-wrap">{activeAssumptions(revise).map((a: any) => <label key={a.id} className={`filter-chip ${withdraw.includes(a.id) ? "active" : ""}`}><input type="checkbox" checked={withdraw.includes(a.id)} onChange={(e) => setWithdraw(e.target.checked ? [...withdraw, a.id] : withdraw.filter((x) => x !== a.id))} /> {a.text}</label>)}</div></div>}
      <label className="field-label">Your confidence that {revise ? revise.side : f.side} is right <strong className="range-value">{f.conf}%</strong><input className="range-input" type="range" min={1} max={99} value={f.conf ?? 60} onChange={(e) => setF({ ...f, conf: Number(e.target.value) })} /></label>
      <label className="field-label">Reasoned from snapshot<select value={f.snap ?? ""} onChange={(e) => setF({ ...f, snap: e.target.value })}><option value="">none</option>{s.snapshots.map((x: any) => <option key={x.id} value={x.id}>{x.label ?? "snapshot"} @ {x.slot}</option>)}</select></label>
      <Note>Confidence is your own assessment (<b>CLAIM</b>), not a calibrated probability. Posting as {short(me?.wallet)}, visible to room members, kept permanently{revise ? "; the earlier revision stays visible" : ""}.</Note>
      <button className="button button-primary button-full" disabled={act.busy || !f.title || !f.body} onClick={submit}>{revise ? "Publish revision" : "Publish thesis"} <ArrowRight size={15} /></button>
      <Err e={act.error} />
    </Modal>
  );
}

// ------------------------------------------------------------------ challenges
type ChallengeTarget = { kind: "thesis"; thesis: any } | { kind: "evidence"; evidence: any } | { kind: "assumption"; id: string; text: string };

function ChallengeModal({ target, s, roomId, onClose }: { target: ChallengeTarget | null; s: any; roomId: string; onClose: () => void }) {
  const [body, setBody] = useState("");
  const [pick, setPick] = useState<string>("");
  const act = useAction();
  useEffect(() => { setBody(""); act.setError(null); setPick(target?.kind === "thesis" ? (activeAssumptions(target.thesis)[0]?.id ?? "thesis") : ""); }, [target]);
  if (!target) return <Modal open={false} title="" onClose={onClose}>{null}</Modal>;
  // Thesis target: challenge one of its assumptions, or ask the author for clarification on the thesis itself.
  const req = target.kind === "evidence" ? { kind: "dispute_evidence", target_kind: "evidence", target_id: target.evidence.id }
    : target.kind === "assumption" ? { kind: "challenge_assumption", target_kind: "assumption", target_id: target.id }
    : pick === "thesis" ? { kind: "request_clarification", target_kind: "thesis", target_id: target.thesis.id }
    : { kind: "challenge_assumption", target_kind: "assumption", target_id: pick };
  const title = target.kind === "evidence" ? "Dispute evidence" : target.kind === "assumption" ? "Challenge an assumption" : "Challenge or ask";
  return (
    <Modal open eyebrow={`CONVICTION ROOM · #${roomId.slice(0, 8)}`} title={title} onClose={onClose}>
      <div className="challenge-context">
        {target.kind === "evidence" && <><Prov kind={target.evidence.kind} /><p>{target.evidence.title}</p></>}
        {target.kind === "assumption" && <><Tag tone="purple">ASSUMPTION</Tag><p>{target.text}</p></>}
        {target.kind === "thesis" && <><Tag tone={target.thesis.side === "YES" ? "green" : "red"}>{target.thesis.side} THESIS</Tag><p>{latest(target.thesis).title}</p></>}
      </div>
      {target.kind === "thesis" && <div className="field-label">What are you responding to?
        <div className="radio-list">
          {activeAssumptions(target.thesis).map((a: any) => <label key={a.id} className={pick === a.id ? "on" : ""}><input type="radio" checked={pick === a.id} onChange={() => setPick(a.id)} /> Challenge assumption: {a.text}</label>)}
          <label className={pick === "thesis" ? "on" : ""}><input type="radio" checked={pick === "thesis"} onChange={() => setPick("thesis")} /> Ask the author for clarification</label>
        </div></div>}
      <label className="field-label">State the objection precisely<textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Identify the specific assumption, counter-evidence or alternative explanation…" /></label>
      <Note>Challenge the reasoning or evidence, not the participant. Visible to room members, kept permanently.</Note>
      <button className="button button-primary button-full" disabled={!body || act.busy || !req.target_id} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), ...req, body }), "Challenge posted"); if (r) onClose(); }}>Submit <Send size={14} /></button>
      <Err e={act.error} />
      {void s}
    </Modal>
  );
}

function ChallengeThread({ c, s, roomId }: { c: any; s: any; roomId: string }) {
  const { me } = useSession();
  const [reply, setReply] = useState("");
  const act = useAction();
  const closed = !isOpen(c);
  const kindLabel: Record<string, string> = { challenge_assumption: "challenges this assumption", dispute_evidence: "disputes this evidence", contradictory_evidence: "submits contradictory evidence", request_clarification: "asks for clarification" };
  return (
    <motion.div className={`thread ${closed ? "closed" : ""}`} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}>
      <div className="small"><b>{who(s, c.author_user_id, c.author_wallet)}</b> {kindLabel[c.kind]}: {c.body} {closed && <Tag tone="green">{c.closed_at ? "CLOSED BY CHALLENGER" : "WITHDRAWN"}</Tag>}</div>
      {(c.responses ?? []).map((r: any) => <div key={r.id} className="small reply">↳ <b>{who(s, r.author_user_id, r.author_wallet)}</b>: {r.body}</div>)}
      {!closed && <div className="thread-actions">
        <input placeholder="Respond" value={reply} onChange={(e) => setReply(e.target.value)} />
        <button className="button button-small button-secondary" disabled={!reply || act.busy} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/responses`, { client_request_id: crid(), body: reply })); if (r) setReply(""); }}>Reply</button>
        {c.author_user_id === me!.user.id && <><button className="button button-small button-secondary" onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/close`, { client_request_id: crid() }))}>Close (satisfied)</button>
          <button className="button button-small button-secondary" onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/withdraw`, { client_request_id: crid() }))}>Withdraw</button></>}
      </div>}
      <Err e={act.error} />
    </motion.div>
  );
}

// ------------------------------------------------------------------ Evidence tab
function EvidenceForm({ s, roomId, done }: { s: any; roomId: string; done?: () => void }) {
  const { me } = useSession();
  const [kind, setKind] = useState<"sourced" | "claim" | "observed">("sourced");
  const blank = () => ({ title: "", summary: "", source_url: "", author_stated_retrieved_at: new Date().toISOString().slice(0, 16), quoted_content: "", snapshot_id: s.snapshots[s.snapshots.length - 1]?.id ?? "", observed_field: "probability_yes" });
  const [f, setF] = useState<any>(blank);
  const act = useAction();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    const base = { client_request_id: crid(), kind, title: f.title, summary: f.summary };
    const body = kind === "sourced" ? { ...base, source_url: f.source_url, author_stated_retrieved_at: new Date(f.author_stated_retrieved_at).toISOString(), quoted_content: f.quoted_content }
      : kind === "observed" ? { ...base, snapshot_id: f.snapshot_id, observed_field: f.observed_field } : base;
    const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/evidence`, body), "Evidence added");
    if (r) { setF(blank()); done?.(); }
  };
  const help: Record<string, string> = { sourced: "Text you quote from a URL. Conviction stores its SHA-256 but does not fetch or verify it.", claim: "Your own statement. Others can dispute it.", observed: "Points at a field of a snapshot Conviction recorded from the chain." };
  return (
    <div className="stack-form">
      <div className="segmented">{(["sourced", "claim", "observed"] as const).map((k) => <button key={k} className={`seg ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{k.toUpperCase()}</button>)}</div>
      <div className="muted small">{help[kind]}</div>
      <label className="field-label">Evidence title<input placeholder="What does this evidence show?" value={f.title} onChange={set("title")} maxLength={160} /></label>
      <label className="field-label">Summary<textarea rows={3} value={f.summary} onChange={set("summary")} /></label>
      {kind === "sourced" && <>
        <label className="field-label">Source URL<input placeholder="https://…" value={f.source_url} onChange={set("source_url")} /></label>
        <label className="field-label">When you retrieved it<input type="datetime-local" value={f.author_stated_retrieved_at} onChange={set("author_stated_retrieved_at")} /></label>
        <label className="field-label">Exact text you are quoting<textarea rows={4} value={f.quoted_content} onChange={set("quoted_content")} /></label>
      </>}
      {kind === "observed" && <>
        {s.snapshots.length === 0 ? <Note>Capture a snapshot first.</Note> : <div className="field-grid">
          <label className="field-label">Snapshot<select value={f.snapshot_id} onChange={set("snapshot_id")}>{s.snapshots.map((x: any) => <option key={x.id} value={x.id}>{x.label ?? "snapshot"} @ {x.slot}</option>)}</select></label>
          <label className="field-label">Field<select value={f.observed_field} onChange={set("observed_field")}>{["probability_yes", "reserve_yes", "reserve_no", "l_eff", "end_ts", "resolved", "authority"].map((x) => <option key={x}>{x}</option>)}</select></label>
        </div>}
      </>}
      <Note icon={<Shield size={14} />}>Posting as {short(me?.wallet)}. Evidence is attributed, visible to room members and kept permanently. A linked URL is not independently verified.</Note>
      <button className="button button-primary button-full" disabled={act.busy || !f.title || !f.summary} onClick={submit}>Add evidence <ArrowRight size={15} /></button>
      <Err e={act.error} />
    </div>
  );
}

function EvidenceTab(ctx: RoomCtx) {
  const { s, roomId } = ctx;
  const { me } = useSession();
  const act = useAction();
  return (
    <div className="two-col">
      <section className="column-stack">
        <div className="legend-row"><Prov kind="observed" /> points at a snapshot Conviction recorded. <Prov kind="sourced" /> is text quoted by its author with a URL; Conviction did not fetch or verify it. <Prov kind="claim" /> is a participant's statement.</div>
        {s.evidence.length === 0 && <div className="panel empty-row">No evidence yet.</div>}
        <AnimatePresence initial={false}>
          {[...s.evidence].reverse().map((e: any) => (
            <motion.div key={e.id} layout="position" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`panel evidence-full ${e.retracted_at ? "retracted" : ""}`}>
              <div className="evidence-full-head"><div className={`evidence-icon ${evTone(e.kind)}`}>{evIcon(e.kind)}</div>
                <div className="evidence-copy"><strong>{e.title}</strong><span>{who(s, e.author_user_id, e.author_wallet)} · {fmtTime(e.recorded_at)}</span></div>
                <div className="row-gap"><Prov kind={e.kind} />{e.disputed && <Tag tone="amber">DISPUTED</Tag>}{e.retracted_at && <Tag tone="amber">RETRACTED</Tag>}</div></div>
              <p>{e.summary}</p>
              {e.kind === "sourced" && <>
                <blockquote>{e.quoted_content}</blockquote>
                <div className="small">Source: <a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" onClick={(ev) => { if (!confirm(`You are leaving Conviction for ${e.source_url}. Continue?`)) ev.preventDefault(); }}>{e.source_url} <ExternalLink size={11} /></a></div>
                <div className="muted small">Author says retrieved {fmtTime(e.author_stated_retrieved_at)} · text SHA-256 <span className="mono">{e.source_content_sha256.slice(0, 16)}…</span> (computed by Conviction over the quoted text). Conviction did not verify this content.</div>
              </>}
              {e.kind === "observed" && <div className="small">Field <b>{e.observed_field}</b> of snapshot <span className="mono">{short(e.snapshot_id, 6)}</span> <Prov kind="observed" /></div>}
              {challengesOn(s, "evidence", e.id).map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
              <div className="card-actions">
                <button className="text-button" onClick={() => ctx.openChallenge({ kind: "evidence", evidence: e })}><MessageSquare size={13} /> Dispute</button>
                <button className="text-button" onClick={() => copy(e.id, "Evidence reference")}><Copy size={12} /> Copy reference</button>
                {e.author_user_id === me!.user.id && !e.retracted_at && <button className="text-button" onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/evidence/${e.id}/retract`, { client_request_id: crid() }), "Evidence retracted")}>Retract</button>}
              </div>
            </motion.div>))}
        </AnimatePresence>
        <Err e={act.error} />
      </section>
      <aside className="panel sticky-panel"><PanelHead eyebrow="RESEARCH INPUT" title="Add evidence" /><EvidenceForm s={s} roomId={roomId} /></aside>
    </div>
  );
}

// ------------------------------------------------------------------ Activity (hash-chained timeline)
function ActivityTab({ s, events }: RoomCtx) {
  return (
    <section className="panel">
      <PanelHead eyebrow="RECORDED HISTORY" title={<><History size={17} /> Every contribution, in order</>} right={<Prov kind="recorded" />} />
      <p className="muted small">Each entry is hash-chained to the previous one inside Conviction's database. This detects edits but is not anchored outside Conviction.</p>
      <table className="data-table"><thead><tr><th>#</th><th>When</th><th>Who</th><th>What</th><th>Hash</th></tr></thead>
        <tbody>{[...events].reverse().map((e) => <tr key={e.seq}><td>{e.seq}</td><td>{fmtTime(e.created_at)}</td><td><span className="row-gap"><Avatar name={member(s, e.actor_user_id)?.display_name} wallet={e.actor_wallet} size="sm" /> {who(s, e.actor_user_id, e.actor_wallet)}</span></td><td>{evLabel(e)}</td><td className="mono">{e.event_hash.slice(0, 10)}…</td></tr>)}</tbody></table>
    </section>
  );
}

// ------------------------------------------------------------------ Verification
function VerifyTab({ s, roomId }: RoomCtx) {
  const [out, setOut] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const act = useAction();
  const run = async (key: string, path: string) => { setBusy(key); const r = await act.run(() => api("GET", path)); setBusy(null); if (r) setOut((o) => ({ ...o, [key]: r })); };
  const runAll = async () => {
    await run("chain", `/v1/verification/rooms/${roomId}/chain`);
    for (const x of s.snapshots) await run(`s:${x.id}`, `/v1/verification/snapshots/${x.id}`);
    for (const sc of s.scenarios) await run(`l:${sc.id}`, `/v1/verification/scenarios/${sc.id}/lineage`);
  };
  const Result = ({ ok, children }: { ok: boolean | null; children: any }) => <motion.div className={`integrity-item ${ok === false ? "bad" : ok === null ? "warning" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>{ok === false ? <AlertTriangle size={17} /> : ok === null ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}<div>{children}</div></motion.div>;
  return (
    <>
      <div className="verification-banner"><ShieldCheck size={22} /><div><strong>Verification is a set of separate checks, not a green badge.</strong>
        <p><Prov kind="observed" /> <Prov kind="hypothetical" /> <Prov kind="simulated" /> <Prov kind="recorded" /> <Prov kind="claim" /> <Prov kind="sourced" /> say what kind of statement a value is. <Corr c="two_provider" /> <Corr c="single_source" /> say how many configured RPC providers returned the same chain data (not proof of independent consensus). Results say what one check concluded.</p></div>
        <button className="button button-primary" disabled={!!busy} onClick={runAll}><ShieldCheck size={15} /> {busy ? "Checking…" : "Run all checks"}</button></div>
      <Err e={act.error} />
      <div className="verify-grid">
        <section className="panel">
          <PanelHead title={<><History size={16} /> Room history</>} right={<button className="button button-small button-secondary" disabled={!!busy} onClick={() => run("chain", `/v1/verification/rooms/${roomId}/chain`)}>Recompute hash chain</button>} />
          {out.chain ? <Result ok={out.chain.ok}><strong>{out.chain.ok ? "consistent" : `broken at #${out.chain.brokenAt}`} over {out.chain.events} events</strong><span>{out.chain.meaning}</span></Result> : <div className="muted small">Not checked yet.</div>}
        </section>
        {s.snapshots.map((x: any) => {
          const v = out[`s:${x.id}`];
          return (
            <section key={x.id} className="panel">
              <PanelHead title={<><Layers3 size={16} /> Snapshot {x.label ?? ""} @{x.slot}</>} right={<button className="button button-small button-secondary" disabled={!!busy} onClick={() => run(`s:${x.id}`, `/v1/verification/snapshots/${x.id}`)}>Check</button>} />
              <div className="mono small">{x.hash}</div>
              <div className="small">At capture: <Corr c={x.corroboration} /> read from {x.rpc_label}; identity cross-check by {x.secondary_observation?.operator ?? "none"} {x.secondary_observation?.answered ? `@ ${x.secondary_observation.slot}` : "(did not answer)"}</div>
              {v && <>
                <Result ok={v.integrity.result === "consistent"}><strong>Integrity: {v.integrity.result} <Prov kind="recorded" /></strong><span>{v.integrity.meaning}</span></Result>
                <Result ok={v.identity.result === "identity_match" ? (v.identity.corroboration === "two_provider" ? true : null) : v.identity.result === "unavailable" ? null : false}><strong>Identity consistency: {v.identity.result} <Corr c={v.identity.corroboration} /></strong><span>{v.identity.meaning} ({v.identity.providers.map((p: any) => `${p.operator}${p.answered ? ` @${p.slot}` : " no answer"}`).join(", ")})</span></Result>
                <Result ok={null}><strong>Authenticity: not established for volatile fields</strong><span>({v.authenticity.not_checkable.join(", ")}). {v.authenticity.text}</span></Result>
              </>}
              <a className="text-button" href={`https://solscan.io/account/${x.market_pda}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Inspect the market account on Solscan (Devnet) <ExternalLink size={12} /></a>
            </section>);
        })}
        {s.scenarios.map((sc: any) => {
          const v = out[`l:${sc.id}`];
          return (
            <section key={sc.id} className="panel">
              <PanelHead title={<><FlaskConical size={16} /> Scenario lineage: {sc.name}</>} right={<button className="button button-small button-secondary" disabled={!!busy} onClick={() => run(`l:${sc.id}`, `/v1/verification/scenarios/${sc.id}/lineage`)}>Recompute</button>} />
              {v ? <Result ok={v.result === "consistent" ? true : v.result === "inconsistent" ? false : null}><strong>{v.result} <Prov kind="recorded" /></strong>
                <span>{v.chain.map((n: any, i: number) => <span key={i}>{i ? " → " : ""}{n.kind === "snapshot" ? `snapshot @${n.slot} (${n.hash.slice(0, 8)}…)` : `${n.name} [${n.revisions.map((r: any) => `r${r.rev_no} ${r.output_hash.slice(0, 6)}…`).join(", ")}]`}</span>)}</span>
                <span className="muted">{v.meaning}</span></Result> : <div className="muted small">Not checked yet.</div>}
            </section>);
        })}
      </div>
      <div className="verification-cards">
        <div className="panel"><div className="verification-icon green"><CheckCircle2 size={18} /></div><h3>Intent matched</h3><p>A transaction matches a server-approved Conviction intent. Trading is not enabled in this build, so there are no transaction results here.</p><Tag>Not enabled</Tag></div>
        <div className="panel"><div className="verification-icon blue"><Eye size={18} /></div><h3>Observed on-chain</h3><p>Seeing a transaction on-chain does not prove it fulfilled a Conviction intent. Conviction does not review other transactions your wallet signs.</p></div>
        <div className="panel"><div className="verification-icon amber"><AlertTriangle size={18} /></div><h3>Provider disagreement</h3><p>When configured providers disagree, the result stays unresolved and is shown as <b>PROVIDERS DISAGREE</b>, never as a success.</p></div>
      </div>
    </>
  );
}

function ExecuteTab({ s }: RoomCtx) {
  return (
    <div className="panel portfolio-empty">
      <div className="empty-icon"><Shield size={25} /></div>
      <h3>Execute with your own wallet</h3>
      <p>Trading is <b>not enabled in this build</b>. Conviction's design builds the exact transaction on the server, shows a summary decoded from its bytes, lets only your wallet sign it, and relays it only if it matches what you reviewed. That safety path is specified and not yet built, so the app does not offer a trade button rather than offer a weaker one.</p>
      <p className="muted">The room cannot trade for anyone. Room support, theses and scenarios never create a trade.</p>
      <a className="button button-secondary" href={`https://solscan.io/account/${s.room.market.pda}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Market on Solscan (Devnet) <ExternalLink size={14} /></a>
    </div>
  );
}
