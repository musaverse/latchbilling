import { useLayoutEffect, useRef, useState } from 'react';
import { inrShort } from './Charts';

/**
 * Brand charts for the Overview, drawn on the Deep surface.
 * Money in = Mint, money out = Lilac (validated pair: CVD ΔE 16, normal ΔE 23).
 * Identity never rests on colour alone: in is an area, out is a line; flows carry labels.
 */
export const MINT = '#b1f7bb';
export const LILAC = '#c4b2ff';

const full = (n: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n))}`;

function useWidth<T extends HTMLElement>(min = 280) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(900);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.max(min, el.clientWidth));
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, w] as const;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface FlowNode {
  label: string;
  value: number;
}

/**
 * Where the month's money came from and where it went: clients → Latch → categories.
 * What was not spent shows as "Kept"; if more went out than came in, "From reserves" fills the gap.
 */
export function MoneyFlow({ sources, uses, center = 'Latch Infinity' }: { sources: FlowNode[]; uses: FlowNode[]; center?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const inTotal = sources.reduce((s, x) => s + x.value, 0);
  const outTotal = uses.reduce((s, x) => s + x.value, 0);
  const left = [...sources];
  const right = [...uses];
  if (inTotal > outTotal) right.push({ label: 'Kept', value: inTotal - outTotal });
  if (outTotal > inTotal) left.push({ label: 'From reserves', value: outTotal - inTotal });
  const total = Math.max(inTotal, outTotal);

  const narrow = width < 640;
  const h = narrow ? 300 : 360;
  const padL = narrow ? 92 : 170;
  const padR = narrow ? 92 : 170;
  const nodeW = 8;
  const gap = narrow ? 6 : 9;
  const top = 10;
  const avail = (n: number) => h - top * 2 - gap * Math.max(0, n - 1);
  const k = total > 0 ? Math.min(avail(left.length), avail(right.length)) / total : 0;
  const centerX = width / 2 - 7;
  const centerH = total * k;
  const centerY = (h - centerH) / 2;

  const place = (list: FlowNode[]) => {
    const used = list.reduce((s, x) => s + Math.max(1.5, x.value * k), 0) + gap * (list.length - 1);
    let y = (h - used) / 2;
    return list.map((n) => {
      const t = Math.max(1.5, n.value * k);
      const out = { ...n, y, t };
      y += t + gap;
      return out;
    });
  };
  const L = place(left);
  const R = place(right);

  // Labels: centred on their node, then pushed apart so none overlap; a guide line joins a moved label to its node.
  const minGap = narrow ? 15 : 30;
  const spread = (nodes: { y: number; t: number }[]) => {
    const ys = nodes.map((n) => n.y + n.t / 2);
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + minGap);
    const over = ys.length ? ys[ys.length - 1] - (h - (narrow ? 6 : 14)) : 0;
    if (over > 0) {
      ys[ys.length - 1] -= over;
      for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - minGap);
    }
    return ys.map((y) => Math.max(narrow ? 8 : 12, y));
  };
  const LY = spread(L);
  const RY = spread(R);

  const band = (x1: number, y1: number, x2: number, y2: number, t: number) => {
    const mx = (x1 + x2) / 2;
    return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2} L${x2},${y2 + t} C${mx},${y2 + t} ${mx},${y1 + t} ${x1},${y1 + t} Z`;
  };

  let cy = centerY;
  const inBands = L.map((n) => {
    const t = n.value * k;
    const d = band(padL + nodeW, n.y, centerX, cy, t);
    cy += t;
    return { ...n, d };
  });
  cy = centerY;
  const outBands = R.map((n) => {
    const t = n.value * k;
    const d = band(centerX + 14, cy, width - padR - nodeW, n.y, t);
    cy += t;
    return { ...n, d };
  });

  const labelN = narrow ? 12 : 22;
  const tip = [...inBands.map((b) => ({ ...b, side: 'in' as const })), ...outBands.map((b) => ({ ...b, side: 'out' as const }))].find((b) => `${b.side}:${b.label}` === hover);
  const fillFor = (side: 'in' | 'out', label: string) => (label === 'Kept' ? MINT : label === 'From reserves' ? '#8f9a8c' : side === 'in' ? MINT : LILAC);

  if (total <= 0) {
    return (
      <div className="flow-empty" ref={ref}>
        Money will flow here once this month has invoices or payments.
      </div>
    );
  }

  return (
    <div className="mflow" ref={ref}>
      <svg width={width} height={h} role="img" aria-label={`In ${full(inTotal)} from ${sources.map((s) => `${s.label} ${full(s.value)}`).join(', ')}. Out ${full(outTotal)} to ${uses.map((u) => `${u.label} ${full(u.value)}`).join(', ')}.`}>
        <defs>
          <linearGradient id="mf-in" x1="0" x2="1">
            <stop offset="0" stopColor={MINT} stopOpacity="0.55" />
            <stop offset="1" stopColor={MINT} stopOpacity="0.22" />
          </linearGradient>
          <linearGradient id="mf-out" x1="0" x2="1">
            <stop offset="0" stopColor={LILAC} stopOpacity="0.22" />
            <stop offset="1" stopColor={LILAC} stopOpacity="0.55" />
          </linearGradient>
          <linearGradient id="mf-kept" x1="0" x2="1">
            <stop offset="0" stopColor={MINT} stopOpacity="0.3" />
            <stop offset="1" stopColor={MINT} stopOpacity="0.85" />
          </linearGradient>
        </defs>
        {inBands.map((b, i) => (
          <path
            key={`i${b.label}`}
            d={b.d}
            className={`mflow-band${hover && hover !== `in:${b.label}` ? ' dim' : ''}`}
            style={{ animationDelay: `${i * 60}ms` }}
            fill={b.label === 'From reserves' ? 'rgba(143,154,140,0.35)' : 'url(#mf-in)'}
            onMouseEnter={() => setHover(`in:${b.label}`)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
        {outBands.map((b, i) => (
          <path
            key={`o${b.label}`}
            d={b.d}
            className={`mflow-band${hover && hover !== `out:${b.label}` ? ' dim' : ''}`}
            style={{ animationDelay: `${200 + i * 60}ms` }}
            fill={b.label === 'Kept' ? 'url(#mf-kept)' : 'url(#mf-out)'}
            onMouseEnter={() => setHover(`out:${b.label}`)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
        {L.map((n, i) => (
          <g key={`ln${n.label}`}>
            <rect x={padL} y={n.y} width={nodeW} height={n.t} rx={2} fill={fillFor('in', n.label)} />
            {Math.abs(LY[i] - (n.y + n.t / 2)) > 2 && (
              <path d={`M${padL - 2},${n.y + n.t / 2} L${padL - 8},${LY[i]}`} className="mflow-guide" />
            )}
            <text x={padL - 10} y={LY[i] + (narrow ? 4 : -2)} textAnchor="end" className="mflow-label">
              {clip(n.label, labelN)}
            </text>
            {!narrow && (
              <text x={padL - 10} y={LY[i] + 12} textAnchor="end" className="mflow-value">
                {inrShort(n.value)}
              </text>
            )}
          </g>
        ))}
        <rect x={centerX} y={centerY} width={14} height={centerH} rx={3} fill="#e8f0e6" />
        <text x={centerX + 7} y={centerY - 10} textAnchor="middle" className="mflow-center">
          {narrow ? 'Latch' : center}
        </text>
        {R.map((n, i) => (
          <g key={`rn${n.label}`}>
            <rect x={width - padR - nodeW} y={n.y} width={nodeW} height={n.t} rx={2} fill={fillFor('out', n.label)} />
            {Math.abs(RY[i] - (n.y + n.t / 2)) > 2 && (
              <path d={`M${width - padR + 2},${n.y + n.t / 2} L${width - padR + 8},${RY[i]}`} className="mflow-guide" />
            )}
            <text x={width - padR + 10} y={RY[i] + (narrow ? 4 : -2)} className={`mflow-label${n.label === 'Kept' ? ' kept' : ''}`}>
              {clip(n.label, labelN)}
            </text>
            {!narrow && (
              <text x={width - padR + 10} y={RY[i] + 12} className="mflow-value">
                {inrShort(n.value)}
                {n.label !== 'Kept' && n.label !== 'From reserves' && inTotal > 0 ? ` · ${Math.round((n.value / inTotal) * 100)}%` : ''}
              </text>
            )}
          </g>
        ))}
      </svg>
      {tip && (
        <div className="mflow-tip">
          <span>{tip.side === 'in' ? (tip.label === 'From reserves' ? 'Covered from reserves' : `From ${tip.label}`) : tip.label === 'Kept' ? 'Kept this month' : `Paid for ${tip.label}`}</span>
          <b>{full(tip.value)}</b>
          {inTotal > 0 && <small>{Math.round((tip.value / inTotal) * 100)}% of money in</small>}
        </div>
      )}
    </div>
  );
}

export interface TrendPoint {
  key: string;
  label: string;
  in: number;
  out: number;
}

/** Six months on one axis: money in as a mint area, money out as a lilac line. Crosshair on hover. */
export function FlowTrend({ data, active, onPick }: { data: TrendPoint[]; active: string; onPick: (k: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 250;
  const pad = { l: 52, r: 18, t: 20, b: 30 };
  const raw = Math.max(1, ...data.map((d) => Math.max(d.in, d.out)));
  const p10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const max = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p10).find((v) => v >= raw)!;
  const x = (i: number) => pad.l + (data.length <= 1 ? 0 : (i * (width - pad.l - pad.r)) / (data.length - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const line = (k: 'in' | 'out') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[k])}`).join(' ');
  const area = `${line('in')} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ai = data.findIndex((d) => d.key === active);
  const show = hover ?? ai;
  const d = hover !== null ? data[hover] : null;
  const last = data.length - 1;

  return (
    <div className="ftrend" ref={ref}>
      <svg
        width={width}
        height={h}
        role="img"
        aria-label={data.map((p) => `${p.label}: in ${full(p.in)}, out ${full(p.out)}`).join('; ')}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="ft-in" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={MINT} stopOpacity="0.32" />
            <stop offset="1" stopColor={MINT} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={width - pad.r} y1={y(f * max)} y2={y(f * max)} className="ftrend-grid" />
            <text x={pad.l - 10} y={y(f * max) + 4} textAnchor="end" className="ftrend-axis">
              {inrShort(f * max)}
            </text>
          </g>
        ))}
        <path d={area} fill="url(#ft-in)" className="ftrend-area" />
        <path d={line('in')} fill="none" stroke={MINT} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="ftrend-line" />
        <path d={line('out')} fill="none" stroke={LILAC} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray="0" className="ftrend-line" />
        {show >= 0 && <line x1={x(show)} x2={x(show)} y1={pad.t - 6} y2={h - pad.b} className="ftrend-cross" />}
        {data.map((p, i) => (
          <g key={p.key}>
            {(i === show || i === last) && (
              <>
                <circle cx={x(i)} cy={y(p.in)} r={5} fill={MINT} stroke="#2a3029" strokeWidth={2} />
                <circle cx={x(i)} cy={y(p.out)} r={5} fill={LILAC} stroke="#2a3029" strokeWidth={2} />
              </>
            )}
            <text x={x(i)} y={h - 8} textAnchor="middle" className={`ftrend-axis${i === ai ? ' on' : ''}`}>
              {p.label}
            </text>
            <rect
              x={x(i) - (width - pad.l - pad.r) / Math.max(1, data.length - 1) / 2}
              y={0}
              width={(width - pad.l - pad.r) / Math.max(1, data.length - 1)}
              height={h}
              fill="transparent"
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHover(i)}
              onClick={() => onPick(p.key)}
            />
          </g>
        ))}
        {/* Direct labels at the latest point */}
        <text x={x(last) - 8} y={y(data[last].in) - 12} textAnchor="end" className="ftrend-end in">
          In
        </text>
        <text x={x(last) - 8} y={y(data[last].out) + 20} textAnchor="end" className="ftrend-end out">
          Out
        </text>
      </svg>
      {d && (
        <div className="ftrend-tip" style={{ left: Math.min(width - 200, Math.max(0, x(show) - 100)) }}>
          <strong>{d.label}</strong>
          <span>
            <i className="sw-in" /> In <b>{full(d.in)}</b>
          </span>
          <span>
            <i className="sw-out" /> Out <b>{full(d.out)}</b>
          </span>
          <span className="net">
            Net <b>{full(d.in - d.out)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

/** A 6-point sparkline for the KPI strip. */
export function Spark({ values, color }: { values: number[]; color: string }) {
  const w = 96;
  const h = 28;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i * w) / Math.max(1, values.length - 1)},${h - 3 - (v / max) * (h - 6)}`);
  const lastPt = pts[pts.length - 1]?.split(',').map(Number) ?? [0, 0];
  return (
    <svg width={w} height={h} className="spark" aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" opacity={0.9} />
      <circle cx={lastPt[0]} cy={lastPt[1]} r={3.5} fill={color} />
    </svg>
  );
}
