import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { api, ApiFailure, crid, fmtTime, pct, question, setCsrf, short, usdc } from "../api";
import { Toaster, toast } from "sonner";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { ArrowPlot, CountUp, DepthDecay, DisagreementPlot, Gauge, ImpactCurve, LineageTree, Ring, SnapshotStrip, Source, type CurvePoint, type TreeNode } from "../viz";
import {
  Camera, CheckCircle2, Circle, Compass, Copy, FlaskConical, GitBranch, History, LogOut, MessageSquareWarning,
  Plus, Scale, ShieldCheck, Users, Wallet, ArrowRight, FileText, Link2,
} from "lucide-react";

// ------------------------------------------------------------------ routing (tiny, pathname based)
const RouteCtx = createContext<{ path: string; go: (p: string) => void }>({ path: "/", go: () => {} });
function useRoute() { return useContext(RouteCtx); }
function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  const { go, path } = useRoute();
  return <a href={to} className={`${className ?? ""} ${path === to ? "active" : ""}`} onClick={(e) => { e.preventDefault(); go(to); }}>{children}</a>;
}

// ------------------------------------------------------------------ session
interface Me { user: { id: string; display_name: string | null }; wallet: string; csrf_token: string }
const SessionCtx = createContext<{ me: Me | null; refresh: () => Promise<void>; signIn: () => Promise<void>; signOut: () => Promise<void>; busy: boolean; error: string | null; walletMismatch: boolean }>(null as any);
const useSession = () => useContext(SessionCtx);

function SessionProvider({ children }: { children: ReactNode }) {
  const { publicKey, signMessage, connected } = useWallet();
  const [me, setMe] = useState<Me | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { const m = await api<Me>("GET", "/v1/me"); setMe(m); setCsrf(m.csrf_token); }
    catch { setMe(null); setCsrf(null); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const signIn = useCallback(async () => {
    setError(null);
    if (!publicKey || !signMessage) { setError("Connect a wallet that supports message signing (Phantom or Solflare)."); return; }
    setBusy(true);
    try {
      const address = publicKey.toBase58();
      const { nonce, message } = await api("POST", "/v1/auth/nonce", { address });
      const sig = await signMessage(new TextEncoder().encode(message));
      let bin = ""; sig.forEach((b) => (bin += String.fromCharCode(b)));
      const r = await api("POST", "/v1/auth/verify", { address, nonce, signature: btoa(bin) });
      setCsrf(r.csrf_token);
      await refresh();
    } catch (e: any) {
      // Wallet-side failures never reach the server (no signature was produced). Show what the wallet said.
      const name = e?.name ?? "Error";
      const detail = e?.error?.message ?? e?.message ?? String(e);
      console.error("sign-in failed", name, detail, e);
      const walletSide = /Wallet|Plugin|User rejected|rejected|closed/i.test(`${name} ${detail}`);
      setError(walletSide
        ? `Your wallet did not return a signature (${name}${detail && detail !== name ? `: ${detail}` : ""}). This often happens when the wallet was locked or first asked you to approve this site. Press "Sign in" again.`
        : `Sign-in failed: ${detail}`);
    }
    finally { setBusy(false); }
  }, [publicKey, signMessage, refresh]);
  const signOut = useCallback(async () => { await api("POST", "/v1/auth/logout").catch(() => {}); setMe(null); setCsrf(null); }, []);
  const walletMismatch = !!(me && connected && publicKey && publicKey.toBase58() !== me.wallet);
  return <SessionCtx.Provider value={{ me, refresh, signIn, signOut, busy, error, walletMismatch }}>{children}</SessionCtx.Provider>;
}

// ------------------------------------------------------------------ notices (API 1.7)
const NoticeCtx = createContext<(fn: () => Promise<any>) => Promise<any>>(async (fn) => fn());
function NoticeProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<{ kind: string; version: string; text: string; resolve: (ok: boolean) => void } | null>(null);
  const guard = useCallback(async (fn: () => Promise<any>) => {
    try { return await fn(); }
    catch (e) {
      if (e instanceof ApiFailure && e.code === "notice_required") {
        const ok = await new Promise<boolean>((resolve) => setPending({ kind: e.body.kind, version: e.body.version, text: e.body.text, resolve }));
        if (!ok) throw new Error("Notice not acknowledged.");
        await api("POST", `/v1/me/notices/${e.body.kind}/ack`, { version: e.body.version });
        return fn();
      }
      throw e;
    }
  }, []);
  return (
    <NoticeCtx.Provider value={guard}>
      {children}
      {pending && (
        <div className="modal-bg"><div className="modal">
          <h3>Before you continue</h3>
          <p>{pending.text}</p>
          <div className="row">
            <button className="primary" onClick={() => { pending.resolve(true); setPending(null); }}>I understand</button>
            <button onClick={() => { pending.resolve(false); setPending(null); }}>Cancel</button>
          </div>
        </div></div>
      )}
    </NoticeCtx.Provider>
  );
}
const useNoticeGuard = () => useContext(NoticeCtx);

// ------------------------------------------------------------------ badges (TERM 2 to 4)
const Badge = ({ kind, children }: { kind: string; children?: ReactNode }) => <span className={`badge b-${kind}`}>{children ?? kind.toUpperCase()}</span>;
const Observed = ({ slot }: { slot?: string | number }) => <Badge kind="observed">OBSERVED{slot ? ` @${slot}` : ""}</Badge>;
const corrLabel: Record<string, string> = { two_provider: "CHAIN · 2 PROVIDERS", single_source: "CHAIN · 1 PROVIDER", disagree: "PROVIDERS DISAGREE", none: "NO CHAIN DATA" };
const Corr = ({ c }: { c: string }) => <span className={`badge b-corr-${c}`}>{corrLabel[c] ?? c}</span>;
function Err({ e }: { e: unknown }) {
  if (!e) return null;
  const msg = e instanceof ApiFailure ? `${e.body?.title ?? e.message}${e.body?.fields?.length ? ` (${e.body.fields.map((f: any) => `${f.path}: ${f.message}`).join("; ")})` : ""}` : String((e as any)?.message ?? e);
  return <div className="err">{msg}</div>;
}
function useAction() {
  const guard = useNoticeGuard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { const r = await guard(fn); if (success) toast.success(success); return r; }
    catch (e) {
      setError(e);
      const msg = e instanceof ApiFailure ? e.body?.title ?? e.message : String((e as any)?.message ?? e);
      if (msg !== "Notice not acknowledged.") toast.error(msg);
      return undefined;
    } finally { setBusy(false); }
  }, [guard]);
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------ shell
function Shell({ children }: { children: ReactNode }) {
  const { me, signIn, signOut, busy, error, walletMismatch } = useSession();
  const { connected } = useWallet();
  const [health, setHealth] = useState<any>(null);
  useEffect(() => { api("GET", "/v1/healthz").then(setHealth).catch(() => setHealth(null)); }, []);
  return (
    <div className="app">
      <aside className="rail">
        <div className="brand"><Scale size={20} /> Conviction</div>
        <div className="tagline">Make disagreement productive, reproducible and verifiable.</div>
        <nav>
          <Link to="/"><Compass size={16} /> Discover</Link>
          <Link to="/rooms"><Users size={16} /> Rooms</Link>
          <Link to="/lab"><FlaskConical size={16} /> Scenario Lab</Link>
          <Link to="/portfolio"><Wallet size={16} /> Portfolio</Link>
          <Link to="/verify"><ShieldCheck size={16} /> Verification</Link>
        </nav>
        <div className="rail-foot">
          <div><Badge kind="devnet">DEVNET</Badge> genesis EtWT…ZBG</div>
          <div className="muted">Markets are resolved by their creator (not verified).</div>
          {health && <div className="muted">RPC: {health.providers.map((p: any) => `${p.operator} ${p.ok ? "ok" : "unavailable"}`).join(" · ")}</div>}
        </div>
      </aside>
      <main>
        <header className="topbar">
          <div className="muted">Collaborative research for on-chain markets. Everyone acts with their own wallet.</div>
          <div className="row">
            <WalletMultiButton />
            {me ? (
              <><span className="pill"><CheckCircle2 size={13} /> Signed in as {me.user.display_name ?? short(me.wallet)}</span><button className="icon-btn" onClick={signOut} title="Sign out"><LogOut size={15} /> Sign out</button></>
            ) : (
              <button className="primary" disabled={!connected || busy} onClick={signIn}>{busy ? "Check your wallet…" : "Sign in (message only)"}</button>
            )}
          </div>
        </header>
        {walletMismatch && <div className="warn">The connected wallet is not the wallet you signed in with. Sign out and sign in again before contributing.</div>}
        {error && <div className="err">{error}</div>}
        <div className="content">{children}</div>
      </main>
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </div>
  );
}

function NeedSignIn() {
  return <div className="card"><h3>Sign in to continue</h3><p>Connect Phantom or Solflare set to <b>Devnet</b>, then press “Sign in”. Signing in asks your wallet to sign a text message. It does not authorize any transaction.</p></div>;
}

// ------------------------------------------------------------------ Discover
function Discover() {
  const { me } = useSession();
  const { go } = useRoute();
  const [data, setData] = useState<any>(null);
  const [trust, setTrust] = useState<"curated" | "all">("curated");
  const [sel, setSel] = useState<any>(null);
  const [title, setTitle] = useState("");
  const act = useAction();
  useEffect(() => { api("GET", `/v1/markets?trust=${trust}`).then(setData).catch((e) => act.setError(e)); }, [trust]);
  const create = async () => {
    const r = await act.run(() => api("POST", "/v1/rooms", { client_request_id: crid(), market_pda: sel.pda, title: title || sel.question.slice(0, 120) }), "Room created");
    if (r) go(`/rooms/${r.id}`);
  };
  return (
    <div className="split">
      <section>
        <div className="hero card">
          <h1>Research a prediction market together. Disagree in the open. Decide on your own.</h1>
          <p className="muted">Conviction turns opinions about a Solana prediction market into structured, testable research that both sides can inspect.</p>
          <ol className="steps">
            <li><Users size={16} /><b>Open a room</b><span>Pick a live pm-AMM market and invite one other person.</span></li>
            <li><FileText size={16} /><b>Argue both sides</b><span>Post YES and NO theses with assumptions, evidence and challenges.</span></li>
            <li><Camera size={16} /><b>Freeze the facts</b><span>Capture a shared on-chain snapshot, hashed and cross-checked.</span></li>
            <li><GitBranch size={16} /><b>Test the what-ifs</b><span>Fork scenarios with the real AMM math and compare them.</span></li>
            <li><ShieldCheck size={16} /><b>Check everything</b><span>Recompute hashes, lineage and the room's history.</span></li>
          </ol>
        </div>
        <div className="row between"><h2>Live markets</h2>
          <label className="muted"><input type="checkbox" checked={trust === "all"} onChange={(e) => setTrust(e.target.checked ? "all" : "curated")} /> Show markets from other creators</label></div>
        <p className="muted">Live markets on the pm-AMM program (Solana Devnet). Values come from Conviction's server cache of chain reads; each card shows its slot and age.</p>
        <Err e={act.error} />
        {!data && <div className="muted">Loading…</div>}
        <div className="grid">
          {data?.items.map((m: any) => (
            <div key={m.pda} className={`card market ${sel?.pda === m.pda ? "selected" : ""}`} onClick={() => setSel(m)}>
              <div className="q" title={question(m.question, m.question_truncated).cut ? "The on-chain name is limited to 64 bytes and appears cut off." : undefined}>{question(m.question, m.question_truncated).text}</div>
              <div className="bar"><div style={{ width: `${Number(m.state.probability_yes) * 100}%` }} /></div>
              <div className="row between"><span className="big-prob">{pct(m.state.probability_yes)} <span className="muted small">YES</span></span><Badge kind="observed">CACHE · {m.state.provenance.age_seconds}s old</Badge></div>
              <div className="muted small">Ends {fmtTime(m.status.end_ts)} · depth L {Number(m.state.liquidity.l_eff).toLocaleString()} · rooms {m.rooms.count}</div>
              <div className="small muted"><Badge kind={m.trust.authority_status === "curated" ? "curated" : "unlisted"}>{m.trust.authority_status.toUpperCase()}</Badge> creator {short(m.trust.authority)}{m.trust.authority_label?.includes("not Conviction") ? " (third party)" : ""} · resolves the outcome</div>
            </div>
          ))}
        </div>
      </section>
      <aside className="panel">
        {!sel ? <div className="muted">Select a market to see its source and open a room.</div> : (
          <>
            <h3>{question(sel.question, sel.question_truncated).text}</h3>
            {question(sel.question, sel.question_truncated).cut && <div className="muted small">The on-chain name is limited to 64 bytes and appears cut off.</div>}
            <dl>
              <dt>Source</dt><dd>Solana Devnet · pm-AMM · slot {sel.state.provenance.slot} · retrieved {fmtTime(sel.state.provenance.retrieved_at)}</dd>
              <dt>Market</dt><dd className="mono">{sel.pda}</dd>
              <dt>Creator</dt><dd className="mono">{sel.trust.authority}</dd>
              <dt>Resolution</dt><dd>{sel.trust.note}</dd>
              <dt>Reserves (raw)</dt><dd>YES {Number(sel.state.liquidity.reserve_yes_raw).toLocaleString()} · NO {Number(sel.state.liquidity.reserve_no_raw).toLocaleString()}</dd>
            </dl>
            {me ? (sel.trust.authority_status === "curated" ? (
              <div className="stack">
                <input placeholder="Room title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
                <button className="primary" disabled={act.busy} onClick={create}><Plus size={15} /> Create a Conviction Room</button>
              </div>
            ) : <div className="muted">Rooms can only be opened on markets from curated creators.</div>) : <NeedSignIn />}
          </>
        )}
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ Rooms list
function Rooms() {
  const { me } = useSession();
  const [rooms, setRooms] = useState<any[] | null>(null);
  useEffect(() => { if (me) api("GET", "/v1/rooms").then((r) => setRooms(r.items)).catch(() => setRooms([])); }, [me]);
  if (!me) return <NeedSignIn />;
  return (
    <section>
      <h2>Your rooms</h2>
      <p className="muted">Rooms are invite-only. Create one from Discover, or open an invite link from a teammate.</p>
      {rooms?.length === 0 && <div className="card muted">No rooms yet.</div>}
      <div className="list">{rooms?.map((r) => (
        <Link key={r.id} to={`/rooms/${r.id}`} className="card row between">
          <div><b>{r.title}</b><div className="muted small">{r.market_question}</div></div>
          <div className="muted small">{r.members} members · {r.role} · {r.status} · last activity {fmtTime(r.last_activity)}</div>
        </Link>
      ))}</div>
    </section>
  );
}

// ------------------------------------------------------------------ Room (signature surface)
function useRoom(roomId: string) {
  const { me } = useSession();
  const [state, setState] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [conn, setConn] = useState<"connecting" | "live" | "offline">("connecting");
  const [error, setError] = useState<unknown>(null);
  const lastSeq = useRef("0");
  const load = useCallback(async () => {
    try { const s = await api("GET", `/v1/rooms/${roomId}/state`); setState(s); }
    catch (e) { setError(e); }
  }, [roomId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!me) return;
    let ws: WebSocket | null = null, stop = false, delay = 1000, timer: any;
    const open = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/v1/ws`);
      ws.onopen = () => { ws!.send(JSON.stringify({ t: "hello", csrf: me.csrf_token })); };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.t === "hello_ok") { ws!.send(JSON.stringify({ t: "subscribe", room_id: roomId, after_seq: lastSeq.current })); }
        if (msg.t === "subscribed") { setConn("live"); delay = 1000; }
        if (msg.t === "event") {
          const ev = msg.event;
          if (BigInt(ev.seq) <= BigInt(lastSeq.current)) return;
          lastSeq.current = ev.seq;
          setEvents((x) => [...x, ev]);
          clearTimeout(timer); timer = setTimeout(load, 150); // canonical state from the server; no optimistic updates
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

function Room({ roomId, tab }: { roomId: string; tab: string }) {
  const { me } = useSession();
  const room = useRoom(roomId);
  if (!me) return <NeedSignIn />;
  if (room.error) return <Err e={room.error} />;
  if (!room.state) return <div className="muted">Loading room…</div>;
  const s = room.state;
  const tabs = [["dissent", "Dissent"], ["evidence", "Evidence"], ["scenarios", "Scenario Lab"], ["timeline", "Timeline"], ["verify", "Verification"], ["execute", "Execute"]];
  return (
    <div>
      <div className="context card">
        <div className="row between">
          <div>
            <div className="muted small">ROOM · {s.room.status}</div>
            <h2 style={{ margin: "2px 0" }}>{s.room.title}</h2>
            <div>{question(s.room.market.question, s.room.market.question_truncated).text} <span className="muted small">· ends {fmtTime(s.room.market.end_ts)}</span></div>
          </div>
          <div className="stack right">
            <div><Badge kind="devnet">DEVNET</Badge> <Badge kind={s.room.market.trust.authority_status}>{s.room.market.trust.authority_label ?? "creator"}</Badge></div>
            <div className="small muted">Resolved by its creator. No oracle. Conviction does not verify outcomes.</div>
            <div className="small">Live: <span className={`dot ${room.conn}`} /> {room.conn}</div>
          </div>
        </div>
        <div className="row members">{s.members.map((m: any) => <span key={m.user_id} className="pill">{m.display_name ?? short(m.wallet)} · {m.role}{m.wallet === me.wallet ? " (you)" : ""}</span>)}<InviteButton roomId={roomId} isOwner={s.members.find((m: any) => m.user_id === me.user.id)?.role === "owner"} /></div>
        <div className="tabs">{tabs.map(([k, label]) => <Link key={k} to={`/rooms/${roomId}${k === "dissent" ? "" : `/${k}`}`} className={`tab ${tab === k ? "on" : ""}`}>{label}</Link>)}</div>
      </div>
      <Journey s={s} roomId={roomId} />
      {tab === "dissent" && <><RoomOverview s={s} roomId={roomId} live={room.events} /><Dissent s={s} roomId={roomId} /></>}
      {tab === "evidence" && <EvidencePanel s={s} roomId={roomId} />}
      {tab === "scenarios" && <Lab s={s} roomId={roomId} />}
      {tab === "timeline" && <Timeline roomId={roomId} live={room.events} />}
      {tab === "verify" && <VerifyRoom s={s} roomId={roomId} />}
      {tab === "execute" && <Execute s={s} />}
    </div>
  );
}

function journeySteps(s: any): [string, boolean, string][] {
  const live = (x: any) => !x.retracted_at;
  return [
    ["Two participants", s.members.filter((m: any) => m.status === "active").length >= 2, "Invite a second person with the Invite button."],
    ["Shared snapshot", s.snapshots.length > 0, "Capture a snapshot so both of you reason from the same observed state."],
    ["YES thesis", s.theses.some((t: any) => t.side === "YES" && live(t)), "Someone argues YES on the Dissent tab."],
    ["NO thesis", s.theses.some((t: any) => t.side === "NO" && live(t)), "Someone argues NO on the Dissent tab."],
    ["Evidence", s.evidence.some(live), "Add sourced, observed or claim evidence."],
    ["A challenge", s.challenges.length > 0, "Challenge an assumption or dispute evidence."],
    ["Competing scenarios", s.scenarios.length >= 2, "Run at least two scenarios from the snapshot in the Scenario Lab."],
  ];
}

function Journey({ s, roomId }: { s: any; roomId: string }) {
  const steps = journeySteps(s);
  const done = steps.filter((x) => x[1]).length;
  const next = steps.find((x) => !x[1]);
  return (
    <div className="journey">
      <Ring done={done} total={steps.length} size={52} />
      <div className="stack" style={{ gap: 6, minWidth: 0 }}>
        <div className="journey-steps">{steps.map(([label, ok]) => (
          <motion.span key={label} layout className={`jstep ${ok ? "ok" : ""}`} animate={ok ? { scale: [1, 1.08, 1] } : {}} transition={{ duration: 0.35 }}>
            {ok ? <CheckCircle2 size={14} /> : <Circle size={14} />} {label}</motion.span>))}</div>
        <div className="small muted">{done}/{steps.length} research steps · {next ? <>Next: {next[2]}</> : <>Research complete. <Link to={`/rooms/${roomId}/verify`}>Verify it <ArrowRight size={12} /></Link></>}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Room overview (animated bento)
const evLabel = (e: any) => `${e.type.replace(/_/g, " ")}${e.payload?.title ? ` · ${e.payload.title}` : ""}${e.payload?.kind ? ` · ${e.payload.kind}` : ""}`;

function RoomOverview({ s, roomId, live }: { s: any; roomId: string; live: any[] }) {
  const { me } = useSession();
  const [recent, setRecent] = useState<any[]>([]);
  useEffect(() => { api("GET", `/v1/rooms/${roomId}/events?after_seq=0&limit=500`).then((r) => setRecent(r.items.slice(-5).reverse())).catch(() => {}); }, [roomId, live.length]);
  const st = s.room.market.state;
  const p = st ? Number(st.probability_yes) : null;
  const marketLabel = st ? `CACHE @${st.provenance.slot}` : "no cached state";
  const stances = s.theses.filter((t: any) => !t.retracted_at).map((t: any) => {
    const r = latest(t);
    return { id: t.id, who: who(s, t.author_user_id, t.author_wallet), side: t.side, confidence: r.confidence_bps / 10000, title: r.title, mine: t.author_user_id === me!.user.id };
  });
  const points = s.snapshots.map((x: any) => ({ id: x.id, t: new Date(x.retrieved_at).getTime() / 1000, p: Number(x.probability_yes ?? probOf(x.decoded)), slot: String(x.slot), label: x.label ?? null, corroboration: x.corroboration }));
  return (
    <>
      <div className="bento">
        <motion.div className="tile hero-tile" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="muted small">Market P(YES) now</div>
          {p !== null ? <>
            <Gauge p={p} size={190} />
            <div className="hero-num"><CountUp value={p * 100} format={(v) => `${v.toFixed(1)}%`} /></div>
            <div className="small"><Badge kind="observed">CACHE</Badge> {st.provenance.stale && <Badge kind="warn">STALE</Badge>} <span className="muted">slot {st.provenance.slot}</span></div>
          </> : <div className="muted">No cached state.</div>}
        </motion.div>
        <motion.div className="tile span2" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 }}>
          <SnapshotStrip points={points} />
        </motion.div>
        <motion.div className="tile feed" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
          <div className="row between"><b>Room activity</b><Badge kind="recorded">RECORDED</Badge></div>
          <ul className="feed-list">
            <AnimatePresence initial={false}>
              {recent.map((e) => (
                <motion.li key={e.seq} layout initial={{ opacity: 0, x: -14, backgroundColor: "rgba(129,140,248,.18)" }} animate={{ opacity: 1, x: 0, backgroundColor: "rgba(129,140,248,0)" }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}>
                  <span className="feed-who">{who(s, e.actor_user_id, e.actor_wallet)}</span> <span className="feed-what">{evLabel(e)}</span>
                  <span className="muted tiny">#{e.seq} · {fmtTime(e.created_at)}</span>
                </motion.li>))}
            </AnimatePresence>
          </ul>
          {recent.length === 0 && <div className="muted small">Nothing yet.</div>}
          <Link to={`/rooms/${roomId}/timeline`} className="small">Full timeline →</Link>
        </motion.div>
      </div>
      <DisagreementPlot stances={stances} market={p} marketLabel={marketLabel} />
    </>
  );
}

function InviteButton({ roomId, isOwner }: { roomId: string; isOwner: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const act = useAction();
  if (!isOwner) return null;
  return (
    <span className="row">
      <button disabled={act.busy} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/invites`, { client_request_id: crid(), max_uses: 1, expires_in_hours: 48 })); if (r?.url) setUrl(r.url); }}><Link2 size={14} /> Invite</button>
      {url && <span className="small row">Single-use link, shown once: <input readOnly value={url} onFocus={(e) => e.target.select()} style={{ width: 300 }} />
        <button className="icon-btn" onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Invite link copied"), () => toast.error("Copy failed; select the link and copy it"))}><Copy size={14} /> Copy</button></span>}
      <Err e={act.error} />
    </span>
  );
}

const activeAssumptions = (t: any) => (t.assumptions ?? []).filter((a: any) => !a.withdrawn_in_rev);
const latest = (t: any) => t.revisions[t.revisions.length - 1];
const who = (s: any, uid: string, wallet: string) => { const m = s.members.find((x: any) => x.user_id === uid); return m?.display_name ?? short(wallet); };

function Dissent({ s, roomId }: { s: any; roomId: string }) {
  const snap = s.snapshots[s.snapshots.length - 1];
  return (
    <div className="board">
      {(["YES", "NO"] as const).map((side) => (
        <section key={side} className="col">
          <h3 className={`side ${side}`}>{side} theses</h3>
          <AnimatePresence initial={false}>
            {s.theses.filter((t: any) => t.side === side).sort((a: any, b: any) => Number(!!a.retracted_at) - Number(!!b.retracted_at)).map((t: any) => (
              <motion.div key={t.id} layout="position" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}>
                <ThesisCard t={t} s={s} roomId={roomId} />
              </motion.div>))}
          </AnimatePresence>
          <ThesisComposer side={side} roomId={roomId} snapshots={s.snapshots} />
        </section>
      ))}
      <aside className="col rail-right">
        <MarketBox s={s} roomId={roomId} />
        <div className="card">
          <h4>Pinned snapshot</h4>
          {snap ? (
            <div className="small">
              <Observed slot={snap.slot} /> <Corr c={snap.corroboration} />
              <div>P(YES) at capture {pct(probOf(snap.decoded))} · {snap.label ?? ""}</div>
              <div className="mono">hash {snap.hash.slice(0, 16)}…</div>
              <div className="muted">captured by {short(snap.captured_wallet)} · {fmtTime(snap.retrieved_at)}</div>
            </div>
          ) : <div className="muted small">No snapshot yet. Capture one so both of you reason from the same observed state.</div>}
        </div>
        <div className="card small">
          <h4>Scenarios</h4>
          {s.scenarios.length === 0 ? <div className="muted">None yet.</div> : s.scenarios.map((sc: any) => (
            <div key={sc.id}>{sc.parent_revision_id ? "↳ " : ""}{sc.name} <span className="muted">by {short(sc.author_wallet)}</span></div>
          ))}
          <Link to={`/rooms/${roomId}/scenarios`}>Open Scenario Lab →</Link>
        </div>
      </aside>
    </div>
  );
}

function probOf(decoded: any) {
  // display only: Phi((y-x)/L_eff) at the snapshot's accrual time
  const x = Number(decoded.reserve_yes), y = Number(decoded.reserve_no), L = Number(decoded.l_zero) * Math.sqrt(Math.max(decoded.end_ts - decoded.last_accrual_ts, 1));
  const z = (y - x) / L;
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return String(z > 0 ? 1 - p : p);
}

function MarketBox({ s, roomId }: { s: any; roomId: string }) {
  const [label, setLabel] = useState("");
  const act = useAction();
  const st = s.room.market.state;
  return (
    <div className="card">
      <h4>Market now</h4>
      {st ? <div className="small">
        <div>P(YES) {pct(st.probability_yes)} <Badge kind="observed">CACHE</Badge> {st.provenance.stale && <Badge kind="warn">STALE</Badge>}</div>
        <div className="muted">slot {st.provenance.slot} · {fmtTime(st.provenance.retrieved_at)} · {st.provenance.source}</div>
        <div className="muted">depth L {Number(st.l_eff).toLocaleString()}</div>
      </div> : <div className="muted">No cached state.</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <input placeholder="Snapshot label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
        <button className="primary" disabled={act.busy || s.room.status !== "open"} onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/snapshots`, { client_request_id: crid(), ...(label ? { label } : {}) }), "Snapshot captured from the chain").then(() => setLabel(""))}>
          <Camera size={15} /> {act.busy ? "Reading chain…" : "Capture snapshot"}</button>
      </div>
      <div className="muted small">Reads the market fresh from Solana. Never copied from the cache.</div>
      <Err e={act.error} />
    </div>
  );
}

function ThesisCard({ t, s, roomId }: { t: any; s: any; roomId: string }) {
  const { me } = useSession();
  const r = latest(t);
  const mine = t.author_user_id === me!.user.id;
  const [revising, setRevising] = useState(false);
  const act = useAction();
  const challengesOn = (kind: string, id: string) => s.challenges.filter((c: any) => c.target_kind === kind && c.target_id === id);
  const linked = (t.evidence_links ?? []).map((l: any) => ({ ...l, e: s.evidence.find((e: any) => e.id === l.evidence_id) })).filter((l: any) => l.e);
  return (
    <div className={`card thesis ${t.retracted_at ? "retracted" : ""}`}>
      <div className="row between"><b>{r.title}</b><span className="muted small">{who(s, t.author_user_id, t.author_wallet)} · rev {r.rev_no}</span></div>
      <p className="body">{r.body}</p>
      <div className="small">Confidence {(r.confidence_bps / 100).toFixed(0)}% <Badge kind="claim">CLAIM</Badge> {t.retracted_at && <Badge kind="warn">RETRACTED</Badge>}</div>
      <div className="small"><b>Assumptions</b>
        {activeAssumptions(t).length === 0 && <span className="muted"> none stated</span>}
        <ul>{activeAssumptions(t).map((a: any) => {
          const ch = challengesOn("assumption", a.id);
          const open = ch.filter((c: any) => !c.withdrawn_at && !c.closed_at);
          return <li key={a.id}>{a.text} {open.length ? <Badge kind="warn">{open.length} open challenge{open.length > 1 ? "s" : ""}</Badge> : ch.length ? <Badge kind="ok">answered</Badge> : <span className="muted">unchallenged</span>}
            <ChallengeBox targetKind="assumption" targetId={a.id} kind="challenge_assumption" roomId={roomId} label="Challenge" />
            {ch.map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
          </li>;
        })}</ul>
      </div>
      {linked.length > 0 && <div className="small"><b>Evidence</b><ul>{linked.map((l: any) => <li key={l.evidence_id}><Badge kind={l.e.kind}>{l.e.kind.toUpperCase()}</Badge> {l.e.title} <span className="muted">({l.stance})</span>{l.e.disputed && <Badge kind="warn">DISPUTED</Badge>}</li>)}</ul></div>}
      <div className="row small">
        <ChallengeBox targetKind="thesis" targetId={t.id} kind="request_clarification" roomId={roomId} label="Ask for clarification" />
        <LinkEvidence t={t} s={s} roomId={roomId} />
        {mine && !t.retracted_at && <button onClick={() => setRevising(!revising)}>Revise</button>}
        {mine && !t.retracted_at && <button disabled={act.busy} onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/theses/${t.id}/retract`, { client_request_id: crid() }))}>Retract</button>}
      </div>
      {challengesOn("thesis", t.id).map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
      {revising && <ThesisComposer side={t.side} roomId={roomId} snapshots={s.snapshots} revise={t} done={() => setRevising(false)} />}
      <Err e={act.error} />
    </div>
  );
}

function ThesisComposer({ side, roomId, snapshots, revise, done }: { side: "YES" | "NO"; roomId: string; snapshots: any[]; revise?: any; done?: () => void }) {
  const { me } = useSession();
  const [open, setOpen] = useState(!!revise);
  const r = revise ? latest(revise) : null;
  const [title, setTitle] = useState(r?.title ?? "");
  const [body, setBody] = useState(r?.body ?? "");
  const [conf, setConf] = useState(r ? r.confidence_bps / 100 : 60);
  const [assumptions, setAssumptions] = useState("");
  const [snap, setSnap] = useState<string>(snapshots[snapshots.length - 1]?.id ?? "");
  const [withdraw, setWithdraw] = useState<string[]>([]);
  const act = useAction();
  if (!open) return <button className="ghost" onClick={() => setOpen(true)}><Plus size={14} /> New {side} thesis</button>;
  const add = assumptions.split("\n").map((x) => x.trim()).filter(Boolean).map((text) => ({ text }));
  const submit = async () => {
    const res = await act.run(() => revise
      ? api("POST", `/v1/rooms/${roomId}/theses/${revise.id}/revisions`, { client_request_id: crid(), title, body, confidence_bps: Math.round(conf * 100), ...(snap ? { snapshot_id: snap } : {}), add_assumptions: add, withdraw_assumption_ids: withdraw })
      : api("POST", `/v1/rooms/${roomId}/theses`, { client_request_id: crid(), side, title, body, confidence_bps: Math.round(conf * 100), ...(snap ? { snapshot_id: snap } : {}), assumptions: add }), revise ? "Revision published" : `${side} thesis published`);
    if (res) { setOpen(!!revise && false); setTitle(""); setBody(""); setAssumptions(""); done?.(); }
  };
  return (
    <div className="card composer">
      <div className="small muted">{revise ? "New revision (the earlier one stays visible)" : `New ${side} thesis`} · posting as {short(me!.wallet)}, visible to room members, kept permanently</div>
      <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
      <textarea placeholder="Your reasoning" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={8000} />
      <label className="small">Your confidence that {side} is right: {conf}% <input type="range" min={1} max={99} value={conf} onChange={(e) => setConf(Number(e.target.value))} /></label>
      <textarea placeholder="Assumptions, one per line (others can challenge each one)" value={assumptions} onChange={(e) => setAssumptions(e.target.value)} rows={2} />
      {revise && activeAssumptions(revise).length > 0 && <div className="small">Withdraw: {activeAssumptions(revise).map((a: any) => <label key={a.id} className="pill"><input type="checkbox" checked={withdraw.includes(a.id)} onChange={(e) => setWithdraw(e.target.checked ? [...withdraw, a.id] : withdraw.filter((x) => x !== a.id))} /> {a.text}</label>)}</div>}
      <label className="small">Reasoned from snapshot: <select value={snap} onChange={(e) => setSnap(e.target.value)}><option value="">none</option>{snapshots.map((x: any) => <option key={x.id} value={x.id}>{x.label ?? "snapshot"} @ {x.slot}</option>)}</select></label>
      <div className="row"><button className="primary" disabled={act.busy || !title || !body} onClick={submit}>{revise ? "Publish revision" : "Publish thesis"}</button><button onClick={() => { setOpen(false); done?.(); }}>Cancel</button></div>
      <Err e={act.error} />
    </div>
  );
}

function ChallengeBox({ targetKind, targetId, kind, roomId, label }: { targetKind: string; targetId: string; kind: string; roomId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const act = useAction();
  if (!open) return <button className="link" onClick={() => setOpen(true)}><MessageSquareWarning size={13} /> {label}</button>;
  return (
    <div className="inline-form">
      <textarea rows={2} placeholder="State the objection precisely" value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="row"><button className="primary" disabled={!body || act.busy} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind, target_kind: targetKind, target_id: targetId, body }), "Challenge posted"); if (r) { setOpen(false); setBody(""); } }}>Post</button><button onClick={() => setOpen(false)}>Cancel</button></div>
      <Err e={act.error} />
    </div>
  );
}

function ChallengeThread({ c, s, roomId }: { c: any; s: any; roomId: string }) {
  const { me } = useSession();
  const [reply, setReply] = useState("");
  const act = useAction();
  const closed = c.withdrawn_at || c.closed_at;
  const kindLabel: Record<string, string> = { challenge_assumption: "challenges this assumption", dispute_evidence: "disputes this evidence", contradictory_evidence: "submits contradictory evidence", request_clarification: "asks for clarification" };
  return (
    <div className={`thread ${closed ? "closed" : ""}`}>
      <div className="small"><b>{who(s, c.author_user_id, c.author_wallet)}</b> {kindLabel[c.kind]}: {c.body} {closed && <Badge kind="ok">{c.closed_at ? "CLOSED BY CHALLENGER" : "WITHDRAWN"}</Badge>}</div>
      {(c.responses ?? []).map((r: any) => <div key={r.id} className="small reply">↳ <b>{who(s, r.author_user_id, r.author_wallet)}</b>: {r.body}</div>)}
      {!closed && <div className="row small">
        <input placeholder="Respond" value={reply} onChange={(e) => setReply(e.target.value)} />
        <button disabled={!reply || act.busy} onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/responses`, { client_request_id: crid(), body: reply })); if (r) setReply(""); }}>Reply</button>
        {c.author_user_id === me!.user.id && <><button onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/close`, { client_request_id: crid() }))}>Close (satisfied)</button><button onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/challenges/${c.id}/withdraw`, { client_request_id: crid() }))}>Withdraw</button></>}
      </div>}
      <Err e={act.error} />
    </div>
  );
}

function LinkEvidence({ t, s, roomId }: { t: any; s: any; roomId: string }) {
  const [eid, setEid] = useState("");
  const [stance, setStance] = useState("supports");
  const act = useAction();
  const options = s.evidence.filter((e: any) => !e.retracted_at);
  if (!options.length) return null;
  return (
    <span className="row">
      <select value={eid} onChange={(e) => setEid(e.target.value)}><option value="">Link evidence…</option>{options.map((e: any) => <option key={e.id} value={e.id}>[{e.kind}] {e.title}</option>)}</select>
      {eid && <><select value={stance} onChange={(e) => setStance(e.target.value)}><option value="supports">supports</option><option value="contradicts">contradicts</option></select>
        <button onClick={async () => { const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/theses/${t.id}/evidence`, { client_request_id: crid(), evidence_id: eid, stance })); if (r) setEid(""); }}>Link</button></>}
      <Err e={act.error} />
    </span>
  );
}

// ------------------------------------------------------------------ Evidence
function EvidencePanel({ s, roomId }: { s: any; roomId: string }) {
  const { me } = useSession();
  const [kind, setKind] = useState<"claim" | "sourced" | "observed">("sourced");
  const [f, setF] = useState<any>({ title: "", summary: "", source_url: "", author_stated_retrieved_at: new Date().toISOString().slice(0, 16), quoted_content: "", snapshot_id: s.snapshots[s.snapshots.length - 1]?.id ?? "", observed_field: "probability_yes" });
  const act = useAction();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    const base = { client_request_id: crid(), kind, title: f.title, summary: f.summary };
    const body = kind === "sourced" ? { ...base, source_url: f.source_url, author_stated_retrieved_at: new Date(f.author_stated_retrieved_at).toISOString(), quoted_content: f.quoted_content }
      : kind === "observed" ? { ...base, snapshot_id: f.snapshot_id, observed_field: f.observed_field } : base;
    const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/evidence`, body), "Evidence added");
    if (r) setF({ ...f, title: "", summary: "", quoted_content: "", source_url: "" });
  };
  return (
    <div className="split">
      <section>
        <h3>Evidence</h3>
        <p className="muted small"><Badge kind="observed">OBSERVED</Badge> points at a snapshot Conviction recorded. <Badge kind="sourced">SOURCED</Badge> is text quoted by its author with a URL; Conviction did not fetch or verify it. <Badge kind="claim">CLAIM</Badge> is a participant's statement.</p>
        {s.evidence.length === 0 && <div className="card muted">No evidence yet.</div>}
        {s.evidence.map((e: any) => {
          const disputes = s.challenges.filter((c: any) => c.target_kind === "evidence" && c.target_id === e.id);
          return (
            <div key={e.id} className={`card ${e.retracted_at ? "retracted" : ""}`}>
              <div className="row between"><span><Badge kind={e.kind}>{e.kind.toUpperCase()}</Badge> <b>{e.title}</b> {e.disputed && <Badge kind="warn">DISPUTED</Badge>} {e.retracted_at && <Badge kind="warn">RETRACTED</Badge>}</span><span className="muted small">{who(s, e.author_user_id, e.author_wallet)} · {fmtTime(e.recorded_at)}</span></div>
              <p>{e.summary}</p>
              {e.kind === "sourced" && <div className="small">
                <blockquote>{e.quoted_content}</blockquote>
                <div>Source: <a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" onClick={(ev) => { if (!confirm(`You are leaving Conviction for ${e.source_url}. Continue?`)) ev.preventDefault(); }}>{e.source_url}</a></div>
                <div className="muted">Author says retrieved {fmtTime(e.author_stated_retrieved_at)} · text SHA-256 {e.source_content_sha256.slice(0, 16)}… (computed by Conviction over the quoted text). Quoted by the author; Conviction did not verify this content.</div>
              </div>}
              {e.kind === "observed" && <div className="small">Field <b>{e.observed_field}</b> of snapshot <span className="mono">{short(e.snapshot_id, 6)}</span> <Observed /></div>}
              <div className="row small">
                <ChallengeBox targetKind="evidence" targetId={e.id} kind="dispute_evidence" roomId={roomId} label="Dispute" />
                {e.author_user_id === me!.user.id && !e.retracted_at && <button className="link" onClick={() => act.run(() => api("POST", `/v1/rooms/${roomId}/evidence/${e.id}/retract`, { client_request_id: crid() }))}>Retract</button>}
              </div>
              {disputes.map((c: any) => <ChallengeThread key={c.id} c={c} s={s} roomId={roomId} />)}
            </div>
          );
        })}
      </section>
      <aside className="panel">
        <h4>Add evidence</h4>
        <div className="row">{(["sourced", "claim", "observed"] as const).map((k) => <label key={k} className="pill"><input type="radio" checked={kind === k} onChange={() => setKind(k)} /> {k}</label>)}</div>
        <input placeholder="Title" value={f.title} onChange={set("title")} maxLength={160} />
        <textarea placeholder="Summary" value={f.summary} onChange={set("summary")} rows={3} />
        {kind === "sourced" && <>
          <input placeholder="https://…" value={f.source_url} onChange={set("source_url")} />
          <label className="small">When you retrieved it <input type="datetime-local" value={f.author_stated_retrieved_at} onChange={set("author_stated_retrieved_at")} /></label>
          <textarea placeholder="Paste the exact text you are quoting" value={f.quoted_content} onChange={set("quoted_content")} rows={4} />
        </>}
        {kind === "observed" && <>
          <select value={f.snapshot_id} onChange={set("snapshot_id")}>{s.snapshots.map((x: any) => <option key={x.id} value={x.id}>{x.label ?? "snapshot"} @ {x.slot}</option>)}</select>
          <select value={f.observed_field} onChange={set("observed_field")}>{["probability_yes", "reserve_yes", "reserve_no", "l_eff", "end_ts", "resolved", "authority"].map((x) => <option key={x}>{x}</option>)}</select>
          {s.snapshots.length === 0 && <div className="muted small">Capture a snapshot first.</div>}
        </>}
        <div className="muted small">Posting as {short(me!.wallet)}, visible to room members, kept permanently.</div>
        <button className="primary" disabled={act.busy || !f.title || !f.summary} onClick={submit}>Add evidence</button>
        <Err e={act.error} />
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ Scenario Lab
const dirLabel: Record<string, string> = { usdcToYes: "buy YES with mUSDC", usdcToNo: "buy NO with mUSDC", yesToUsdc: "sell YES for mUSDC", noToUsdc: "sell NO for mUSDC", yesToNo: "swap YES → NO", noToYes: "swap NO → YES" };

function Lab({ s, roomId }: { s: any; roomId: string }) {
  const { me } = useSession();
  const [parent, setParent] = useState<string>(s.snapshots[s.snapshots.length - 1] ? `snapshot:${s.snapshots[s.snapshots.length - 1].id}` : "");
  const [name, setName] = useState("");
  const [usePrice, setUsePrice] = useState(true), [price, setPrice] = useState("0.72");
  const [useScale, setUseScale] = useState(false), [scale, setScale] = useState("0.5");
  const [useTrade, setUseTrade] = useState(true), [dir, setDir] = useState("usdcToYes"), [amount, setAmount] = useState("0.25");
  const [compare, setCompare] = useState<string[]>([]);
  const [cmp, setCmp] = useState<any>(null);
  const act = useAction();
  const revs = s.scenarios.flatMap((sc: any) => sc.revisions.map((r: any) => ({ ...r, sc })));
  const hypo = useMemo(() => {
    const a: any[] = [];
    if (usePrice) a.push({ type: "hypothetical_price", price });
    if (useScale) a.push({ type: "liquidity_scale", factor: scale });
    return a;
  }, [usePrice, price, useScale, scale]);
  const tree: TreeNode[] = useMemo(() => {
    const ownerOfRev = new Map<string, string>();
    s.scenarios.forEach((sc: any) => sc.revisions.forEach((r: any) => ownerOfRev.set(r.id, sc.id)));
    return [
      ...s.snapshots.map((x: any) => ({ id: `snapshot:${x.id}`, parent: null, kind: "snapshot" as const, label: `Snapshot ${x.label ?? ""} @${x.slot}`, sub: `P(YES) ${pct(x.probability_yes ?? probOf(x.decoded))} · ${x.hash.slice(0, 10)}…`, selected: parent === `snapshot:${x.id}` })),
      ...s.scenarios.map((sc: any) => {
        const last = sc.revisions[sc.revisions.length - 1];
        const t = last?.simulation?.output?.trades?.[0];
        const par = sc.parent_revision_id && ownerOfRev.get(sc.parent_revision_id) ? `sc:${ownerOfRev.get(sc.parent_revision_id)}` : `snapshot:${sc.root_snapshot_id}`;
        return { id: `sc:${sc.id}`, parent: par, kind: "scenario" as const, label: sc.name, sub: `${sc.revisions.length} rev · ${short(sc.author_wallet)}${t ? ` · → ${pct(t.price_after)}` : ""}`, selected: !!last && parent === `revision:${last.id}` };
      }),
    ];
  }, [s, parent]);
  const pick = (id: string) => {
    if (id.startsWith("snapshot:")) { setParent(id); toast("New scenarios will start from this snapshot"); return; }
    const sc = s.scenarios.find((x: any) => `sc:${x.id}` === id);
    const last = sc?.revisions[sc.revisions.length - 1];
    if (last) { setParent(`revision:${last.id}`); toast(`New scenarios will fork ${sc.name} r${last.rev_no}`); }
  };
  const submit = async (reviseOf?: any) => {
    const assumptions: any[] = [];
    if (usePrice) assumptions.push({ type: "hypothetical_price", price });
    if (useScale) assumptions.push({ type: "liquidity_scale", factor: scale });
    if (useTrade) assumptions.push({ type: "trade", direction: dir, amount_in_raw: String(Math.round(Number(amount) * 1e6)) });
    if (reviseOf) return act.run(() => api("POST", `/v1/rooms/${roomId}/scenarios/${reviseOf.id}/revisions`, { client_request_id: crid(), assumptions, config: { slippage_bps: 100 } }), "New revision simulated");
    const [kind, id] = parent.split(":");
    return act.run(() => api("POST", `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: name || "Scenario", parent: { kind: kind === "snapshot" ? "snapshot" : "scenario_revision", id }, assumptions, config: { slippage_bps: 100 } }), "Scenario simulated and saved");
  };
  const runCompare = async () => { const r = await act.run(() => api("GET", `/v1/rooms/${roomId}/scenarios/compare?ids=${compare.join(",")}`)); if (r) setCmp(r); };
  return (
    <div className="split">
      <section>
        <h3>Scenario Lab</h3>
        <p className="muted small">A scenario starts from an observed snapshot, adds your assumptions, and runs the pm-AMM curve (time-dependent liquidity, 2% fee) on Conviction's server. Outputs are estimates; identical inputs always give the same hash.</p>
        <LabCharts s={s} roomId={roomId} parent={parent} hypothetical={hypo} direction={dir} amount={amount} />
        <LineageTree nodes={tree} onPick={pick} />
        {s.scenarios.length === 0 && <div className="card muted">No scenarios yet.</div>}
        {s.scenarios.map((sc: any) => (
          <div key={sc.id} className="card">
            <div className="row between"><b>{sc.parent_revision_id ? "↳ fork: " : ""}{sc.name}</b><span className="muted small">by {short(sc.author_wallet)} · root snapshot {short(sc.root_snapshot_id, 6)}</span></div>
            {sc.revisions.map((r: any) => <RevisionView key={r.id} r={r} sc={sc} selected={compare.includes(r.id)} onSelect={(on) => setCompare(on ? [...compare, r.id].slice(-3) : compare.filter((x) => x !== r.id))}
              onFork={() => setParent(`revision:${r.id}`)} canRevise={sc.author_user_id === me!.user.id} onRevise={() => submit(sc)} />)}
          </div>
        ))}
        {compare.length < 2 && s.scenarios.length >= 2 && <div className="muted small">Tick two or three revisions to compare them.</div>}
        {compare.length >= 2 && <button className="primary" onClick={runCompare}><Scale size={15} /> Compare {compare.length} selected</button>}
        {cmp && <div className="card"><h4>Comparison (common snapshot {short(cmp.snapshot.id, 6)} @ {cmp.snapshot.slot})</h4>
          <table><thead><tr><th>Field</th>{cmp.items.map((i: any) => <th key={i.revision_id}>{i.scenario_name} r{i.rev_no}</th>)}</tr></thead>
            <tbody>
              <tr><td>Starting price used</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.hypothetical_state ? <>{pct(i.output.hypothetical_state.price)} <Badge kind="hypothetical">HYPOTHETICAL</Badge></> : <>{pct(i.output.state_at_as_of.price)} <Badge kind="observed">OBSERVED</Badge></>}</td>)}</tr>
              <tr><td>Depth L used</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{Number((i.output.hypothetical_state ?? i.output.state_at_as_of).l_eff).toLocaleString()}</td>)}</tr>
              <tr><td>Trade output</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.trades[0] ? <>{usdc(i.output.trades[0].out)} tokens <Badge kind="simulated">SIMULATED</Badge></> : "—"}</td>)}</tr>
              <tr><td>Price after</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.trades[0] ? pct(i.output.trades[0].price_after) : "—"}</td>)}</tr>
              <tr><td>Output hash</td>{cmp.items.map((i: any) => <td key={i.revision_id} className="mono">{i.output_hash.slice(0, 12)}…</td>)}</tr>
            </tbody></table>
          <ArrowPlot rows={cmp.items.map((i: any) => {
            const sc = s.scenarios.find((x: any) => x.name === i.scenario_name && x.revisions.some((r: any) => r.id === i.revision_id));
            return {
              id: i.revision_id, name: `${i.scenario_name} r${i.rev_no}`, who: sc ? short(sc.author_wallet) : "",
              start: Number((i.output.hypothetical_state ?? i.output.state_at_as_of).price),
              after: i.output.trades[0] ? Number(i.output.trades[0].price_after) : null,
              hypothetical: !!i.output.hypothetical_state, outTokens: i.output.trades[0] ? usdc(i.output.trades[0].out) : null,
            };
          })} />
          <div className="muted small">{cmp.deltas[0].output_diff.length} output fields differ.</div>
        </div>}
      </section>
      <aside className="panel">
        <h4>New scenario</h4>
        <label className="small">Start from
          <select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">choose…</option>
            {s.snapshots.map((x: any) => <option key={x.id} value={`snapshot:${x.id}`}>snapshot {x.label ?? ""} @ {x.slot}</option>)}
            {revs.map((r: any) => <option key={r.id} value={`revision:${r.id}`}>fork of {r.sc.name} r{r.rev_no}</option>)}
          </select></label>
        {s.snapshots.length === 0 && <div className="muted small">Capture a snapshot on the Dissent tab first.</div>}
        <input placeholder="Name, e.g. Poll shift to 72%" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        <label className="small"><input type="checkbox" checked={usePrice} onChange={(e) => setUsePrice(e.target.checked)} /> <Badge kind="hypothetical">HYPOTHETICAL</Badge> starting YES price <input value={price} onChange={(e) => setPrice(e.target.value)} style={{ width: 80 }} /></label>
        <label className="small"><input type="checkbox" checked={useScale} onChange={(e) => setUseScale(e.target.checked)} /> <Badge kind="hypothetical">HYPOTHETICAL</Badge> liquidity × <input value={scale} onChange={(e) => setScale(e.target.value)} style={{ width: 60 }} /></label>
        <label className="small"><input type="checkbox" checked={useTrade} onChange={(e) => setUseTrade(e.target.checked)} /> simulate one trade:
          <select value={dir} onChange={(e) => setDir(e.target.value)}>{Object.entries(dirLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 70 }} /> units</label>
        <div className="muted small">One trade per scenario in this version: the protocol's reference vectors only validate buys of YES (G3 spike 12).</div>
        <button className="primary" disabled={act.busy || !parent} onClick={() => submit()}><FlaskConical size={15} /> Run and save scenario</button>
        <Err e={act.error} />
      </aside>
    </div>
  );
}

// Live price-impact and depth-decay preview for the snapshot the form starts from (SIMULATED PREVIEW, not stored).
function LabCharts({ s, roomId, parent, hypothetical, direction, amount }: { s: any; roomId: string; parent: string; hypothetical: any[]; direction: string; amount: string }) {
  const snapId = useMemo(() => {
    if (parent.startsWith("snapshot:")) return parent.slice(9);
    if (parent.startsWith("revision:")) { const sc = s.scenarios.find((x: any) => x.revisions.some((r: any) => r.id === parent.slice(9))); if (sc) return sc.root_snapshot_id as string; }
    return s.snapshots[s.snapshots.length - 1]?.id as string | undefined;
  }, [parent, s]);
  const dir = direction === "usdcToNo" ? "usdcToNo" : "usdcToYes";
  const amt = Number(amount);
  // The curve spans 0 to the trade size in the form (at least 0.01, at most 1,000,000 units).
  const maxRaw = String(Math.round(Math.min(Math.max(Number.isFinite(amt) && amt > 0 ? amt : 1, 0.01), 1e6) * 1e6));
  const key = JSON.stringify({ snapId, dir, maxRaw, hypothetical });
  const [data, setData] = useState<{ key: string; observed: CurvePoint[]; hypothetical: CurvePoint[] | null; decay: { t: number; l_eff: string }[]; as_of_unix: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!snapId) return;
    let off = false;
    const t = setTimeout(() => {
      api("POST", `/v1/rooms/${roomId}/scenarios/curve`, { snapshot_id: snapId, direction: dir, max_amount_raw: maxRaw, points: 32, hypothetical })
        .then((r) => { if (!off) { setData({ key, ...r }); setErr(null); } })
        .catch((e) => { if (!off) setErr(e instanceof ApiFailure ? e.body?.title ?? e.message : String(e?.message ?? e)); });
    }, 350);
    return () => { off = true; clearTimeout(t); };
  }, [key, roomId]);
  if (!snapId) return <div className="viz"><div className="viz-empty">Capture a snapshot on the Dissent tab to see how trades would move this market.</div></div>;
  return (
    <div className="lab-charts">
      {err && <div className="err">Preview not available for these assumptions: {err}</div>}
      {data ? <>
        <ImpactCurve key={`ic-${data.key}`} observed={data.observed} hypothetical={data.hypothetical} unitLabel={dir === "usdcToNo" ? "mUSDC spent on NO" : "mUSDC spent on YES"} />
        <DepthDecay series={data.decay} asOf={data.as_of_unix} />
      </> : <div className="viz"><div className="viz-empty">Simulating the curve…</div></div>}
      {direction !== dir && <Source>The preview curve covers buys only; your form's trade ({dirLabel[direction]}) is simulated when you run the scenario.</Source>}
    </div>
  );
}

function RevisionView({ r, sc, selected, onSelect, onFork, canRevise, onRevise }: { r: any; sc: any; selected: boolean; onSelect: (on: boolean) => void; onFork: () => void; canRevise: boolean; onRevise: () => void }) {
  const o = r.simulation?.output;
  if (!o) return null;
  const t = o.trades[0];
  return (
    <div className="rev">
      <div className="row between small"><label><input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} /> rev {r.rev_no}</label><span className="mono muted">in {r.input_hash.slice(0, 10)}… · out {r.simulation.output_hash.slice(0, 10)}…</span></div>
      <div className="small">Observed at as-of: P(YES) {pct(o.state_at_as_of.price)} · L {Number(o.state_at_as_of.l_eff).toLocaleString()} <Badge kind="observed">OBSERVED</Badge></div>
      {o.hypothetical_state && <div className="small">Hypothetical: P(YES) {pct(o.hypothetical_state.price)} · L {Number(o.hypothetical_state.l_eff).toLocaleString()} <Badge kind="hypothetical">HYPOTHETICAL</Badge> <span className="muted">({o.hypothetical_state.derived_from.join(", ")})</span></div>}
      {t && <div className="small">{dirLabel[t.direction]} {usdc(t.amount_in_raw)} → {usdc(t.out)} out (fee {usdc(t.fee)}, min at 1% slippage {usdc(t.min_output)}); price {pct(t.price_before)} → {pct(t.price_after)} <Badge kind="simulated">SIMULATED</Badge> <span className="muted">post-state {t.post_state_status}</span></div>}
      <div className="muted tiny">Limits: {o.disclosures.join(", ").replace(/_/g, " ")}</div>
      <div className="row small"><button className="link" onClick={onFork}>Fork from this</button>{canRevise && <button className="link" onClick={onRevise} title="Uses the assumptions currently in the form">New revision with form assumptions</button>}</div>
      {void sc}
    </div>
  );
}

// ------------------------------------------------------------------ Timeline
function Timeline({ roomId, live }: { roomId: string; live: any[] }) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => { api("GET", `/v1/rooms/${roomId}/events?after_seq=0&limit=500`).then((r) => setItems(r.items)); }, [roomId, live.length]);
  return (
    <section>
      <h3><History size={18} /> Timeline <Badge kind="recorded">RECORDED</Badge></h3>
      <p className="muted small">Every contribution in order. Each entry is hash-chained to the previous one inside Conviction's database; this detects edits but is not anchored outside Conviction.</p>
      <table><thead><tr><th>#</th><th>When</th><th>Who</th><th>What</th><th>Hash</th></tr></thead>
        <tbody>{items.map((e) => <tr key={e.seq}><td>{e.seq}</td><td>{fmtTime(e.created_at)}</td><td className="mono">{short(e.actor_wallet)}</td><td>{e.type.replace(/_/g, " ")} {e.payload?.title ? `· ${e.payload.title}` : ""}{e.payload?.kind ? ` · ${e.payload.kind}` : ""}</td><td className="mono">{e.event_hash.slice(0, 10)}…</td></tr>)}</tbody></table>
    </section>
  );
}

// ------------------------------------------------------------------ Verification
function VerifyRoom({ s, roomId }: { s: any; roomId: string }) {
  const [out, setOut] = useState<Record<string, any>>({});
  const act = useAction();
  const run = async (key: string, path: string) => { const r = await act.run(() => api("GET", path)); if (r) setOut((o) => ({ ...o, [key]: r })); };
  return (
    <section>
      <h3>Verification</h3>
      <div className="card small legend">
        <div><b>Three separate questions.</b> <Badge kind="observed">OBSERVED</Badge> <Badge kind="hypothetical">HYPOTHETICAL</Badge> <Badge kind="simulated">SIMULATED</Badge> <Badge kind="recorded">RECORDED</Badge> <Badge kind="claim">CLAIM</Badge> <Badge kind="sourced">SOURCED</Badge> say what kind of statement a value is. <Corr c="two_provider" /> <Corr c="single_source" /> say how many configured RPC providers returned the same chain data (not proof of independent consensus). Results say what one check concluded.</div>
        <div>Conviction verifies trades only when they are linked to a Conviction intent. Trading is not enabled in this build, so there are no transaction results here. It does not control or review other transactions your wallet signs.</div>
      </div>
      <Err e={act.error} />
      <div className="card">
        <div className="row between"><h4>Room history</h4><button onClick={() => run("chain", `/v1/verification/rooms/${roomId}/chain`)}><ShieldCheck size={14} /> Recompute hash chain</button></div>
        {out.chain && <div className="small">{out.chain.ok ? "consistent" : `broken at #${out.chain.brokenAt}`} over {out.chain.events} events <Badge kind="recorded">RECORDED</Badge><div className="muted">{out.chain.meaning}</div></div>}
      </div>
      {s.snapshots.map((x: any) => (
        <div key={x.id} className="card">
          <div className="row between"><h4>Snapshot {x.label ?? ""} @ {x.slot}</h4><button onClick={() => run(`s:${x.id}`, `/v1/verification/snapshots/${x.id}`)}>Check</button></div>
          <div className="small mono">{x.hash}</div>
          <div className="small">At capture: <Corr c={x.corroboration} /> primary {x.rpc_label}; secondary {x.secondary_observation?.operator ?? "none"} {x.secondary_observation?.answered ? `@ ${x.secondary_observation.slot}` : "(did not answer)"}</div>
          {out[`s:${x.id}`] && (() => { const v = out[`s:${x.id}`]; return (
            <div className="small checks">
              <div><b>Integrity</b>: {v.integrity.result} <Badge kind="recorded">RECORDED</Badge> — {v.integrity.meaning}</div>
              <div><b>Identity consistency</b>: {v.identity.result} <Corr c={v.identity.corroboration} /> — {v.identity.meaning} <span className="muted">({v.identity.providers.map((p: any) => `${p.operator}${p.answered ? ` @${p.slot}` : " no answer"}`).join(", ")})</span></div>
              <div><b>Authenticity</b>: not established for volatile fields ({v.authenticity.not_checkable.join(", ")}). {v.authenticity.text}</div>
            </div>); })()}
          <a className="small" href={`https://solscan.io/account/${x.market_pda}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Inspect the market account on Solscan (Devnet)</a>
        </div>
      ))}
      {s.scenarios.map((sc: any) => (
        <div key={sc.id} className="card">
          <div className="row between"><h4>Scenario lineage: {sc.name}</h4><button onClick={() => run(`l:${sc.id}`, `/v1/verification/scenarios/${sc.id}/lineage`)}>Recompute</button></div>
          {out[`l:${sc.id}`] && <div className="small"><div>{out[`l:${sc.id}`].result} <Badge kind="recorded">RECORDED</Badge></div>
            <div>{out[`l:${sc.id}`].chain.map((n: any, i: number) => <span key={i}>{i ? " → " : ""}{n.kind === "snapshot" ? `snapshot @${n.slot} (${n.hash.slice(0, 8)}…)` : `${n.name} [${n.revisions.map((r: any) => `r${r.rev_no} ${r.output_hash.slice(0, 6)}…`).join(", ")}]`}</span>)}</div>
            <div className="muted">{out[`l:${sc.id}`].meaning}</div></div>}
        </div>
      ))}
    </section>
  );
}

function Execute({ s }: { s: any }) {
  return (
    <section className="card">
      <h3>Execute (your own wallet)</h3>
      <p>Trading is <b>not enabled in this build</b>. Conviction's design builds the exact transaction on the server, shows a summary decoded from its bytes, lets only your wallet sign it, and relays it only if it matches what you reviewed. That safety path is specified and not yet built, so the app does not offer a trade button rather than offer a weaker one.</p>
      <p className="muted">The room cannot trade for anyone. Room support, theses and scenarios never create a trade.</p>
      <p className="small">Market: <a href={`https://solscan.io/account/${s.room.market.pda}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">{s.room.market.pda}</a></p>
    </section>
  );
}

function VerifyHome() {
  return <section className="card"><h3>Verification</h3><p>Open a room and use its Verification tab to recompute snapshot hashes, compare a market's identity with the chain through two RPC providers, recompute scenario lineage, and check the room's event hash chain.</p><Link to="/rooms">Go to rooms →</Link></section>;
}
function LabHome() {
  return <section className="card"><h3>Scenario Lab</h3><p>Scenarios belong to a room so both participants work from the same snapshot. Open a room and choose its Scenario Lab tab.</p><Link to="/rooms">Go to rooms →</Link></section>;
}
function Portfolio() {
  const { me } = useSession();
  if (!me) return <NeedSignIn />;
  return <section className="card"><h3>Portfolio</h3><p>Wallet <span className="mono">{me.wallet}</span>. Conviction holds no funds and no keys.</p><p className="muted">Trading is not enabled in this build, so there are no positions or intents to show. Balances live in your wallet; inspect them on <a href={`https://solscan.io/account/${me.wallet}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Solscan (Devnet)</a>.</p></section>;
}

function Invite() {
  const { me } = useSession();
  const { go } = useRoute();
  const token = useRef<string | null>(null);
  const act = useAction();
  if (token.current === null) {
    token.current = location.hash.slice(1) || null;
    if (location.hash) history.replaceState(null, "", "/invite"); // remove the token from the URL immediately
  }
  if (!token.current) return <div className="card">This invite link has no token, or it was already used in this tab.</div>;
  if (!me) return <><div className="card">You were invited to a Conviction Room. Sign in to accept.</div><NeedSignIn /></>;
  return (
    <div className="card">
      <h3>Join the room</h3>
      <p>Accepting adds you as a participant. You keep full control of your own wallet; the room cannot trade for you.</p>
      <button className="primary" disabled={act.busy} onClick={async () => { const r = await act.run(() => api("POST", "/v1/invites/accept", { token: token.current })); if (r) go(`/rooms/${r.room_id}`); }}>Accept invite</button>
      <Err e={act.error} />
    </div>
  );
}

// ------------------------------------------------------------------ root
function Router() {
  const { path } = useRoute();
  const m = path.match(/^\/rooms\/([0-9a-f-]{36})(?:\/(\w+))?$/);
  if (m) return <Room roomId={m[1]!} tab={m[2] ?? "dissent"} />;
  if (path === "/rooms") return <Rooms />;
  if (path === "/lab") return <LabHome />;
  if (path === "/verify") return <VerifyHome />;
  if (path === "/portfolio") return <Portfolio />;
  if (path === "/invite") return <Invite />;
  return <Discover />;
}

export default function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const go = (p: string) => { history.pushState(null, "", p); setPath(p); window.scrollTo(0, 0); };
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint="https://api.devnet.solana.com">
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <RouteCtx.Provider value={{ path, go }}>
            <SessionProvider>
              <NoticeProvider>
                <MotionConfig reducedMotion="user"><Shell><Router /></Shell></MotionConfig>
              </NoticeProvider>
            </SessionProvider>
          </RouteCtx.Provider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
