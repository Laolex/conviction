// Shared contexts and primitives for the Conviction UI (visual language from the conviction-frontend prototype,
// data and behaviour from the real API). Rule: nothing on screen is invented; every value states what kind of value it is.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Info, Wallet, X } from "lucide-react";
import { api, ApiFailure, setCsrf, short } from "../api";

// ------------------------------------------------------------------ routing (pathname based)
export const RouteCtx = createContext<{ path: string; go: (p: string) => void }>({ path: "/", go: () => {} });
export const useRoute = () => useContext(RouteCtx);
export function Link({ to, children, className, title }: { to: string; children: ReactNode; className?: string; title?: string }) {
  const { go, path } = useRoute();
  return <a href={to} title={title} className={`${className ?? ""} ${path === to ? "active" : ""}`} onClick={(e) => { e.preventDefault(); go(to); }}>{children}</a>;
}

// ------------------------------------------------------------------ session (sign-in with a message signature only)
export interface Me { user: { id: string; display_name: string | null }; wallet: string; csrf_token: string }
interface Session { me: Me | null; refresh: () => Promise<void>; signIn: () => Promise<void>; signOut: () => Promise<void>; busy: boolean; error: string | null; walletMismatch: boolean }
const SessionCtx = createContext<Session>(null as any);
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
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
      const { message, nonce } = await api("POST", "/v1/auth/nonce", { address });
      const sig = await signMessage(new TextEncoder().encode(message));
      let bin = ""; sig.forEach((b) => (bin += String.fromCharCode(b)));
      const r = await api("POST", "/v1/auth/verify", { address, nonce, signature: btoa(bin) });
      setCsrf(r.csrf_token);
      await refresh();
    } catch (e: any) {
      const name = e?.name ?? "Error";
      const detail = e?.error?.message ?? e?.message ?? String(e);
      console.error("sign-in failed", name, detail, e);
      const walletSide = /Wallet|Plugin|User rejected|rejected|closed/i.test(`${name} ${detail}`);
      setError(walletSide
        ? `Your wallet did not return a signature (${name}${detail && detail !== name ? `: ${detail}` : ""}). This often happens when the wallet was locked or first asked you to approve this site. Press "Sign in" again.`
        : `Sign-in failed: ${detail}`);
    } finally { setBusy(false); }
  }, [publicKey, signMessage, refresh]);
  const signOut = useCallback(async () => { await api("POST", "/v1/auth/logout").catch(() => {}); setMe(null); setCsrf(null); }, []);
  const walletMismatch = !!(me && connected && publicKey && publicKey.toBase58() !== me.wallet);
  return <SessionCtx.Provider value={{ me, refresh, signIn, signOut, busy, error, walletMismatch }}>{children}</SessionCtx.Provider>;
}

// ------------------------------------------------------------------ notices (API 1.7): retry the action after acknowledgement
const NoticeCtx = createContext<(fn: () => Promise<any>) => Promise<any>>(async (fn) => fn());
export const useNoticeGuard = () => useContext(NoticeCtx);
export function NoticeProvider({ children }: { children: ReactNode }) {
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
      <Modal open={!!pending} eyebrow="BEFORE YOU CONTINUE" title="Notice" onClose={() => { pending?.resolve(false); setPending(null); }}>
        <p className="modal-text">{pending?.text}</p>
        <div className="row-end">
          <button className="button button-secondary" onClick={() => { pending?.resolve(false); setPending(null); }}>Cancel</button>
          <button className="button button-primary" onClick={() => { pending?.resolve(true); setPending(null); }}>I understand</button>
        </div>
      </Modal>
    </NoticeCtx.Provider>
  );
}

export function useAction() {
  const guard = useNoticeGuard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { const r = await guard(fn); if (success) toast.success(success); return r; }
    catch (e) {
      setError(e);
      const msg = errText(e);
      if (msg !== "Notice not acknowledged.") toast.error(msg);
      return undefined;
    } finally { setBusy(false); }
  }, [guard]);
  return { busy, error, run, setError };
}
export const errText = (e: unknown) => e instanceof ApiFailure
  ? `${e.body?.title ?? e.message}${e.body?.fields?.length ? ` (${e.body.fields.map((f: any) => `${f.path}: ${f.message}`).join("; ")})` : ""}`
  : String((e as any)?.message ?? e);
export function Err({ e }: { e: unknown }) {
  if (!e) return null;
  return <div className="error-box">{errText(e)}</div>;
}

// ------------------------------------------------------------------ primitives
export type Tone = "neutral" | "green" | "blue" | "amber" | "red" | "purple";
export const Tag = ({ children, tone = "neutral", title }: { children: ReactNode; tone?: Tone; title?: string }) => <span className={`tag tag-${tone}`} title={title}>{children}</span>;

/** Provenance classes (TERM 2): fixed wording, fixed colour. */
const provTone: Record<string, Tone> = { observed: "blue", hypothetical: "amber", simulated: "purple", recorded: "neutral", claim: "neutral", sourced: "green", cache: "blue" };
export const Prov = ({ kind, children }: { kind: keyof typeof provTone | string; children?: ReactNode }) =>
  <span className={`tag tag-${provTone[kind] ?? "neutral"} prov prov-${kind}`}>{children ?? kind.toUpperCase()}</span>;
const corrLabel: Record<string, [string, Tone]> = { two_provider: ["CHAIN · 2 PROVIDERS", "green"], single_source: ["CHAIN · 1 PROVIDER", "amber"], disagree: ["PROVIDERS DISAGREE", "red"], none: ["NO CHAIN DATA", "neutral"] };
export const Corr = ({ c }: { c: string }) => { const [l, t] = corrLabel[c] ?? [c, "neutral" as Tone]; return <Tag tone={t}>{l}</Tag>; };

export function SectionTitle({ eyebrow, title, detail, action }: { eyebrow?: string; title: ReactNode; detail?: ReactNode; action?: ReactNode }) {
  return <div className="section-title"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2>{detail && <p>{detail}</p>}</div>{action}</div>;
}
export function PanelHead({ eyebrow, title, right }: { eyebrow?: string; title: ReactNode; right?: ReactNode }) {
  return <div className="panel-head"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h3>{title}</h3></div>{right}</div>;
}
export const Note = ({ children, icon = <Info size={14} /> }: { children: ReactNode; icon?: ReactNode }) => <div className="notice-inline">{icon}<span>{children}</span></div>;

export function Modal({ open, eyebrow, title, onClose, children, wide }: { open: boolean; eyebrow?: string; title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div role="dialog" aria-modal="true" className={`modal ${wide ? "modal-wide" : ""}`} initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}>
            <div className="modal-head"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h3>{title}</h3></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
            <div className="modal-body">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ------------------------------------------------------------------ people
const avatarTones = ["a", "b", "c", "d", "e"];
export function initials(name?: string | null, wallet?: string | null) {
  const n = (name ?? "").replace(/\(.*?\)/g, "").trim();
  if (n) return n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (wallet ?? "??").slice(0, 2).toUpperCase();
}
export function Avatar({ name, wallet, you, size }: { name?: string | null; wallet?: string | null; you?: boolean; size?: "sm" }) {
  const key = wallet ?? name ?? "";
  let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return <div className={`avatar avatar-${you ? "you" : avatarTones[h % avatarTones.length]} ${size === "sm" ? "avatar-sm" : ""}`} title={name ?? short(wallet)}>{initials(name, wallet)}</div>;
}

/** Relative age for recorded timestamps ("4m ago"). */
export function ago(t?: string | number | null) {
  if (t === null || t === undefined) return "";
  const ms = typeof t === "number" ? t * 1000 : new Date(t).getTime();
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export function until(t: number | string) {
  const unix = typeof t === "number" ? t : /^\d+$/.test(t) ? Number(t) : Date.parse(t) / 1000;
  if (!Number.isFinite(unix)) return "—";
  const s = unix - Date.now() / 1000;
  if (s <= 0) return "ended";
  const d = Math.floor(s / 86400);
  if (d >= 365) return `${(d / 365).toFixed(1)} years`;
  if (d >= 1) return `${d} days`;
  return `${Math.floor(s / 3600)} hours`;
}
export const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error("Copy failed; select the text and copy it"));

// ------------------------------------------------------------------ page scaffolding
export function PageHeading({ eyebrow = "SOLANA PREDICTION MARKETS", title, detail, actions }: { eyebrow?: string; title: ReactNode; detail?: ReactNode; actions?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow} <span className="heading-sep">/</span> DEVNET</div><h1>{title}</h1>{detail && <p>{detail}</p>}</div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}

export function NeedSignIn({ what = "continue" }: { what?: string }) {
  return (
    <div className="panel portfolio-empty">
      <div className="empty-icon"><Wallet size={25} /></div>
      <h3>Sign in to {what}</h3>
      <p>Connect Phantom or Solflare set to <b>Devnet</b>, then press “Sign in”. Signing in asks your wallet to sign a text message. It does not authorize any transaction.</p>
    </div>
  );
}

