// Animated, annotated visual components for Rooms and the Scenario Lab.
// Rules (TERM 2, 7): every chart states its provenance class and source; nothing is invented; motion respects the
// user's reduced-motion setting (MotionConfig reducedMotion="user" at the root).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { animate, AnimatePresence, motion, useInView, useMotionValue, useTransform } from "motion/react";

export const C = {
  yes: "#43d7a0", no: "#f07882", accent: "#8b72ff", accent2: "#b5a5ff", hypo: "#e9b65e", blue: "#6b9dff",
  grid: "rgba(148,163,184,.14)", axis: "#65728a", text: "#eef2fb", muted: "#929db2", bg: "#111827",
};

const pctf = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

// ------------------------------------------------------------------ small primitives
export function CountUp({ value, format = (v) => v.toFixed(0), duration = 0.9 }: { value: number; format?: (v: number) => string; duration?: number }) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => { const c = animate(mv, value, { duration, ease: [0.22, 1, 0.36, 1] }); return () => c.stop(); }, [value]);
  return <motion.span>{text}</motion.span>;
}

export function Source({ children }: { children: ReactNode }) {
  return <div className="viz-source">{children}</div>;
}

/** Semi-circle gauge (Dribbble "72/100" pattern). p in [0,1]. */
export function Gauge({ p, size = 180, color = C.accent }: { p: number; size?: number; color?: string }) {
  const r = size / 2 - 12, cx = size / 2, cy = size / 2;
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const angle = Math.PI * (1 - p);
  const nx = cx + r * Math.cos(angle), ny = cy - r * Math.sin(angle);
  return (
    <svg width={size} height={size / 2 + 14} viewBox={`0 0 ${size} ${size / 2 + 14}`} role="img" aria-label={`YES probability ${pctf(p)}`}>
      <defs>
        <linearGradient id="gauge-grad" x1="0" x2="1"><stop offset="0" stopColor={C.no} /><stop offset="0.5" stopColor={C.accent} /><stop offset="1" stopColor={C.yes} /></linearGradient>
      </defs>
      <path d={arc} stroke={C.grid} strokeWidth={12} fill="none" strokeLinecap="round" />
      <motion.path d={arc} stroke="url(#gauge-grad)" strokeWidth={12} fill="none" strokeLinecap="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: Math.max(p, 0.001) }} transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }} />
      <motion.circle r={7} fill={C.bg} stroke={color} strokeWidth={3} initial={{ cx: cx - r, cy }} animate={{ cx: nx, cy: ny }} transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }} />
      <text x={cx - r} y={cy + 13} fill={C.muted} fontSize={10} textAnchor="middle">0</text>
      <text x={cx + r} y={cy + 13} fill={C.muted} fontSize={10} textAnchor="middle">100</text>
    </svg>
  );
}

/** Progress ring for the research checklist. */
export function Ring({ done, total, size = 64 }: { done: number; total: number; size?: number }) {
  const r = size / 2 - 6, c = 2 * Math.PI * r, frac = total ? done / total : 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${done} of ${total} research steps done`}>
      <circle cx={size / 2} cy={size / 2} r={r} stroke={C.grid} strokeWidth={6} fill="none" />
      <motion.circle cx={size / 2} cy={size / 2} r={r} stroke={frac === 1 ? C.yes : C.accent} strokeWidth={6} fill="none" strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeDasharray={c}
        initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - frac) }} transition={{ duration: 0.9, ease: "easeOut" }} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fill={C.text} fontSize={14} fontWeight={700}>{done}/{total}</text>
    </svg>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    // Content width (excluding padding) so an SVG of this width never pushes its container wider.
    // A transient 0 (element detached or mid-resize) keeps the last real width instead of unmounting the chart.
    const measure = () => { const cs = getComputedStyle(el); const next = Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); if (next > 0) setW(next); };
    const ro = new ResizeObserver(measure); ro.observe(el); measure();
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ------------------------------------------------------------------ Room: disagreement dot plot (Datawrapper dot plot)
export interface Stance { id: string; who: string; side: "YES" | "NO"; confidence: number; title: string; mine: boolean }

/** Each participant's stated confidence mapped onto one P(YES) axis, against the observed market price. */
export function DisagreementPlot({ stances, market, marketLabel }: { stances: Stance[]; market: number | null; marketLabel: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const H = 150, padL = 16, padR = 16, axisY = 96;
  const x = (p: number) => padL + p * Math.max(w - padL - padR, 10);
  // Implied P(YES): a YES thesis at confidence c says P(YES)=c; a NO thesis at confidence c says P(YES)=1-c.
  const dots = stances.map((s) => ({ ...s, implied: s.side === "YES" ? s.confidence : 1 - s.confidence }));
  // Stack dots that land close together.
  const lanes: number[] = [];
  const placed = dots.sort((a, b) => a.implied - b.implied).map((d) => {
    let lane = 0;
    while (lanes[lane] !== undefined && Math.abs(lanes[lane]! - d.implied) < 0.05) lane++;
    lanes[lane] = d.implied;
    return { ...d, lane };
  });
  const yes = dots.filter((d) => d.side === "YES"), no = dots.filter((d) => d.side === "NO");
  const spread = yes.length && no.length ? Math.max(...yes.map((d) => d.implied)) - Math.min(...no.map((d) => d.implied)) : null;
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head">
        <div><b>Where the room disagrees</b><div className="muted small">Each dot is one thesis: the author's stated confidence, placed on the YES-probability scale.</div></div>
        {spread !== null && <div className="viz-kpi"><span className="muted small">YES–NO gap</span><b><CountUp value={Math.abs(spread) * 100} format={(v) => `${v.toFixed(0)} pts`} /></b></div>}
      </div>
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Disagreement dot plot">
          <defs><linearGradient id="axis-grad" x1="0" x2="1"><stop offset="0" stopColor={C.no} stopOpacity="0.5" /><stop offset="1" stopColor={C.yes} stopOpacity="0.5" /></linearGradient></defs>
          <rect x={padL} y={axisY - 2} width={w - padL - padR} height={4} rx={2} fill="url(#axis-grad)" />
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <g key={t}><line x1={x(t)} x2={x(t)} y1={axisY + 6} y2={axisY + 10} stroke={C.axis} /><text x={x(t)} y={axisY + 24} fill={C.muted} fontSize={10} textAnchor="middle">{t * 100}%</text></g>
          ))}
          <text x={padL} y={H - 6} fill={C.no} fontSize={10}>← more likely NO</text>
          <text x={w - padR} y={H - 6} fill={C.yes} fontSize={10} textAnchor="end">more likely YES →</text>
          {market !== null && (
            <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
              <motion.line y1={8} y2={axisY + 6} stroke={C.text} strokeDasharray="3 3" initial={{ x1: x(0.5), x2: x(0.5) }} animate={{ x1: x(market), x2: x(market) }} transition={{ type: "spring", stiffness: 80, damping: 16 }} />
              <motion.text y={10} fill={C.text} fontSize={10} textAnchor={market > 0.8 ? "end" : "start"} initial={{ x: x(0.5) }} animate={{ x: x(market) + (market > 0.8 ? -6 : 6) }}>
                market {pctf(market)} · {marketLabel}
              </motion.text>
            </motion.g>
          )}
          <AnimatePresence>
            {placed.map((d, i) => (
              <motion.g key={d.id} initial={{ opacity: 0, x: x(0.5), y: -10 }} animate={{ opacity: 1, x: x(d.implied), y: axisY - 16 - d.lane * 22 }} exit={{ opacity: 0, scale: 0.4 }}
                transition={{ type: "spring", stiffness: 90, damping: 14, delay: 0.08 * i }}>
                <circle r={d.mine ? 9 : 8} fill={d.side === "YES" ? C.yes : C.no} fillOpacity={0.9} stroke={d.mine ? C.text : C.bg} strokeWidth={2} />
                <title>{`${d.who} · ${d.side} at ${pctf(d.confidence, 0)} confidence → P(YES) ${pctf(d.implied, 0)} · "${d.title}"`}</title>
                <text y={-13} fill={C.text} fontSize={10} textAnchor="middle">{d.who.length > 16 ? `${d.who.slice(0, 15)}…` : d.who}</text>
              </motion.g>
            ))}
          </AnimatePresence>
          {placed.length === 0 && <text x={w / 2} y={axisY - 24} fill={C.muted} fontSize={12} textAnchor="middle">No theses yet. Post a YES or NO thesis to place a dot.</text>}
        </svg>
      )}
      <Source>Dots: <b>CLAIM</b> (participants' stated confidence). Dashed line: <b>OBSERVED</b> market price ({marketLabel}).</Source>
    </div>
  );
}

// ------------------------------------------------------------------ Room: snapshot strip (Datawrapper annotated line)
export interface SnapPoint { id: string; t: number; p: number; slot: string; label: string | null; corroboration: string }

export function SnapshotStrip({ points }: { points: SnapPoint[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const H = 140, pad = { l: 34, r: 16, t: 14, b: 26 };
  const pts = [...points].sort((a, b) => a.t - b.t);
  const t0 = pts[0]?.t ?? 0, t1 = pts[pts.length - 1]?.t ?? 1;
  const ps = pts.map((p) => p.p);
  const lo = Math.max(0, Math.min(...ps, 1) - 0.1), hi = Math.min(1, Math.max(...ps, 0) + 0.1);
  const x = (t: number) => pad.l + (t1 === t0 ? (w - pad.l - pad.r) / 2 : ((t - t0) / (t1 - t0)) * (w - pad.l - pad.r));
  const y = (p: number) => pad.t + (1 - (p - lo) / Math.max(hi - lo, 0.01)) * (H - pad.t - pad.b);
  const d = pts.map((p, i) => `${i ? "L" : "M"} ${x(p.t)} ${y(p.p)}`).join(" ");
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head"><div><b>Observed price at each snapshot</b><div className="muted small">Only snapshots this room captured. Conviction does not draw price history it did not record.</div></div></div>
      {w > 0 && pts.length > 0 && (
        <svg width={w} height={H} role="img" aria-label="Snapshot price strip">
          {[lo, (lo + hi) / 2, hi].map((g) => <g key={g}><line x1={pad.l} x2={w - pad.r} y1={y(g)} y2={y(g)} stroke={C.grid} /><text x={pad.l - 6} y={y(g)} dy="0.32em" fill={C.muted} fontSize={10} textAnchor="end">{pctf(g, 0)}</text></g>)}
          {pts.length > 1 && <motion.path d={d} fill="none" stroke={C.accent} strokeWidth={2} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9 }} />}
          <AnimatePresence>
            {pts.map((p, i) => (
              <motion.g key={p.id} initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 15, delay: 0.1 * i }} style={{ originX: `${x(p.t)}px`, originY: `${y(p.p)}px` }}>
                <circle cx={x(p.t)} cy={y(p.p)} r={6} fill={C.bg} stroke={p.corroboration === "two_provider" ? C.yes : C.hypo} strokeWidth={2.5} />
                <text x={x(p.t)} y={y(p.p) - 11} fill={C.text} fontSize={10} textAnchor="middle">{pctf(p.p)}</text>
                <text x={x(p.t)} y={H - 8} fill={C.muted} fontSize={9} textAnchor="middle">{p.label ?? "snapshot"} @{p.slot}</text>
                <title>{`${p.label ?? "snapshot"} · slot ${p.slot} · ${p.corroboration === "two_provider" ? "identity checked on 2 providers" : "1 provider"}`}</title>
              </motion.g>
            ))}
          </AnimatePresence>
        </svg>
      )}
      {pts.length === 0 && <div className="viz-empty">No snapshot yet. Capture one so both sides argue from the same observed state.</div>}
      <Source><b>OBSERVED</b> at capture, computed by Conviction's pinned pm-AMM engine from the raw account. Green ring: identity fields matched on 2 configured RPC providers; amber: 1 provider.</Source>
    </div>
  );
}

// ------------------------------------------------------------------ Scenario Lab: price-impact curve (Datawrapper line + band)
export interface CurvePoint { amount_in_raw: string; out: string; min_output: string; price_before: string; price_after: string; avg_price: string }

export function ImpactCurve({ observed, hypothetical, unitLabel = "mUSDC spent" }: { observed: CurvePoint[]; hypothetical: CurvePoint[] | null; unitLabel?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 260, pad = { l: 44, r: 20, t: 18, b: 34 };
  const all = [...observed, ...(hypothetical ?? [])];
  const maxX = Math.max(...all.map((p) => Number(p.amount_in_raw) / 1e6), 1e-6);
  const ys = all.flatMap((p) => [Number(p.price_before), Number(p.price_after)]);
  const lo = Math.max(0, Math.min(...ys) - 0.05), hi = Math.min(1, Math.max(...ys) + 0.05);
  const x = (v: number) => pad.l + (v / maxX) * (w - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - (p - lo) / Math.max(hi - lo, 0.01)) * (H - pad.t - pad.b);
  const line = (s: CurvePoint[]) => [`M ${x(0)} ${y(Number(s[0]!.price_before))}`, ...s.map((p) => `L ${x(Number(p.amount_in_raw) / 1e6)} ${y(Number(p.price_after))}`)].join(" ");
  const band = (s: CurvePoint[]) => `${line(s)} L ${x(Number(s[s.length - 1]!.amount_in_raw) / 1e6)} ${y(Number(s[0]!.price_before))} L ${x(0)} ${y(Number(s[0]!.price_before))} Z`;
  const ticksX = [0, 0.25, 0.5, 0.75, 1].map((f) => f * maxX);
  const inView = useInView(ref, { once: true });
  const hp = hover !== null ? observed[hover] : null, hh = hover !== null && hypothetical ? hypothetical[hover] : null;
  const last = observed[observed.length - 1], lastH = hypothetical?.[hypothetical.length - 1];
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head">
        <div><b>How far one trade moves the price</b><div className="muted small">YES price after one trade, for every size from 0 to the {maxX.toLocaleString()} {unitLabel} in the form. The shaded area is the price impact.</div></div>
        {last && <div className="viz-kpi"><span className="muted small">impact at max size</span><b><CountUp value={(Number(last.price_after) - Number(last.price_before)) * 100} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pts`} /></b></div>}
      </div>
      {w > 0 && observed.length > 0 && (
        <svg width={w} height={H} role="img" aria-label="Price impact curve"
          onMouseMove={(e) => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const v = ((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * maxX; let best = 0; observed.forEach((p, i) => { if (Math.abs(Number(p.amount_in_raw) / 1e6 - v) < Math.abs(Number(observed[best]!.amount_in_raw) / 1e6 - v)) best = i; }); setHover(best); }}
          onMouseLeave={() => setHover(null)}>
          {[lo, (lo + hi) / 2, hi].map((g) => <g key={g}><line x1={pad.l} x2={w - pad.r} y1={y(g)} y2={y(g)} stroke={C.grid} /><text x={pad.l - 6} y={y(g)} dy="0.32em" fill={C.muted} fontSize={10} textAnchor="end">{pctf(g, 0)}</text></g>)}
          {ticksX.map((t) => <text key={t} x={x(t)} y={H - 14} fill={C.muted} fontSize={10} textAnchor="middle">{t.toLocaleString(undefined, { maximumFractionDigits: 2 })}</text>)}
          <text x={w - pad.r} y={H - 2} fill={C.muted} fontSize={10} textAnchor="end">{unitLabel} →</text>
          {inView && <>
            <motion.path d={band(observed)} fill={C.accent} fillOpacity={0.12} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6, duration: 0.6 }} />
            <motion.path d={line(observed)} fill="none" stroke={C.accent} strokeWidth={2.5} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, ease: "easeInOut" }} />
            {hypothetical && hypothetical.length > 0 && <>
              <motion.path d={band(hypothetical)} fill={C.hypo} fillOpacity={0.08} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.9, duration: 0.6 }} />
              <motion.path d={line(hypothetical)} fill="none" stroke={C.hypo} strokeWidth={2.5} strokeDasharray="6 4" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.5, ease: "easeOut" }} />
            </>}
            {last && <motion.text x={x(Number(last.amount_in_raw) / 1e6) - 4} y={y(Number(last.price_after)) - 8} fill={C.accent} fontSize={11} textAnchor="end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2 }}>observed {pctf(Number(last.price_before))} → {pctf(Number(last.price_after))}</motion.text>}
            {lastH && <motion.text x={x(Number(lastH.amount_in_raw) / 1e6) - 4} y={y(Number(lastH.price_after)) + 16} fill={C.hypo} fontSize={11} textAnchor="end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4 }}>hypothetical {pctf(Number(lastH.price_before))} → {pctf(Number(lastH.price_after))}</motion.text>}
          </>}
          {hp && <g pointerEvents="none">
            <line x1={x(Number(hp.amount_in_raw) / 1e6)} x2={x(Number(hp.amount_in_raw) / 1e6)} y1={pad.t} y2={H - pad.b} stroke={C.axis} strokeDasharray="2 3" />
            <circle cx={x(Number(hp.amount_in_raw) / 1e6)} cy={y(Number(hp.price_after))} r={4} fill={C.accent} />
            {hh && <circle cx={x(Number(hh.amount_in_raw) / 1e6)} cy={y(Number(hh.price_after))} r={4} fill={C.hypo} />}
          </g>}
        </svg>
      )}
      <div className="viz-readout">{hp ? <>
        Spend <b>{(Number(hp.amount_in_raw) / 1e6).toLocaleString()} mUSDC</b> → about <b>{(Number(hp.out) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 4 })}</b> YES tokens (at least {(Number(hp.min_output) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 4 })} with 1% slippage); price {pctf(Number(hp.price_before))} → {pctf(Number(hp.price_after))}
        {hh && <> · hypothetical: {pctf(Number(hh.price_before))} → {pctf(Number(hh.price_after))}</>}</> : <span className="muted">Hover the chart to read any trade size.</span>}</div>
      <Source><b>SIMULATED PREVIEW</b> with the pinned pm-AMM engine from the selected snapshot (2% fee, time-decaying liquidity). Solid: observed state. Dashed: <b>HYPOTHETICAL</b> state. Estimates, not market prices.</Source>
    </div>
  );
}

// ------------------------------------------------------------------ Scenario Lab: depth decay (pm-AMM's L_eff = L0 * sqrt(T - t))
export function DepthDecay({ series, asOf }: { series: { t: number; l_eff: string }[]; asOf: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const H = 170, pad = { l: 56, r: 16, t: 14, b: 28 };
  const t0 = series[0]?.t ?? 0, t1 = series[series.length - 1]?.t ?? 1, maxL = Math.max(...series.map((s) => Number(s.l_eff)), 1);
  const x = (t: number) => pad.l + ((t - t0) / Math.max(t1 - t0, 1)) * (w - pad.l - pad.r);
  const y = (l: number) => pad.t + (1 - l / maxL) * (H - pad.t - pad.b);
  const d = series.map((s, i) => `${i ? "L" : "M"} ${x(s.t)} ${y(Number(s.l_eff))}`).join(" ");
  const area = `${d} L ${x(t1)} ${y(0)} L ${x(t0)} ${y(0)} Z`;
  const fmt = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { month: "short", year: "numeric" });
  const inView = useInView(ref, { once: true });
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head"><div><b>Liquidity drains toward expiry</b><div className="muted small">pm-AMM pools shrink as L_eff = L₀·√(T − t). The same trade moves the price more as the market nears its end.</div></div></div>
      {w > 0 && series.length > 1 && (
        <svg width={w} height={H} role="img" aria-label="Liquidity depth over time">
          {[0, maxL / 2, maxL].map((g) => <g key={g}><line x1={pad.l} x2={w - pad.r} y1={y(g)} y2={y(g)} stroke={C.grid} /><text x={pad.l - 6} y={y(g)} dy="0.32em" fill={C.muted} fontSize={10} textAnchor="end">{Math.round(g).toLocaleString()}</text></g>)}
          {inView && <>
            <motion.path d={area} fill={C.accent2} fillOpacity={0.12} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} />
            <motion.path d={d} fill="none" stroke={C.accent2} strokeWidth={2} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.4, ease: "easeOut" }} />
          </>}
          <line x1={x(asOf)} x2={x(asOf)} y1={pad.t} y2={H - pad.b} stroke={C.text} strokeDasharray="3 3" />
          <text x={x(asOf) + 5} y={H - pad.b - 6} fill={C.text} fontSize={10}>scenario as-of</text>
          <text x={pad.l} y={H - 8} fill={C.muted} fontSize={10}>{fmt(t0)}</text>
          <text x={w - pad.r} y={H - 8} fill={C.muted} fontSize={10} textAnchor="end">market end {fmt(t1)}</text>
        </svg>
      )}
      <Source><b>SIMULATED</b> from the snapshot's L₀ and end time. Units are the pool's internal depth.</Source>
    </div>
  );
}

// ------------------------------------------------------------------ Scenario Lab: arrow plot comparison (Datawrapper arrow plot)
export interface ArrowRow { id: string; name: string; who: string; start: number; after: number | null; hypothetical: boolean; outTokens: string | null }

export function ArrowPlot({ rows }: { rows: ArrowRow[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const rowH = 46, padL = 180, padR = 30, H = rows.length * rowH + 40;
  const x = (p: number) => padL + p * Math.max(w - padL - padR, 10);
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head"><div><b>From starting price to price after the trade</b><div className="muted small">One arrow per selected scenario, all from the same snapshot.</div></div></div>
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Scenario comparison arrows">
          <defs><marker id="arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill={C.accent2} /></marker></defs>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={10} y2={H - 24} stroke={C.grid} /><text x={x(t)} y={H - 8} fill={C.muted} fontSize={10} textAnchor="middle">{t * 100}%</text></g>)}
          <AnimatePresence>
            {rows.map((r, i) => {
              const cy = 26 + i * rowH;
              return (
                <motion.g key={r.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: 0.08 * i }}>
                  <text x={8} y={cy - 4} fill={C.text} fontSize={12} fontWeight={600}>{r.name.length > 24 ? `${r.name.slice(0, 23)}…` : r.name}</text>
                  <text x={8} y={cy + 11} fill={C.muted} fontSize={10}>{r.who}{r.outTokens ? ` · ${r.outTokens} tokens` : ""}</text>
                  <motion.g initial={{ x: x(0.5) - x(r.start) }} animate={{ x: 0 }} transition={{ type: "spring", stiffness: 70, damping: 15 }}>
                    <circle r={6} cx={x(r.start)} cy={cy} fill={r.hypothetical ? C.hypo : C.accent} />
                    <text x={x(r.start)} y={cy + 20} fill={r.hypothetical ? C.hypo : C.accent} fontSize={10} textAnchor="middle">{pctf(r.start)}{r.hypothetical ? " hyp." : " obs."}</text>
                  </motion.g>
                  {r.after !== null && <>
                    <motion.path d={`M ${x(r.start)} ${cy} L ${x(r.after) + (r.after >= r.start ? -2 : 2)} ${cy}`} stroke={C.accent2} strokeWidth={2.5} fill="none" markerEnd="url(#arrowhead)"
                      initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, delay: 0.3 + 0.08 * i, ease: [0.22, 1, 0.36, 1] }} />
                    <motion.text x={x(r.after)} y={cy - 10} fill={C.accent2} fontSize={11} textAnchor="middle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.9 + 0.08 * i }}>{pctf(r.after)}</motion.text>
                  </>}
                </motion.g>
              );
            })}
          </AnimatePresence>
        </svg>
      )}
      <Source>Dots: starting price, <b>OBSERVED</b> (indigo) or <b>HYPOTHETICAL</b> (amber). Arrows: <b>SIMULATED</b> price after one trade. Estimates, not forecasts.</Source>
    </div>
  );
}

// ------------------------------------------------------------------ Scenario Lab: lineage tree (Flourish org chart)
export interface TreeNode { id: string; parent: string | null; kind: "snapshot" | "scenario"; label: string; sub: string; selected?: boolean }

export function LineageTree({ nodes, onPick }: { nodes: TreeNode[]; onPick?: (id: string) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const layout = useMemo(() => {
    const kids = new Map<string | null, TreeNode[]>();
    nodes.forEach((n) => kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]));
    const pos = new Map<string, { col: number; row: number }>();
    let row = 0;
    const walk = (n: TreeNode, col: number) => {
      const ch = kids.get(n.id) ?? [];
      if (!ch.length) { pos.set(n.id, { col, row: row++ }); return; }
      const start = row;
      ch.forEach((c) => walk(c, col + 1));
      pos.set(n.id, { col, row: (start + row - 1) / 2 });
    };
    (kids.get(null) ?? []).forEach((r) => walk(r, 0));
    const cols = Math.max(...[...pos.values()].map((p) => p.col), 0) + 1;
    return { pos, rows: Math.max(row, 1), cols };
  }, [nodes]);
  const colW = Math.max(Math.min((w - 20) / Math.max(layout.cols, 1), 260), 150), rowH = 58, H = layout.rows * rowH + 10;
  const px = (c: number) => 10 + c * colW, py = (r: number) => 10 + r * rowH;
  return (
    <div className="viz" ref={ref}>
      <div className="viz-head"><div><b>Scenario family tree</b><div className="muted small">Every scenario descends from an immutable snapshot. Forks never change their parent.</div></div></div>
      {w > 0 && nodes.length > 0 && (
        <svg width={w} height={H} role="img" aria-label="Scenario lineage tree">
          {nodes.filter((n) => n.parent).map((n, i) => {
            const a = layout.pos.get(n.parent!), b = layout.pos.get(n.id);
            if (!a || !b) return null;
            const x1 = px(a.col) + colW - 24, y1 = py(a.row) + 20, x2 = px(b.col), y2 = py(b.row) + 20, mx = (x1 + x2) / 2;
            return <motion.path key={`e-${n.id}`} d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`} fill="none" stroke={C.axis} strokeWidth={1.5} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, delay: 0.1 * i }} />;
          })}
          <AnimatePresence>
            {nodes.map((n, i) => {
              const p = layout.pos.get(n.id); if (!p) return null;
              return (
                <motion.g key={n.id} initial={{ opacity: 0, x: px(p.col) - 12 }} animate={{ opacity: 1, x: px(p.col) }} transition={{ delay: 0.06 * i, type: "spring", stiffness: 120, damping: 16 }} style={{ cursor: onPick ? "pointer" : undefined }} onClick={() => onPick?.(n.id)}>
                  <rect y={py(p.row)} width={colW - 24} height={40} rx={10} fill={n.kind === "snapshot" ? "rgba(67,215,160,.08)" : n.selected ? "rgba(139,114,255,.18)" : "#151d2d"} stroke={n.kind === "snapshot" ? "rgba(67,215,160,.35)" : n.selected ? C.accent : "rgba(148,163,184,.24)"} />
                  <text x={10} y={py(p.row) + 17} fill={C.text} fontSize={11.5} fontWeight={600}>{n.label.slice(0, Math.floor((colW - 40) / 6.5))}</text>
                  <text x={10} y={py(p.row) + 31} fill={C.muted} fontSize={10}>{n.sub.slice(0, Math.floor((colW - 40) / 5.6))}</text>
                </motion.g>
              );
            })}
          </AnimatePresence>
        </svg>
      )}
      {nodes.length === 0 && <div className="viz-empty">Capture a snapshot, then run a scenario from it.</div>}
      <Source><b>RECORDED</b> lineage. Each link is a stored parent reference; the Verification tab recomputes the hashes along it.</Source>
    </div>
  );
}
