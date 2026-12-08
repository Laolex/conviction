import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Toaster, toast } from "sonner";
import {
  ArrowRight, Camera, CheckCircle2, ChevronRight, ExternalLink, FileText, FlaskConical, GitBranch, Home, Info, Layers3,
  LogOut, Menu, MessageSquare, Plus, Search, Shield, ShieldCheck, Users, Wallet, X,
} from "lucide-react";
import { api, fmtTime, pct, question, short } from "../api";
import { Avatar, Err, Modal, NeedSignIn, NoticeProvider, Note, PageHeading, RouteCtx, SectionTitle, SessionProvider, Tag, ago, until, useAction, useRoute, useSession } from "./ui";
import { crid } from "../api";
import { Room } from "./room";

// ------------------------------------------------------------------ search (filters Discover; real data only)
const SearchCtx = createContext<{ q: string; setQ: (q: string) => void }>({ q: "", setQ: () => {} });
const LAST_ROOM = "conviction-last-room";

// ------------------------------------------------------------------ shell
function Shell({ children }: { children: ReactNode }) {
  const { me, signIn, signOut, busy, error, walletMismatch } = useSession();
  const { connected } = useWallet();
  const { path, go } = useRoute();
  const { q, setQ } = useContext(SearchCtx);
  const [health, setHealth] = useState<any>(null);
  const [mobileNav, setMobileNav] = useState(false);
  useEffect(() => { api("GET", "/v1/healthz").then(setHealth).catch(() => setHealth(null)); }, []);
  const roomMatch = path.match(/^\/rooms\/([0-9a-f-]{36})(?:\/(\w+))?$/);
  if (roomMatch) localStorage.setItem(LAST_ROOM, roomMatch[1]!);
  const tab = roomMatch?.[2] ?? (roomMatch ? "overview" : null);
  const last = localStorage.getItem(LAST_ROOM);
  // Room-scoped tools open the current (or last visited) room's tab; without a room they open a room picker.
  const toRoom = (t: string) => (roomMatch ? `/rooms/${roomMatch[1]}/${t}` : last ? `/rooms/${last}/${t}` : `/pick/${t}`);
  const nav: { label: string; icon: any; to: string; on: boolean }[] = [
    { label: "Discover", icon: Home, to: "/", on: path === "/" },
    { label: "Conviction Room", icon: MessageSquare, to: roomMatch ? `/rooms/${roomMatch[1]}` : "/rooms", on: path === "/rooms" || (!!roomMatch && !["scenarios", "snapshot", "verify"].includes(tab!)) },
    { label: "Scenario Lab", icon: FlaskConical, to: toRoom("scenarios"), on: tab === "scenarios" || path === "/pick/scenarios" },
    { label: "Snapshot Inspector", icon: Layers3, to: toRoom("snapshot"), on: tab === "snapshot" || path === "/pick/snapshot" },
    { label: "Verification", icon: ShieldCheck, to: toRoom("verify"), on: tab === "verify" || path === "/pick/verify" },
    { label: "Portfolio", icon: Wallet, to: "/portfolio", on: path === "/portfolio" },
  ];
  const crumb = nav.find((n) => n.on)?.label ?? (path === "/invite" ? "Invite" : "Discover");
  const primaryOk = health?.providers?.some((p: any) => p.ok);
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand"><div className="brand-mark"><span /></div><div><strong>Conviction</strong><small>Research. Verify. Simulate.</small></div>
          <button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={18} /></button></div>
        <div className="nav-label">WORKSPACE</div>
        <nav>{nav.map((n) => (
          <button key={n.label} className={`nav-item ${n.on ? "active" : ""}`} onClick={() => { go(n.to); setMobileNav(false); }}>
            <n.icon size={18} /><span>{n.label}</span>{n.label === "Conviction Room" && roomMatch && <i className="nav-dot" />}
          </button>))}
        </nav>
        <div className="sidebar-bottom">
          <div className="workspace-card">
            <div className="workspace-top"><span className="live-dot" /> DEVNET ENVIRONMENT</div>
            <strong>Solana Devnet · pm-AMM</strong>
            <p>Genesis EtWT…ZBG. Markets are resolved by their creator; Conviction does not verify outcomes. No mainnet, no custody.</p>
            {health && <div className="rpc-list">{health.providers.map((p: any) => <span key={p.label} className={p.ok ? "ok" : "down"}><i />{p.operator} {p.ok ? "ok" : "unavailable"}</span>)}</div>}
          </div>
          {me ? (
            <div className="profile"><Avatar name={me.user.display_name} wallet={me.wallet} you /><div><strong>{me.user.display_name ?? short(me.wallet)}</strong><small className="mono">{short(me.wallet)}</small></div>
              <button className="icon-button" onClick={signOut} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button></div>
          ) : <div className="profile"><div className="avatar avatar-ghost">?</div><div><strong>Not signed in</strong><small>Connect a wallet to sign in</small></div></div>}
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button menu-toggle" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{crumb}</strong></div>
          <div className="top-actions">
            <label className="searchbox"><Search size={17} /><input value={q} onChange={(e) => { setQ(e.target.value); if (path !== "/") go("/"); }} placeholder="Search live markets…" /></label>
            <div className="demo-pill" title={health ? health.providers.map((p: any) => `${p.operator}: ${p.ok ? "ok" : "unavailable"}`).join(" · ") : "API unreachable"}><span className={`live-dot ${primaryOk ? "" : "dot-down"}`} /> Devnet</div>
            <WalletMultiButton />
            {me ? <span className="signed-pill"><CheckCircle2 size={14} /> {me.user.display_name ?? short(me.wallet)}</span>
              : <button className="button button-primary" disabled={!connected || busy} onClick={signIn}>{busy ? "Check your wallet…" : "Sign in (message only)"}</button>}
          </div>
        </header>
        {walletMismatch && <div className="banner-warn">The connected wallet is not the wallet you signed in with. Sign out and sign in again before contributing.</div>}
        {error && <div className="banner-error">{error}</div>}
        <div className="page-content">
          <AnimatePresence mode="wait">
            <motion.div key={roomMatch ? `room-${roomMatch[1]}` : path} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
              {children}
            </motion.div>
          </AnimatePresence>
          <footer className="app-footer"><span>CONVICTION · SOLANA DEVNET · EVERYONE ACTS WITH THEIR OWN WALLET</span><span><span className={`live-dot ${primaryOk ? "" : "dot-down"}`} /> {health ? health.providers.map((p: any) => `${p.operator} ${p.ok ? "ok" : "unavailable"}`).join(" · ") : "API unreachable"}</span></footer>
        </div>
      </main>
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </div>
  );
}

// ------------------------------------------------------------------ Discover
function Discover() {
  const { me } = useSession();
  const { go } = useRoute();
  const { q } = useContext(SearchCtx);
  const [data, setData] = useState<any>(null);
  const [filter, setFilter] = useState<"curated" | "all" | "rooms">("curated");
  const [sel, setSel] = useState<any>(null);
  const [title, setTitle] = useState("");
  const act = useAction();
  const trust = filter === "all" ? "all" : "curated";
  useEffect(() => { setData(null); api("GET", `/v1/markets?trust=${trust}`).then(setData).catch((e) => act.setError(e)); }, [trust]);
  const items = (data?.items ?? []).filter((m: any) => (filter !== "rooms" || m.rooms.count > 0) && m.question.toLowerCase().includes(q.toLowerCase()));
  const create = async () => {
    const r = await act.run(() => api("POST", "/v1/rooms", { client_request_id: crid(), market_pda: sel.pda, title: title || sel.question.slice(0, 120) }), "Room created");
    if (r) go(`/rooms/${r.id}`);
  };
  const steps: [any, string, string][] = [
    [Users, "Open a room", "Pick a live pm-AMM market and invite one other person."],
    [FileText, "Argue both sides", "YES and NO theses with assumptions, evidence and challenges."],
    [Camera, "Freeze the facts", "A shared on-chain snapshot, hashed and cross-checked."],
    [GitBranch, "Test the what-ifs", "Fork scenarios with the real pm-AMM math."],
    [ShieldCheck, "Check everything", "Recompute hashes, lineage and the room's history."],
  ];
  return (
    <>
      <PageHeading title="Research a market together" detail="Disagree in the open, test the what-ifs with the real AMM math, and decide on your own." />
      <div className="steps-strip">{steps.map(([Icon, t, d], i) => (
        <motion.div key={t} className="step" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i }}>
          <div className="step-icon"><Icon size={16} /></div><div><strong>{i + 1}. {t}</strong><span>{d}</span></div></motion.div>))}
      </div>
      <SectionTitle eyebrow="MARKET EXPLORER" title="Markets worth investigating" detail="Live markets on the pm-AMM program. Creator authority is shown separately from outcome correctness." />
      <div className="filter-strip">
        <button className={`filter-chip ${filter === "curated" ? "active" : ""}`} onClick={() => setFilter("curated")}>Curated creators {filter === "curated" && data && <span>{data.items.length}</span>}</button>
        <button className={`filter-chip ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>All creators {filter === "all" && data && <span>{data.items.length}</span>}</button>
        <button className={`filter-chip ${filter === "rooms" ? "active" : ""}`} onClick={() => setFilter("rooms")}>With rooms</button>
        {q && <span className="muted small">Filtered by “{q}”</span>}
      </div>
      <Err e={act.error} />
      {!data && <div className="market-grid">{[0, 1, 2].map((i) => <div key={i} className="panel market-card skeleton" />)}</div>}
      <div className="market-grid">
        <AnimatePresence>
          {items.map((m: any, i: number) => {
            const p = Number(m.state.probability_yes);
            const qn = question(m.question, m.question_truncated);
            return (
              <motion.section layout key={m.pda} className="panel market-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: Math.min(i, 8) * 0.03 }}>
                <div className="market-card-top"><div className="market-token">◎</div>
                  <Tag tone={m.trust.authority_status === "curated" ? "green" : "amber"}>{m.trust.authority_status === "curated" ? "Curated creator" : "Unlisted creator"}</Tag></div>
                <h3 title={qn.cut ? "The on-chain name is limited to 64 bytes and appears cut off." : undefined}>{qn.text}</h3>
                <div className="market-price"><strong>{pct(m.state.probability_yes)}</strong><span className="muted">YES</span><Tag tone="blue" title={`Server cache of a chain read at slot ${m.state.provenance.slot}`}>CACHE · {m.state.provenance.age_seconds}s</Tag></div>
                <div className="market-bar"><motion.i initial={{ width: 0 }} animate={{ width: `${p * 100}%` }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} /></div>
                <div className="market-stats">
                  <div><span>Depth L</span><strong>{Number(m.state.liquidity.l_eff).toLocaleString()}</strong></div>
                  <div><span>Ends in</span><strong>{until(m.status.end_ts)}</strong></div>
                  <div><span>Rooms</span><strong>{m.rooms.count}</strong></div>
                </div>
                <div className="market-card-foot"><span><Shield size={13} /> Resolved by {short(m.trust.authority)}{m.trust.authority_label?.includes("not Conviction") ? " (third party)" : ""}</span>
                  <button className="button button-small button-primary" onClick={() => { setSel(m); setTitle(""); }}>Open room <ArrowRight size={13} /></button></div>
              </motion.section>
            );
          })}
        </AnimatePresence>
      </div>
      {data && items.length === 0 && <div className="panel empty-row">No markets match.</div>}
      <div className="notice-banner"><Info size={17} /><div><strong>Where these numbers come from</strong><p>Values come from Conviction's server cache of Solana Devnet reads; each card shows its age. Depth L is the pool's internal liquidity unit, not dollars. A curated creator is not proof that a future resolution will be correct.</p></div></div>

      <Modal open={!!sel} eyebrow="NEW CONVICTION ROOM" title={sel ? question(sel.question, sel.question_truncated).text : ""} onClose={() => setSel(null)}>
        {sel && <>
          <dl className="meta-list">
            <dt>Source</dt><dd>Solana Devnet · pm-AMM · slot {sel.state.provenance.slot} · retrieved {fmtTime(sel.state.provenance.retrieved_at)}</dd>
            <dt>Market</dt><dd className="mono">{sel.pda}</dd>
            <dt>Creator</dt><dd className="mono">{sel.trust.authority}</dd>
            <dt>Resolution</dt><dd>{sel.trust.note}</dd>
            <dt>Reserves (raw)</dt><dd>YES {Number(sel.state.liquidity.reserve_yes_raw).toLocaleString()} · NO {Number(sel.state.liquidity.reserve_no_raw).toLocaleString()}</dd>
            <dt>Ends</dt><dd>{fmtTime(sel.status.end_ts)}</dd>
          </dl>
          {!me ? <Note>Sign in first (top right) to open a room.</Note>
            : sel.trust.authority_status !== "curated" ? <Note icon={<Shield size={14} />}>Rooms can only be opened on markets from curated creators.</Note>
            : <>
              <label className="field-label">Room title<input placeholder={sel.question.slice(0, 120)} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></label>
              <Note>Rooms are invite-only. You can invite one other participant from the room.</Note>
              <button className="button button-primary button-full" disabled={act.busy} onClick={create}><Plus size={15} /> Create a Conviction Room</button>
            </>}
          <Err e={act.error} />
        </>}
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ Rooms (also the picker for room-scoped tools)
function Rooms({ target }: { target?: string }) {
  const { me } = useSession();
  const { go } = useRoute();
  const [rooms, setRooms] = useState<any[] | null>(null);
  useEffect(() => { if (me) api("GET", "/v1/rooms").then((r) => setRooms(r.items)).catch(() => setRooms([])); }, [me]);
  const label: Record<string, string> = { scenarios: "Scenario Lab", snapshot: "Snapshot Inspector", verify: "Verification" };
  return (
    <>
      <PageHeading title={target ? label[target] ?? "Choose a room" : "Your rooms"} detail={target ? "This tool works inside a room, so both participants use the same snapshot. Choose a room." : "Rooms are invite-only. Create one from Discover, or open an invite link from a teammate."}
        actions={<button className="button button-secondary" onClick={() => go("/")}><Plus size={15} /> New room from Discover</button>} />
      {!me ? <NeedSignIn what="see your rooms" /> : <>
        {rooms?.length === 0 && <div className="panel empty-row">No rooms yet. Open one from a market on Discover.</div>}
        <div className="room-list">{rooms?.map((r, i) => (
          <motion.button key={r.id} className="panel room-row" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} onClick={() => go(`/rooms/${r.id}${target ? `/${target}` : ""}`)}>
            <div className="market-token small-token">◎</div>
            <div className="room-row-copy"><strong>{r.title}</strong><span>{r.market_question}</span></div>
            <div className="room-row-meta"><Tag tone={r.status === "open" ? "green" : "neutral"}>{r.status.toUpperCase()}</Tag><span><Users size={13} /> {r.members}</span><span>{r.role}</span><span>active {ago(r.last_activity)}</span></div>
            <ChevronRight size={16} className="muted-icon" />
          </motion.button>))}
        </div>
      </>}
    </>
  );
}

// ------------------------------------------------------------------ Portfolio
function Portfolio() {
  const { me } = useSession();
  return (
    <>
      <PageHeading eyebrow="PERSONAL EXPOSURE" title="Portfolio" detail="Your own wallet. No pooled funds, no shared custody." actions={<Tag tone="neutral">{me ? "Signed in" : "Not signed in"}</Tag>} />
      {!me ? <NeedSignIn what="see your wallet" /> : (
        <div className="panel portfolio-empty">
          <div className="empty-icon"><Wallet size={25} /></div>
          <h3 className="mono">{me.wallet}</h3>
          <p>Conviction holds no funds and no keys. Trading is not enabled in this build, so there are no positions or intents to show here. Balances live in your wallet.</p>
          <a className="button button-secondary" href={`https://solscan.io/account/${me.wallet}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Inspect on Solscan (Devnet) <ExternalLink size={14} /></a>
        </div>
      )}
      <div className="portfolio-grid">
        <div className="panel"><div className="eyebrow">RESEARCH EXPOSURE</div><h3>Scenarios, not positions</h3><p>Scenarios in your rooms are simulations from snapshots. They never create a trade.</p><Tag tone="purple">SIMULATED only</Tag></div>
        <div className="panel"><div className="eyebrow">EXECUTION HISTORY</div><h3>No execution records</h3><p>Intent-linked, verified transactions would appear here once the reviewed trading path is built.</p><Tag tone="neutral">Not enabled</Tag></div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Invite
function Invite() {
  const { me } = useSession();
  const { go } = useRoute();
  const token = useRef<string | null>(null);
  const act = useAction();
  if (token.current === null) {
    token.current = location.hash.slice(1) || null;
    if (location.hash) history.replaceState(null, "", "/invite"); // remove the token from the URL immediately
  }
  return (
    <>
      <PageHeading eyebrow="INVITATION" title="Join a Conviction Room" />
      {!token.current ? <div className="panel empty-row">This invite link has no token, or it was already used in this tab.</div>
        : !me ? <NeedSignIn what="accept the invite" />
        : <div className="panel portfolio-empty">
            <div className="empty-icon"><Users size={25} /></div>
            <h3>You were invited to a room</h3>
            <p>Accepting adds you as a participant. You keep full control of your own wallet; the room cannot trade for you.</p>
            <button className="button button-primary" disabled={act.busy} onClick={async () => { const r = await act.run(() => api("POST", "/v1/invites/accept", { token: token.current })); if (r) { toast.success("Joined the room"); go(`/rooms/${r.room_id}`); } }}>Accept invite <ArrowRight size={15} /></button>
            <Err e={act.error} />
          </div>}
    </>
  );
}

// ------------------------------------------------------------------ root
function Router() {
  const { path } = useRoute();
  const m = path.match(/^\/rooms\/([0-9a-f-]{36})(?:\/(\w+))?$/);
  if (m) return <Room roomId={m[1]!} tab={m[2] === "dissent" || !m[2] ? "overview" : m[2]} />;
  const pick = path.match(/^\/pick\/(\w+)$/);
  if (pick) return <Rooms target={pick[1]} />;
  if (path === "/rooms") return <Rooms />;
  if (path === "/lab") return <Rooms target="scenarios" />;
  if (path === "/verify") return <Rooms target="verify" />;
  if (path === "/portfolio") return <Portfolio />;
  if (path === "/invite") return <Invite />;
  return <Discover />;
}

export default function App() {
  const [path, setPath] = useState(location.pathname);
  const [q, setQ] = useState("");
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const go = (p: string) => { if (p !== location.pathname) history.pushState(null, "", p); setPath(p); window.scrollTo(0, 0); };
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint="https://api.devnet.solana.com">
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <RouteCtx.Provider value={{ path, go }}>
            <SearchCtx.Provider value={{ q, setQ }}>
              <SessionProvider>
                <NoticeProvider>
                  <MotionConfig reducedMotion="user"><Shell><Router /></Shell></MotionConfig>
                </NoticeProvider>
              </SessionProvider>
            </SearchCtx.Provider>
          </RouteCtx.Provider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
