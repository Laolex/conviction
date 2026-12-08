// Scenario Lab: prototype layout (forks sidebar, configuration, results), real pinned-engine simulations from snapshots.
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Copy, FlaskConical, GitBranch, Info, Layers3, Plus, Scale, SlidersHorizontal, Zap } from "lucide-react";
import { api, ApiFailure, crid, pct, short, usdc } from "../api";
import { ArrowPlot, CountUp, DepthDecay, ImpactCurve, LineageTree, type CurvePoint, type TreeNode } from "../viz";
import { Err, Note, PanelHead, Prov, Tag, copy, useAction, useSession } from "./ui";
import { dirLabel, snapP } from "./model";
import { GroundingCard, GroundingEditor, SensitivityPanel, buildGrounding, emptyDraft, groundedOnCell, type InputRow } from "./grounding";

export function Lab({ s, roomId }: { s: any; roomId: string }) {
  const { me } = useSession();
  const lastSnap = s.snapshots[s.snapshots.length - 1];
  const [parent, setParent] = useState<string>(lastSnap ? `snapshot:${lastSnap.id}` : "");
  const [name, setName] = useState("");
  const [usePrice, setUsePrice] = useState(true), [price, setPrice] = useState(0.72);
  const [useScale, setUseScale] = useState(false), [scale, setScale] = useState(1);
  const [useTrade, setUseTrade] = useState(true), [dir, setDir] = useState("usdcToYes"), [amount, setAmount] = useState("0.25");
  const [selected, setSelected] = useState<string | null>(s.scenarios[s.scenarios.length - 1]?.id ?? null);
  const [compare, setCompare] = useState<string[]>([]);
  const [cmp, setCmp] = useState<any>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const act = useAction();
  const revs = s.scenarios.flatMap((sc: any) => sc.revisions.map((r: any) => ({ ...r, sc })));
  const hypo = useMemo(() => {
    const a: any[] = [];
    if (usePrice) a.push({ type: "hypothetical_price", price: price.toFixed(2) });
    if (useScale) a.push({ type: "liquidity_scale", factor: scale.toFixed(2) });
    return a;
  }, [usePrice, price, useScale, scale]);
  const assumptions = () => [...hypo, ...(useTrade ? [{ type: "trade", direction: dir, amount_in_raw: String(Math.round(Number(amount) * 1e6)) }] : [])];
  // Same order as assumptions(): hypothetical inputs first, then the trade. Grounding items are keyed by input type, then mapped to these indices.
  const inputRows: InputRow[] = useMemo(() => {
    const rows: InputRow[] = [];
    if (usePrice) rows.push({ type: "hypothetical_price", index: rows.length, label: `Hypothetical YES price ${(price * 100).toFixed(0)}%` });
    if (useScale) rows.push({ type: "liquidity_scale", index: rows.length, label: `Liquidity ×${scale.toFixed(2)}` });
    if (useTrade) rows.push({ type: "trade", index: rows.length, label: `Trade: ${dirLabel[dir]} ${amount}` });
    return rows;
  }, [usePrice, price, useScale, scale, useTrade, dir, amount]);
  const submit = async (reviseOf?: any) => {
    const g = buildGrounding(draft, inputRows);
    if (g.problem) { toast.error(g.problem); return; }
    const grounding = g.payload ? { grounding: g.payload } : {};
    if (reviseOf) {
      const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/scenarios/${reviseOf.id}/revisions`, { client_request_id: crid(), assumptions: assumptions(), config: { slippage_bps: 100 }, ...grounding }), "New revision simulated");
      if (r) setDraft(emptyDraft());
      return r;
    }
    const [kind, id] = parent.split(":");
    const r = await act.run(() => api("POST", `/v1/rooms/${roomId}/scenarios`, { client_request_id: crid(), name: name || "Scenario", parent: { kind: kind === "snapshot" ? "snapshot" : "scenario_revision", id }, assumptions: assumptions(), config: { slippage_bps: 100 }, ...grounding }), "Scenario simulated and saved");
    if (r?.scenario?.id) { setSelected(r.scenario.id); setName(""); setDraft(emptyDraft()); }
    return r;
  };
  const runCompare = async () => { const r = await act.run(() => api("GET", `/v1/rooms/${roomId}/scenarios/compare?ids=${compare.join(",")}`)); if (r) setCmp(r); };
  const tree: TreeNode[] = useMemo(() => {
    const ownerOfRev = new Map<string, string>();
    s.scenarios.forEach((sc: any) => sc.revisions.forEach((r: any) => ownerOfRev.set(r.id, sc.id)));
    return [
      ...s.snapshots.map((x: any) => ({ id: `snapshot:${x.id}`, parent: null, kind: "snapshot" as const, label: `Snapshot ${x.label ?? ""} @${x.slot}`, sub: `P(YES) ${pct(String(snapP(x)))} · ${x.hash.slice(0, 10)}…`, selected: parent === `snapshot:${x.id}` })),
      ...s.scenarios.map((sc: any) => {
        const last = sc.revisions[sc.revisions.length - 1];
        const t = last?.simulation?.output?.trades?.[0];
        const par = sc.parent_revision_id && ownerOfRev.get(sc.parent_revision_id) ? `sc:${ownerOfRev.get(sc.parent_revision_id)}` : `snapshot:${sc.root_snapshot_id}`;
        return { id: `sc:${sc.id}`, parent: par, kind: "scenario" as const, label: sc.name, sub: `${sc.revisions.length} rev · ${short(sc.author_wallet)}${t ? ` · → ${pct(t.price_after)}` : ""}`, selected: sc.id === selected };
      }),
    ];
  }, [s, parent, selected]);
  const pickNode = (id: string) => {
    if (id.startsWith("snapshot:")) { setParent(id); toast("New scenarios will start from this snapshot"); return; }
    setSelected(id.slice(3));
  };
  const forkSelected = () => {
    const sc = s.scenarios.find((x: any) => x.id === selected);
    const last = sc?.revisions[sc.revisions.length - 1];
    if (!last) return;
    setParent(`revision:${last.id}`); setName(`Fork of ${sc.name}`.slice(0, 120));
    toast(`New scenario will fork ${sc.name} r${last.rev_no}`);
    document.getElementById("scenario-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const sel = s.scenarios.find((x: any) => x.id === selected);
  const forksOf = (pid: string | null, depth: number): any[] => s.scenarios.filter((sc: any) => (pid === null ? !sc.parent_revision_id : sc.revisions && revs.find((r: any) => r.id === sc.parent_revision_id)?.sc.id === pid))
    .flatMap((sc: any) => [{ sc, depth }, ...forksOf(sc.id, depth + 1)]);
  const ordered = forksOf(null, 0);
  return (
    <>
      <div className="scenario-layout">
        {/* -------- forks sidebar */}
        <div className="panel scenario-sidebar">
          <PanelHead eyebrow={`ROOM #${roomId.slice(0, 8)}`} title="Scenario forks" right={<button className="icon-button" onClick={forkSelected} disabled={!sel} title="Fork the selected scenario"><Plus size={17} /></button>} />
          {s.snapshots.map((x: any) => (
            <button key={x.id} className={`source-snapshot ${parent === `snapshot:${x.id}` ? "on" : ""}`} onClick={() => setParent(`snapshot:${x.id}`)} title="Start new scenarios from this snapshot">
              <Layers3 size={16} /><div><strong>Snapshot {x.label ?? ""} @{x.slot}</strong><span>Immutable source state · P(YES) {pct(String(snapP(x)))}</span></div><Tag tone="green">Source</Tag></button>))}
          {s.snapshots.length === 0 && <Note>Capture a snapshot on the Overview first. Every scenario starts from one.</Note>}
          <AnimatePresence initial={false}>
            {ordered.map(({ sc, depth }) => (
              <motion.button layout key={sc.id} onClick={() => setSelected(sc.id)} className={`fork-item ${selected === sc.id ? "active" : ""}`} style={{ paddingLeft: 12 + depth * 16 }} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
                <GitBranch size={15} /><span>{sc.name}</span><Tag>{depth === 0 ? "ROOT" : "FORK"} · r{sc.revisions.length}</Tag>
              </motion.button>))}
          </AnimatePresence>
          <button className="add-dashed" onClick={forkSelected} disabled={!sel}><Plus size={15} /> Fork the selected scenario</button>
          <div className="scenario-sidebar-note"><Info size={14} /> Forks inherit snapshot lineage but have independent assumptions and results. Forks never change their parent.</div>
        </div>

        <div className="column-stack">
          {/* -------- configuration */}
          <section className="panel scenario-editor" id="scenario-editor">
            <PanelHead eyebrow="SCENARIO CONFIGURATION" title={name || "New scenario"} right={<Prov kind="hypothetical">HYPOTHETICAL INPUTS</Prov>} />
            <div className="field-grid">
              <label className="field-label">Scenario name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Poll shift to 72%" /></label>
              <label className="field-label">Start from<select value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value="">choose…</option>
                {s.snapshots.map((x: any) => <option key={x.id} value={`snapshot:${x.id}`}>snapshot {x.label ?? ""} @ {x.slot}</option>)}
                {revs.map((r: any) => <option key={r.id} value={`revision:${r.id}`}>fork of {r.sc.name} r{r.rev_no}</option>)}
              </select></label>
            </div>
            <div className="toggle-row"><label className="switch"><input type="checkbox" checked={usePrice} onChange={(e) => setUsePrice(e.target.checked)} /><i /></label>
              <div className="field-label grow">Hypothetical starting YES price <div className="range-head"><span>1%</span><strong>{(price * 100).toFixed(0)}%</strong><span>99%</span></div>
                <input className="range-input" type="range" min={0.01} max={0.99} step={0.01} value={price} disabled={!usePrice} onChange={(e) => setPrice(Number(e.target.value))} /></div></div>
            <div className="toggle-row"><label className="switch"><input type="checkbox" checked={useScale} onChange={(e) => setUseScale(e.target.checked)} /><i /></label>
              <div className="field-label grow">Liquidity multiplier <div className="range-head"><span>0.25×</span><strong>{scale.toFixed(2)}×</strong><span>3.00×</span></div>
                <input className="range-input" type="range" min={0.25} max={3} step={0.05} value={scale} disabled={!useScale} onChange={(e) => setScale(Number(e.target.value))} /></div></div>
            <div className="toggle-row"><label className="switch"><input type="checkbox" checked={useTrade} onChange={(e) => setUseTrade(e.target.checked)} /><i /></label>
              <div className="field-grid grow">
                <label className="field-label">Trade direction<select value={dir} disabled={!useTrade} onChange={(e) => setDir(e.target.value)}>{Object.entries(dirLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label className="field-label">Trade amount<div className="input-suffix"><input type="number" min="0.000001" step="0.05" value={amount} disabled={!useTrade} onChange={(e) => setAmount(e.target.value)} /><span>units</span></div></label>
              </div></div>
            <div className="assumption-box"><div className="assumption-title"><SlidersHorizontal size={15} /> Assumptions & limitations</div><ul>
              <li>Runs the pinned pm-AMM engine on Conviction's server: time-dependent liquidity, 2% fee. Identical inputs always give the same hash.</li>
              <li>One trade per scenario: the protocol's reference vectors only validate buys of YES (G3 spike 12).</li>
              <li>No other traders, no network or rent fees. Hypothetical states may not be reachable on-chain.</li>
              <li>A liquidity multiplier is hypothetical and does not represent an actual deposit. Outputs are estimates, not quotes.</li>
            </ul></div>
            <GroundingEditor s={s} inputs={inputRows} draft={draft} setDraft={setDraft} />
            <div className="editor-actions">
              {sel && sel.author_user_id === me!.user.id && <button className="button button-secondary" disabled={act.busy} onClick={() => submit(sel)} title="Adds a revision to the selected scenario using the assumptions in this form"><GitBranch size={15} /> New revision of “{sel.name.slice(0, 24)}”</button>}
              <button className="button button-primary" disabled={act.busy || !parent} onClick={() => submit()}><Zap size={15} /> {act.busy ? "Simulating…" : "Run and save scenario"}</button>
            </div>
            <Err e={act.error} />
          </section>

          {/* -------- live preview from the form */}
          <LabCharts s={s} roomId={roomId} parent={parent} hypothetical={hypo} direction={dir} amount={amount} />

          {/* -------- saved result */}
          <ResultsPanel s={s} roomId={roomId} sc={sel} compare={compare} setCompare={setCompare} />
        </div>
      </div>

      <LineageTree nodes={tree} onPick={pickNode} />

      <section className="panel">
        <PanelHead eyebrow="SIDE BY SIDE" title={<><Scale size={17} /> Compare scenarios</>} right={<button className="button button-primary button-small" disabled={compare.length < 2 || act.busy} onClick={runCompare}><Scale size={14} /> Compare {compare.length || ""} selected</button>} />
        <div className="chip-wrap">{revs.map((r: any) => <label key={r.id} className={`filter-chip ${compare.includes(r.id) ? "active" : ""}`}><input type="checkbox" className="rev-pick" checked={compare.includes(r.id)} onChange={(e) => { const on = e.target.checked; setCompare((c) => on ? [...c.filter((x) => x !== r.id), r.id].slice(-3) : c.filter((x) => x !== r.id)); }} /> {r.sc.name} r{r.rev_no}</label>)}</div>
        {revs.length < 2 && <div className="muted small">Run at least two scenarios to compare them.</div>}
        {cmp && <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="muted small">Common snapshot {short(cmp.snapshot.id, 6)} @ {cmp.snapshot.slot}</div>
          <table className="data-table"><thead><tr><th>Field</th>{cmp.items.map((i: any) => <th key={i.revision_id}>{i.scenario_name} r{i.rev_no}</th>)}</tr></thead>
            <tbody>
              <tr><td>Starting price used</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.hypothetical_state ? <>{pct(i.output.hypothetical_state.price)} <Prov kind="hypothetical" /></> : <>{pct(i.output.state_at_as_of.price)} <Prov kind="observed" /></>}</td>)}</tr>
              <tr><td>Depth L used</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{Number((i.output.hypothetical_state ?? i.output.state_at_as_of).l_eff).toLocaleString()}</td>)}</tr>
              <tr><td>Trade output</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.trades[0] ? <>{usdc(i.output.trades[0].out)} tokens <Prov kind="simulated" /></> : "—"}</td>)}</tr>
              <tr><td>Price after</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{i.output.trades[0] ? pct(i.output.trades[0].price_after) : "—"}</td>)}</tr>
              <tr><td>Grounded on</td>{cmp.items.map((i: any) => <td key={i.revision_id}>{groundedOnCell(i.grounding)}</td>)}</tr>
              <tr><td>Output hash</td>{cmp.items.map((i: any) => <td key={i.revision_id} className="mono">{i.output_hash.slice(0, 12)}…</td>)}</tr>
            </tbody></table>
          <ArrowPlot rows={cmp.items.map((i: any) => {
            const sc = s.scenarios.find((x: any) => x.revisions.some((r: any) => r.id === i.revision_id));
            return { id: i.revision_id, name: `${i.scenario_name} r${i.rev_no}`, who: sc ? short(sc.author_wallet) : "", start: Number((i.output.hypothetical_state ?? i.output.state_at_as_of).price), after: i.output.trades[0] ? Number(i.output.trades[0].price_after) : null, hypothetical: !!i.output.hypothetical_state, outTokens: i.output.trades[0] ? usdc(i.output.trades[0].out) : null };
          })} />
          <div className="muted small">{cmp.deltas[0].output_diff.length} output fields differ.</div>
        </motion.div>}
      </section>
    </>
  );
}

function ResultsPanel({ s, roomId, sc, compare, setCompare }: { s: any; roomId: string; sc: any; compare: string[]; setCompare: React.Dispatch<React.SetStateAction<string[]>> }) {
  const [rev, setRev] = useState<number | null>(null);
  useEffect(() => setRev(null), [sc?.id]);
  if (!sc) return <section className="panel results-panel"><PanelHead eyebrow="CALCULATED OUTPUT" title="Simulation results" right={<Tag>No scenario selected</Tag>} /><div className="empty-row">Run a scenario, or pick one in the forks list.</div></section>;
  const r = sc.revisions.find((x: any) => x.rev_no === rev) ?? sc.revisions[sc.revisions.length - 1];
  const o = r?.simulation?.output;
  const t = o?.trades?.[0];
  const impact = t ? (Number(t.price_after) - Number(t.price_before)) * 100 : null;
  return (
    <section className="panel results-panel">
      <PanelHead eyebrow="CALCULATED OUTPUT" title={<>Simulation results · {sc.name}</>} right={<Prov kind="simulated" />} />
      <div className="row-between small">
        <div className="chip-wrap">{sc.revisions.map((x: any) => <button key={x.id} className={`filter-chip ${x.id === r.id ? "active" : ""}`} onClick={() => setRev(x.rev_no)}>rev {x.rev_no}</button>)}</div>
        <label className="muted"><input type="checkbox" className="rev-pick" checked={compare.includes(r.id)} onChange={(e) => { const on = e.target.checked; setCompare((c) => on ? [...c.filter((x) => x !== r.id), r.id].slice(-3) : c.filter((x) => x !== r.id)); }} /> include in comparison</label>
      </div>
      {!o ? <div className="empty-row">No simulation stored for this revision.</div> : <>
        <AnimatePresence mode="wait">
          <motion.div key={r.id} className="results-grid" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <div className="result-tile"><span>Estimated output</span><strong>{t ? <CountUp value={Number(t.out) / 1e6} format={(v) => v.toLocaleString(undefined, { maximumFractionDigits: 4 })} /> : "—"} <small>tokens</small></strong><em>{t ? `min ${usdc(t.min_output)} at 1% slippage` : "no trade"}</em></div>
            <div className="result-tile"><span>Price impact</span><strong>{impact !== null ? <CountUp value={impact} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`} /> : "—"} <small>pts</small></strong><em>{t ? `${pct(t.price_before)} → ${pct(t.price_after)}` : ""}</em></div>
            <div className="result-tile"><span>Average price</span><strong>{t ? Number(t.avg_price).toFixed(4) : "—"}</strong><em>mUSDC per token · fee {t ? usdc(t.fee) : "—"}</em></div>
            <div className="result-tile"><span>Starting price used</span><strong>{pct((o.hypothetical_state ?? o.state_at_as_of).price)}</strong><em>{o.hypothetical_state ? "HYPOTHETICAL" : "OBSERVED at as-of"}</em></div>
          </motion.div>
        </AnimatePresence>
        <div className="state-lines small">
          <div>Observed at as-of: P(YES) {pct(o.state_at_as_of.price)} · L {Number(o.state_at_as_of.l_eff).toLocaleString()} <Prov kind="observed" /></div>
          {o.hypothetical_state && <div>Hypothetical: P(YES) {pct(o.hypothetical_state.price)} · L {Number(o.hypothetical_state.l_eff).toLocaleString()} <Prov kind="hypothetical" /> <span className="muted">({o.hypothetical_state.derived_from.join(", ")})</span></div>}
          {t && <div>{dirLabel[t.direction]} {usdc(t.amount_in_raw)} → {usdc(t.out)} out <Prov kind="simulated" /> <span className="muted">post-state {t.post_state_status}</span></div>}
        </div>
        <div className="hash-result">
          <div><span>INPUT HASH</span><code>{r.input_hash.slice(0, 16)}…</code></div>
          <div><span>OUTPUT HASH</span><code>{r.simulation.output_hash.slice(0, 16)}…</code></div>
          <div><span>ENGINE</span><code>{r.simulation.engine_version ?? r.engine_version}</code></div>
          <button className="button button-secondary button-small" onClick={() => copy(JSON.stringify({ scenario: sc.id, revision: r.id, input_hash: r.input_hash, output_hash: r.simulation.output_hash, engine: r.simulation.engine_version ?? r.engine_version }), "Result metadata")}><Copy size={13} /> Copy</button>
        </div>
        <GroundingCard s={s} roomId={roomId} r={r} sc={sc} />
        <SensitivityPanel roomId={roomId} r={r} />
        <p className="footnote">Limits: {o.disclosures.join(", ").replace(/_/g, " ")}.</p>
      </>}
    </section>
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
  if (!snapId) return null;
  return (
    <section className="panel">
      <PanelHead eyebrow="LIVE PREVIEW · NOT SAVED" title={<><FlaskConical size={17} /> What the form would do</>} right={<Prov kind="simulated">SIMULATED PREVIEW</Prov>} />
      {err && <div className="error-box">Preview not available for these assumptions: {err}</div>}
      {data ? <div className="lab-charts">
        <ImpactCurve key={`ic-${data.key}`} observed={data.observed} hypothetical={data.hypothetical} unitLabel={dir === "usdcToNo" ? "mUSDC spent on NO" : "mUSDC spent on YES"} />
        <DepthDecay series={data.decay} asOf={data.as_of_unix} />
      </div> : <div className="empty-row">Simulating the curve…</div>}
      {direction !== dir && <div className="muted small">The preview curve covers buys only; your form's trade ({dirLabel[direction]}) is simulated when you run the scenario.</div>}
    </section>
  );
}
