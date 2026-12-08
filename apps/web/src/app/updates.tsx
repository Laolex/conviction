// G5 steps 3 and 4 UI: stated-likelihood updates on a thesis, and the outcome scorecard.
// Wording rule: every number here is a participant's stated claim or arithmetic on one. Nothing is called a probability of the market,
// a forecast, or a checked result.
import { useEffect, useMemo, useState } from "react";
import { Calculator, Scale } from "lucide-react";
import { api, crid, short } from "../api";
import { Err, Prov, Tag, useAction } from "./ui";
import { challengesOn, evKind, isLive, isOpen, latest, who } from "./model";
const p100 = (x: string) => `${(Number(x) * 100).toFixed(2)}%`;
const LR_OK = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,4})?$/;
const lrValid = (v: string) => LR_OK.test(v) && Number(v) >= 0.01 && Number(v) <= 100;
const DISCLOSURE_TEXT: Record<string, string> = {
  stated_inputs_are_claims: "Every input is someone's claim.",
  prior_is_the_thesis_authors_stated_confidence: "The starting point is the thesis author's stated confidence.",
  likelihood_ratios_multiplied_assuming_independence: "Ratios are multiplied as if the pieces of evidence were independent. Conviction cannot check that.",
  not_a_market_probability: "Not an estimate of the market's probability.",
  not_calibrated: "Not calibrated against outcomes.",
};
function Arithmetic({ a, s }: { a: any; s: any }) {
  const title = (id: string) => s.evidence.find((e: any) => e.id === id)?.title ?? short(id, 6);
  return (
    <div className="grounding-item">
      <div className="small">Start: {p100(a.prior.yes)} <span className="muted">({a.prior.from})</span></div>
      {a.steps.map((st: any) => <div key={st.evidence_id} className="small">× {st.lr} for “{title(st.evidence_id).slice(0, 40)}” → {p100(st.posterior_yes)}</div>)}
      <div><strong>Result of these stated numbers: YES {p100(a.posterior.yes)}</strong> <Prov kind="claim" /> <Tag>NOT A MARKET PROBABILITY</Tag></div>
      <ul className="small muted" style={{ margin: "4px 0 0 16px" }}>{a.disclosures.map((d: string) => <li key={d}>{DISCLOSURE_TEXT[d] ?? d}</li>)}</ul>
    </div>
  );
}
function Ask({ roomId, targetId }: { roomId: string; targetId: string }) {
  const act = useAction();
  const [open, setOpen] = useState(false), [text, setText] = useState("");
  const send = async () => { if (await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "stated_update", target_id: targetId, body: text.trim() }), "Question recorded")) { setText(""); setOpen(false); } };
  return (
    <span>
      <button className="button button-secondary button-small" onClick={() => setOpen((v) => !v)}>{open ? "Cancel" : "Ask about this"}</button>
      {open && <div className="field-grid"><input value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="What would you like the author to explain?" />
        <button className="button button-primary button-small" disabled={act.busy || !text.trim()} onClick={send}>Send question</button></div>}
      <Err e={act.error} />
    </span>
  );
}
export function StatedUpdateBox({ t, s, roomId }: { t: any; s: any; roomId: string }) {
  const mine = (s.stated_updates ?? []).filter((u: any) => u.thesis.id === t.id);
  const [open, setOpen] = useState(false);
  const rev = latest(t);
  return (
    <div className="grounding-card stated-updates">
      <div className="row-between">
        <strong><Calculator size={14} /> Stated likelihood updates</strong>
        {!t.retracted_at && <button className="button button-secondary button-small" onClick={() => setOpen((v) => !v)}>{open ? "Close" : "State an update"}</button>}
      </div>
      <div className="muted small">Say how many times more likely a piece of evidence is if YES wins than if NO wins. Conviction multiplies your numbers into this thesis's stated confidence ({(rev.confidence_bps / 100).toFixed(0)}%) and shows the arithmetic. It does not judge the numbers.</div>
      {open && <UpdateForm t={t} s={s} roomId={roomId} done={() => setOpen(false)} />}
      {mine.map((u: any) => {
        const asked = challengesOn(s, "stated_update", u.id).filter(isOpen);
        return (
          <div key={u.id} className="grounding-item">
            <div className="row-between small"><span>{who(s, u.author_user_id, u.author_wallet)} stated, on revision {u.thesis.rev_no}:</span><Prov kind="claim">CLAIM</Prov></div>
            <Arithmetic a={u} s={s} />
            {u.items.map((i: any) => <div key={i.evidence_id} className="small muted">{i.lr}× · {evKind[i.kind]?.label ?? i.kind} “{i.title.slice(0, 32)}”{i.retracted ? " · retracted" : i.disputed ? " · disputed" : ""} — {i.rationale}</div>)}
            <div className="chip-wrap">
              {u.integrity !== "consistent" && <Tag tone="red">RECORD DOES NOT RECOMPUTE</Tag>}
              {u.flags.cites_retracted_evidence && <Tag tone="red">cites retracted evidence</Tag>}
              {u.flags.cites_disputed_evidence && <Tag tone="amber">cites disputed evidence</Tag>}
              {u.flags.thesis_retracted && <Tag tone="red">thesis retracted</Tag>}
            </div>
            <div className="row-between small"><span className="muted">HASH <code>{u.update_hash.slice(0, 16)}…</code> · {asked.length ? `${asked.length} open question${asked.length > 1 ? "s" : ""}` : "no open questions"}</span><Ask roomId={roomId} targetId={u.id} /></div>
            {asked.map((c: any) => <div key={c.id} className="muted small">{who(s, c.author_user_id, c.author_wallet)} asked: {c.body}</div>)}
          </div>);
      })}
      {mine.length === 0 && !open && <div className="muted small">No stated updates for this thesis yet.</div>}
    </div>
  );
}
type Row = { on: boolean; lr: string; reason: string };
function UpdateForm({ t, s, roomId, done }: { t: any; s: any; roomId: string; done: () => void }) {
  const evidence = s.evidence.filter(isLive);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [preview, setPreview] = useState<any>(null), [problem, setProblem] = useState<string | null>(null);
  const act = useAction();
  const chosen = useMemo(() => Object.entries(rows).filter(([, r]) => r.on), [rows]);
  const valid = chosen.length > 0 && chosen.length <= 10 && chosen.every(([, r]) => lrValid(r.lr));
  const key = JSON.stringify(chosen.map(([id, r]) => [id, r.lr]));
  useEffect(() => {
    if (!valid) { setPreview(null); setProblem(chosen.length ? "Enter each ratio as a number from 0.01 to 100 with at most 4 decimals." : null); return; }
    let off = false;
    const timer = setTimeout(() => {
      api("POST", `/v1/rooms/${roomId}/stated-updates/preview`, { thesis_id: t.id, items: chosen.map(([evidence_id, r]) => ({ evidence_id, lr: r.lr })) })
        .then((r) => { if (!off) { setPreview(r); setProblem(null); } })
        .catch((e) => { if (!off) { setPreview(null); setProblem(e?.body?.title ?? String(e?.message ?? e)); } });
    }, 300);
    return () => { off = true; clearTimeout(timer); };
  }, [key, roomId, t.id]);
  const set = (id: string, p: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { on: false, lr: "", reason: "" }), ...p } }));
  const needReasons = chosen.some(([, r]) => !r.reason.trim());
  const record = async () => {
    const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/stated-updates`, { client_request_id: crid(), thesis_id: t.id, items: chosen.map(([evidence_id, r]) => ({ evidence_id, lr: r.lr, rationale: r.reason.trim() })) }), "Update recorded");
    if (r) done();
  };
  return (
    <div className="grounding-editor">
      {evidence.length === 0 && <div className="muted small">Add evidence to the room first.</div>}
      {evidence.map((e: any) => {
        const r = rows[e.id] ?? { on: false, lr: "", reason: "" };
        return (
          <div key={e.id} className="grounding-item">
            <label className="row-gap"><input type="checkbox" className="ev-pick" checked={r.on} onChange={(ev) => set(e.id, { on: ev.target.checked })} /> <Prov kind={e.kind} /> {e.title}{e.disputed ? " · disputed" : ""}</label>
            {r.on && <div className="field-grid">
              <label className="field-label">Likelihood ratio: P(this evidence | YES) ÷ P(this evidence | NO)<input inputMode="decimal" value={r.lr} onChange={(ev) => set(e.id, { lr: ev.target.value })} placeholder="e.g. 2 means twice as likely if YES" /></label>
              <label className="field-label">Why this ratio<input value={r.reason} maxLength={500} onChange={(ev) => set(e.id, { reason: ev.target.value })} placeholder="Short reason" /></label>
            </div>}
          </div>);
      })}
      {problem && <div className="error-box">{problem}</div>}
      {preview && <><div className="muted small">PREVIEW · not saved</div><Arithmetic a={preview} s={s} /></>}
      <div className="editor-actions">
        <button className="button button-primary button-small" disabled={!preview || needReasons || act.busy} onClick={record} title={needReasons ? "Add a reason for each ratio" : ""}>{act.busy ? "Recording…" : "Record this update"}</button>
      </div>
      <Err e={act.error} />
    </div>
  );
}
/** Outcome scorecard (G5 step 4). Per thesis only; ordered by creation, never by score. */
export function Scorecard({ s, roomId }: { s: any; roomId: string }) {
  const [data, setData] = useState<any>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    api("GET", `/v1/rooms/${roomId}/scorecard`).then((r) => { if (!off) setData(r); }).catch((e) => { if (!off) setErr(e?.body?.title ?? String(e?.message ?? e)); });
    return () => { off = true; };
  }, [roomId, s.as_of_seq]);
  if (err) return <section className="panel"><div className="error-box">Scorecard unavailable: {err}</div></section>;
  if (!data) return null;
  const thesisTitle = (id: string) => { const t = s.theses.find((x: any) => x.id === id); return t ? latest(t).title : short(id, 6); };
  return (
    <section className="panel scorecard">
      <div className="row-between"><strong><Scale size={15} /> Outcome scorecard</strong>{data.resolution && <Prov kind="observed">OBSERVED · resolved by the market's creator</Prov>}</div>
      {data.status === "not_resolved" && <div className="muted small">The market is not resolved. After its creator resolves it, each thesis is scored here from the confidence its author had stated beforehand.</div>}
      {data.status === "resolved_not_yet_recorded" && <div className="muted small">The market reads as resolved, but Conviction has not recorded its first sighting yet. Scores appear once it has.</div>}
      {data.status === "resolved" && <>
        <div className="small">Outcome: <strong>{data.resolution.outcome}</strong>, first seen by Conviction at slot {data.resolution.observed_slot}. {data.resolution.provenance.note}</div>
        <table className="data-table"><thead><tr><th>Thesis</th><th>Stated confidence (revision)</th><th>Result for its side</th><th>Brier score</th></tr></thead>
          <tbody>{data.theses.map((t: any) => (
            <tr key={t.thesis_id}>
              <td><Tag tone={t.side === "YES" ? "green" : "red"}>{t.side}</Tag> {thesisTitle(t.thesis_id)} <span className="muted small">· {who(s, t.author_user_id, t.author_wallet)}</span></td>
              {t.scored
                ? <><td>{(t.confidence_bps / 100).toFixed(0)}% (r{t.rev_no}){t.revised_after_resolution_observed && <> <Tag tone="amber" title="Later revisions are not scored">revised later</Tag></>}</td>
                  <td>{t.thesis_won ? "its side won" : "its side lost"}</td><td><code>{t.brier}</code></td></>
                : <td colSpan={3} className="muted">not scored: {String(t.reason).replace(/_/g, " ")}</td>}
            </tr>))}</tbody></table>
        <div className="muted small">Brier score = (stated confidence − 1 if its side won, else 0)². Lower is closer; 0.25 is what saying 50% always gives.</div>
      </>}
      <ul className="small muted" style={{ margin: "4px 0 0 16px" }}>{data.limits.map((l: string) => <li key={l}>{l}</li>)}</ul>
      <div className="muted small">{data.provenance_note}</div>
    </section>
  );
}
