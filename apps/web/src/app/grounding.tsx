// G5 stage 1: scenario grounding UI. A grounding is the author's CLAIM about why an input was chosen. Conviction records it,
// shows who made it and lets others ask about it. It never says an input is "supported" or "correct".
import { useState } from "react";
import { Link2, Sigma } from "lucide-react";
import { api, crid, pct, short, usdc } from "../api";
import { Err, Prov, Tag, useAction } from "./ui";
import { activeAssumptions, challengesOn, evKind, isLive, isOpen, who } from "./model";
export type InputType = "hypothetical_price" | "liquidity_scale" | "trade";
export interface InputRow { type: InputType; index: number; label: string }
export interface ItemDraft { assumptionId: string; evidenceIds: string[]; rationale: string }
export interface GroundingDraft { thesisId: string; items: Partial<Record<InputType, ItemDraft>> }
export const emptyDraft = (): GroundingDraft => ({ thesisId: "", items: {} });
const blank: ItemDraft = { assumptionId: "", evidenceIds: [], rationale: "" };
export const describeAssumption = (a: any): string => a.type === "hypothetical_price" ? `Hypothetical YES price ${(Number(a.price) * 100).toFixed(0)}%`
  : a.type === "liquidity_scale" ? `Liquidity ×${a.factor}` : `Trade ${a.direction} ${(Number(a.amount_in_raw) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 })}`;
/** Turns the draft into the API payload, or says what is missing. Items with no rationale and no citation are simply not grounded. */
export function buildGrounding(d: GroundingDraft, inputs: InputRow[]): { payload?: any; problem?: string } {
  const items: any[] = [];
  for (const row of inputs) {
    const it = d.items[row.type];
    if (!it) continue;
    const touched = it.rationale.trim() || it.assumptionId || it.evidenceIds.length;
    if (!touched) continue;
    if (!it.rationale.trim()) return { problem: `Add a short reason for: ${row.label}.` };
    if (!it.assumptionId && !it.evidenceIds.length) return { problem: `Cite a thesis assumption or evidence for: ${row.label}.` };
    items.push({ engine_assumption_index: row.index, ...(it.assumptionId ? { thesis_assumption_id: it.assumptionId } : {}), evidence_ids: it.evidenceIds, rationale: it.rationale.trim() });
  }
  if (!items.length) return {};
  return { payload: { ...(d.thesisId ? { thesis_id: d.thesisId } : {}), items } };
}
export function GroundingEditor({ s, inputs, draft, setDraft }: { s: any; inputs: InputRow[]; draft: GroundingDraft; setDraft: (d: GroundingDraft) => void }) {
  const theses = s.theses.filter(isLive);
  const thesis = theses.find((t: any) => t.id === draft.thesisId);
  const evidence = s.evidence.filter(isLive);
  const patch = (type: InputType, p: Partial<ItemDraft>) => setDraft({ ...draft, items: { ...draft.items, [type]: { ...(draft.items[type] ?? blank), ...p } } });
  return (
    <div className="assumption-box grounding-editor">
      <div className="assumption-title"><Link2 size={15} /> Why these inputs? <span className="muted small">optional · your claim, recorded with the scenario</span></div>
      <label className="field-label">Thesis this scenario tests
        <select value={draft.thesisId} onChange={(e) => setDraft({ ...draft, thesisId: e.target.value, items: Object.fromEntries(Object.entries(draft.items).map(([k, v]) => [k, { ...v!, assumptionId: "" }])) })}>
          <option value="">none</option>
          {theses.map((t: any) => <option key={t.id} value={t.id}>{t.side} · {t.revisions[t.revisions.length - 1].title} (r{t.current_rev})</option>)}
        </select></label>
      {inputs.length === 0 && <div className="muted small">Turn on at least one input above to ground it.</div>}
      {inputs.map((row) => {
        const it = draft.items[row.type] ?? blank;
        return (
          <div key={row.type} className="grounding-item">
            <strong>{row.label}</strong>
            <div className="field-grid">
              <label className="field-label">Stands for thesis assumption
                <select value={it.assumptionId} disabled={!thesis} onChange={(e) => patch(row.type, { assumptionId: e.target.value })}>
                  <option value="">none</option>
                  {(thesis ? activeAssumptions(thesis) : []).map((a: any) => <option key={a.id} value={a.id}>{a.text.slice(0, 80)}</option>)}
                </select></label>
              <label className="field-label">Reason (what the evidence says about this value)
                <input value={it.rationale} maxLength={1000} onChange={(e) => patch(row.type, { rationale: e.target.value })} placeholder="e.g. 72% is where the poll lead would put it, if the calendar holds" /></label>
            </div>
            <div className="chip-wrap">
              {evidence.length === 0 && <span className="muted small">No evidence in this room yet.</span>}
              {evidence.map((e: any) => (
                <label key={e.id} className={`filter-chip ${it.evidenceIds.includes(e.id) ? "active" : ""}`} title={e.summary}>
                  <input type="checkbox" className="ev-pick" checked={it.evidenceIds.includes(e.id)}
                    onChange={(ev) => patch(row.type, { evidenceIds: ev.target.checked ? [...it.evidenceIds, e.id].slice(0, 10) : it.evidenceIds.filter((x) => x !== e.id) })} />
                  {evKind[e.kind]?.label ?? e.kind} · {e.title.slice(0, 30)}{e.disputed ? " · disputed" : ""}
                </label>))}
            </div>
          </div>);
      })}
      <div className="muted small">Conviction records the link and who made it. It does not check that the evidence supports the value, and a grounded scenario is not more likely to be right.</div>
    </div>
  );
}
export function GroundingCard({ s, roomId, r, sc }: { s: any; roomId: string; r: any; sc: any }) {
  const g = r.grounding;
  const act = useAction();
  const [asking, setAsking] = useState(false), [text, setText] = useState("");
  if (!g) return <div className="grounding-card"><Tag title="No reasons were recorded for these inputs">UNGROUNDED</Tag> <span className="muted small">The author recorded no reasons for this revision's inputs.</span></div>;
  const open = challengesOn(s, "scenario_grounding", r.id).filter(isOpen);
  const f = g.flags;
  const ask = async () => {
    const ok = await act.run(() => api("POST", `/v1/rooms/${roomId}/challenges`, { client_request_id: crid(), kind: "request_clarification", target_kind: "scenario_grounding", target_id: r.id, body: text.trim() }), "Question recorded");
    if (ok) { setText(""); setAsking(false); }
  };
  return (
    <div className="grounding-card">
      <div className="row-between"><strong><Link2 size={14} /> Grounding</strong><span className="row-gap"><Prov kind="claim">CLAIM by {who(s, sc.author_user_id, sc.author_wallet)}</Prov></span></div>
      {g.thesis && <div className="small">Tests {g.thesis.side} thesis “{g.thesis.title}” as of revision {g.thesis.rev_no}.</div>}
      {(f.cites_retracted_evidence || f.cites_disputed_evidence || f.cites_withdrawn_assumption || f.thesis_retracted) && (
        <div className="chip-wrap">
          {f.cites_retracted_evidence && <Tag tone="red">cites retracted evidence</Tag>}
          {f.cites_disputed_evidence && <Tag tone="amber">cites disputed evidence</Tag>}
          {f.cites_withdrawn_assumption && <Tag tone="amber">cites an assumption since withdrawn</Tag>}
          {f.thesis_retracted && <Tag tone="red">thesis retracted</Tag>}
        </div>)}
      {g.items.map((i: any) => (
        <div key={i.engine_assumption_index} className="grounding-item">
          <strong>{r.assumptions[i.engine_assumption_index] ? describeAssumption(r.assumptions[i.engine_assumption_index]) : `Input ${i.engine_assumption_index + 1}`}</strong>
          <div className="small">“{i.rationale}”</div>
          {i.thesis_assumption && <div className="muted small">Stands for assumption: {i.thesis_assumption.text}{i.thesis_assumption.withdrawn_in_rev ? ` (withdrawn in r${i.thesis_assumption.withdrawn_in_rev})` : ""}</div>}
          <div className="chip-wrap">{i.evidence.map((e: any) => <Tag key={e.id} tone={e.retracted ? "red" : e.disputed ? "amber" : evKind[e.kind]?.tone ?? "neutral"}>{evKind[e.kind]?.label ?? e.kind} · {e.title.slice(0, 32)}{e.retracted ? " · retracted" : e.disputed ? " · disputed" : ""}</Tag>)}</div>
        </div>))}
      <div className="row-between small">
        <span className="muted">GROUNDING HASH <code>{g.grounding_hash.slice(0, 16)}…</code> · {open.length ? `${open.length} open question${open.length > 1 ? "s" : ""}` : "no open questions"}</span>
        <button className="button button-secondary button-small" onClick={() => setAsking((v) => !v)}>{asking ? "Cancel" : "Ask about this"}</button>
      </div>
      {open.map((c: any) => <div key={c.id} className="muted small">{who(s, c.author_user_id, c.author_wallet)} asked: {c.body}{c.responses?.length ? ` · ${c.responses.length} repl${c.responses.length > 1 ? "ies" : "y"}` : ""}</div>)}
      {asking && <div className="field-grid"><input value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="What would you like the author to explain?" />
        <button className="button button-primary button-small" disabled={act.busy || !text.trim()} onClick={ask}>Send question</button></div>}
      <Err e={act.error} />
      <div className="muted small">{g.note} Recorded {short(g.grounding_hash, 6)}.</div>
    </div>
  );
}
/** One cell of the compare table's "Grounded on" row. */
export function groundedOnCell(g: any) {
  if (!g) return <Tag>UNGROUNDED</Tag>;
  const n = g.items.length, ev = new Set(g.items.flatMap((i: any) => i.evidence.map((e: any) => e.id))).size;
  return <span className="small">{g.thesis ? `${g.thesis.side} “${String(g.thesis.title).slice(0, 24)}”` : "no thesis"} · {n} input{n > 1 ? "s" : ""}, {ev} evidence <Prov kind="claim" /> <code>{g.grounding_hash.slice(0, 10)}…</code></span>;
}
/**
 * Sensitivity sweep (G5 step 2). Shown only when the revision's hypothetical price is grounded. The band is the author's to state,
 * so it starts empty. Results are a SIMULATED PREVIEW: nothing is stored, and no value is called right or likely.
 */
export function SensitivityPanel({ roomId, r }: { roomId: string; r: any }) {
  const priceIdx = (r.assumptions ?? []).findIndex((a: any) => a.type === "hypothetical_price");
  const hasTrade = (r.assumptions ?? []).some((a: any) => a.type === "trade");
  const grounded = !!r.grounding?.items?.some((i: any) => i.engine_assumption_index === priceIdx);
  const [low, setLow] = useState(""), [high, setHigh] = useState(""), [steps, setSteps] = useState(9);
  const [res, setRes] = useState<any>(null);
  const act = useAction();
  if (priceIdx < 0 || !hasTrade || !grounded) return null;
  const toDec = (v: string) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n < 100 ? (n / 100).toFixed(4) : null; };
  const lo = toDec(low), hi = toDec(high);
  const valid = lo !== null && hi !== null && Number(lo) < Number(hi) && Number(lo) >= 0.0001 && Number(hi) <= 0.9999;
  const run = async () => { const out = await act.run(() => api("POST", `/v1/rooms/${roomId}/scenarios/sensitivity`, { revision_id: r.id, band: { low: lo, high: hi, steps } })); if (out) setRes(out); };
  const span = res ? Math.max(Number(res.summary.price_after.max) - Number(res.summary.price_after.min), 1e-9) : 1;
  return (
    <div className="grounding-card">
      <div className="row-between"><strong><Sigma size={14} /> How much does this result depend on the starting price?</strong><Prov kind="simulated">SIMULATED PREVIEW</Prov></div>
      <div className="muted small">Re-runs this revision with the same snapshot, trade and other inputs, changing only the hypothetical starting price across a band you state. Nothing is saved.</div>
      <div className="field-grid">
        <label className="field-label">Band low (YES price, %)<input inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value)} placeholder="e.g. 60" /></label>
        <label className="field-label">Band high (%)<input inputMode="decimal" value={high} onChange={(e) => setHigh(e.target.value)} placeholder="e.g. 80" /></label>
        <label className="field-label">Points<select value={steps} onChange={(e) => setSteps(Number(e.target.value))}>{[5, 9, 13, 21].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <button className="button button-secondary button-small" disabled={!valid || act.busy} onClick={run}>{act.busy ? "Running…" : "Run sweep"}</button>
      </div>
      <Err e={act.error} />
      {res && <>
        <table className="data-table"><thead><tr><th>Starting YES price</th><th>Tokens out</th><th>Price after the trade</th><th /></tr></thead>
          <tbody>{res.points.map((p: any) => (
            <tr key={p.price} className={p.is_authors_value ? "active" : ""}>
              <td>{pct(p.price)} {p.is_authors_value && <Tag tone="blue">AUTHOR'S VALUE</Tag>}</td>
              <td>{usdc(p.trade.out)}</td>
              <td>{pct(p.trade.price_after)}{p.outside_modeled_range && <> <Tag tone="amber" title="The trade is too large for the float64 curve solve; this row is not reliable">OUTSIDE MODELED RANGE</Tag></>}</td>
              <td><div className="sens-bar"><i style={{ width: `${Math.max(2, ((Number(p.trade.price_after) - Number(res.summary.price_after.min)) / span) * 100)}%` }} /></div></td>
            </tr>))}</tbody></table>
        <div className="small">Across {pct(res.points[0].price)} to {pct(res.points[res.points.length - 1].price)}: tokens out {usdc(res.summary.out.min)} to {usdc(res.summary.out.max)}; price after {pct(res.summary.price_after.min)} to {pct(res.summary.price_after.max)}.</div>
        <div className="muted small">{res.note}</div>
      </>}
    </div>
  );
}
