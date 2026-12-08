// Snapshot Inspector: exactly what was captured, from where, and what its hash does and does not prove.
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Copy, Database, ExternalLink, FileCheck2, ShieldCheck } from "lucide-react";
import { api, fmtTime, pct, short } from "../api";
import { SnapshotStrip } from "../viz";
import { Corr, Err, PanelHead, Prov, SectionTitle, Tag, copy, useAction } from "./ui";
import { snapP } from "./model";

const PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const fmtField = (k: string, v: any) => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (/_ts$/.test(k) && typeof v === "number") return `${v} (${fmtTime(v)})`;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};

export function SnapshotInspector({ s }: { s: any; roomId: string }) {
  const [id, setId] = useState<string | null>(s.snapshots[s.snapshots.length - 1]?.id ?? null);
  const [v, setV] = useState<Record<string, any>>({});
  const act = useAction();
  const x = s.snapshots.find((y: any) => y.id === id);
  const check = async () => { if (!x) return; const r = await act.run(() => api("GET", `/v1/verification/snapshots/${x.id}`)); if (r) setV((o) => ({ ...o, [x.id]: r })); };
  useEffect(() => { if (x && !v[x.id]) check(); }, [id]);
  if (!x) return <div className="panel empty-row">No snapshot yet. Capture one from the room Overview.</div>;
  const res = v[x.id];
  const decoded = Object.entries(x.decoded ?? {}).filter(([k]) => k !== "name_bytes");
  const sec = x.secondary_observation;
  return (
    <>
      <SectionTitle eyebrow="PROVENANCE & STATE" title={`Snapshot ${x.label ?? ""} @${Number(x.slot).toLocaleString()}`} detail="Inspect the captured market identity, source state, integrity fingerprint and authenticity limits."
        action={<div className="chip-wrap">{s.snapshots.map((y: any) => <button key={y.id} className={`filter-chip ${y.id === id ? "active" : ""}`} onClick={() => setId(y.id)}>{y.label ?? "snapshot"} @{y.slot}</button>)}</div>} />
      {s.snapshots.length > 1 && <SnapshotStrip points={s.snapshots.map((y: any) => ({ id: y.id, t: new Date(y.retrieved_at).getTime() / 1000, p: snapP(y), slot: String(y.slot), label: y.label ?? null, corroboration: y.corroboration }))} />}
      <div className="snapshot-layout">
        <div className="column-stack">
          <section className="panel snapshot-overview">
            <PanelHead title={<><Database size={17} /> Snapshot metadata</>} right={<Prov kind="observed">OBSERVED @{x.slot}</Prov>} />
            <div className="metadata-grid">
              <div><span>Network</span><strong>Solana Devnet</strong></div>
              <div><span>Slot</span><strong>{Number(x.slot).toLocaleString()}</strong></div>
              <div><span>Market address</span><strong className="mono" title={x.market_pda}>{short(x.market_pda, 6)}</strong></div>
              <div><span>Captured at</span><strong>{fmtTime(x.retrieved_at)}</strong></div>
              <div><span>Program</span><strong className="mono" title={PROGRAM}>{short(PROGRAM)}</strong></div>
              <div><span>Captured by</span><strong className="mono">{short(x.captured_wallet)}</strong></div>
              <div><span>P(YES) at capture</span><strong>{pct(String(snapP(x)))}</strong></div>
              <div><span>Depth L at capture</span><strong>{x.l_eff_at_capture ? Number(x.l_eff_at_capture).toLocaleString() : "—"}</strong></div>
            </div>
          </section>
          <section className="panel">
            <PanelHead title="Captured market fields" right={<span className="muted small">Decoded with the pinned IDL</span>} />
            <table className="data-table"><thead><tr><th>Field</th><th>Captured value</th><th>Classification</th></tr></thead>
              <tbody>
                <tr><td>probability_yes</td><td>{snapP(x).toFixed(6)}</td><td><Prov kind="observed" /> <span className="muted small">computed by the engine</span></td></tr>
                {decoded.map(([k, val]) => <tr key={k}><td>{k}</td><td className="mono">{fmtField(k, val)}</td><td><Prov kind="observed" /></td></tr>)}
              </tbody></table>
            <p className="footnote">Raw values decoded from the account bytes returned by {x.rpc_label}. Fixed-point fields are shown as numbers for display.</p>
          </section>
        </div>
        <div className="column-stack">
          <section className="panel integrity-panel">
            <PanelHead title={<><FileCheck2 size={17} /> Integrity assessment</>} right={<button className="button button-small button-secondary" disabled={act.busy} onClick={check}><ShieldCheck size={13} /> {act.busy ? "Checking…" : "Re-run"}</button>} />
            {res ? <>
              <Item ok={res.integrity.result === "consistent"} title={`Hash recompute: ${res.integrity.result}`} text={res.integrity.meaning} />
              <Item ok={res.identity.result === "identity_match" ? (res.identity.corroboration === "two_provider" ? true : null) : res.identity.result === "unavailable" ? null : false} title={`Market identity: ${res.identity.result.replace(/_/g, " ")}`} text={res.identity.meaning} extra={<Corr c={res.identity.corroboration} />} />
              <Item ok={null} title="Volatile-field authenticity: not established" text={`${res.authenticity.text} (${res.authenticity.not_checkable.join(", ")})`} />
            </> : <div className="muted small">{act.busy ? "Running checks…" : "Not checked yet."}</div>}
            <Err e={act.error} />
            <div className="hash-block"><span>CANONICAL SNAPSHOT HASH</span><code>{x.hash}</code><button className="button button-secondary button-small" onClick={() => copy(x.hash, "Snapshot hash")}><Copy size={13} /> Copy hash</button></div>
          </section>
          <section className="panel">
            <PanelHead title="Source provenance" right={<Corr c={x.corroboration} />} />
            <div className="provider-row"><div className="provider-logo">1</div><div><strong>{x.rpc_label}</strong><span>Primary read at slot {Number(x.slot).toLocaleString()}</span></div><Tag tone="green">Account bytes</Tag></div>
            <div className="provider-row"><div className="provider-logo">2</div><div><strong>{sec?.operator ?? "Secondary provider"}</strong><span>{sec?.answered ? `Identity fields read at slot ${Number(sec.slot).toLocaleString()}` : "Did not answer at capture"}</span></div><Tag tone={sec?.answered ? "green" : "amber"}>{sec?.answered ? "Identity checked" : "No observation"}</Tag></div>
            <p className="footnote">Two providers agreeing means two configured RPC endpoints returned the same identity fields. It is not proof of independent consensus, and hash consistency does not prove the RPC returned this state at that historical slot.</p>
            <a className="text-button" href={`https://solscan.io/account/${x.market_pda}?cluster=devnet`} target="_blank" rel="noopener noreferrer nofollow">Market account on Solscan (Devnet) <ExternalLink size={12} /></a>
          </section>
        </div>
      </div>
    </>
  );
}

function Item({ ok, title, text, extra }: { ok: boolean | null; title: string; text: string; extra?: any }) {
  return (
    <motion.div className={`integrity-item ${ok === false ? "bad" : ok === null ? "warning" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      {ok === true ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}<div><strong>{title} {extra}</strong><span>{text}</span></div>
    </motion.div>
  );
}
