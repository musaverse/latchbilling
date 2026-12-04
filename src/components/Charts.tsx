import type { CSSProperties } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';

/** Money in and money out: validated pair (blue / amber), readable with colour blindness. */
export const IN_COLOR = '#2e7db3';
export const OUT_COLOR = '#d97a3a';

/** ₹12.4L, ₹85K, ₹900 — for axes and tight labels. */
export function inrShort(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)}K`;
  return `${sign}₹${Math.round(a)}`;
}
const trim = (v: number) => (v >= 100 ? Math.round(v).toString() : v.toFixed(v >= 10 ? 1 : 2).replace(/\.?0+$/, ''));
const inrFull = (n: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n))}`;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export interface InOutPoint {
  key: string;
  label: string;
  in: number;
  out: number;
}

/**
 * Grouped columns: money in vs money out per month, one shared axis.
 * Hover (or tap) a month for the exact figures and the net.
 */
export function InOutChart({ data, active, onPick }: { data: InOutPoint[]; active?: string; onPick?: (key: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 230;
  const pad = { l: 46, r: 8, t: 16, b: 28 };
  const max = niceMax(Math.max(1, ...data.map((d) => Math.max(d.in, d.out))));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const plotW = width - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  const band = plotW / Math.max(1, data.length);
  const bar = Math.min(24, (band - 18) / 2);
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  const activeIdx = data.findIndex((d) => d.key === active);
  const shown = hover ?? activeIdx;
  const tip = hover !== null ? data[hover] : null;

  const col = (x: number, v: number, color: string) => {
    const top = y(v);
    const hgt = pad.t + plotH - top;
    if (hgt <= 0.5) return null;
    const r = Math.min(4, hgt, bar / 2);
    // 4px rounded data-end, square at the baseline
    return (
      <path
        d={`M${x},${pad.t + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bar - r} Q${x + bar},${top} ${x + bar},${top + r} V${pad.t + plotH} Z`}
        fill={color}
      />
    );
  };

  return (
    <div className="chart" ref={ref}>
      <div className="chart-legend">
        <span>
          <i style={{ background: IN_COLOR }} /> Money in
        </span>
        <span>
          <i style={{ background: OUT_COLOR }} /> Money out
        </span>
      </div>
      <svg width={width} height={h} role="img" aria-label={`Money in and out for ${data.map((d) => `${d.label}: in ${inrFull(d.in)}, out ${inrFull(d.out)}`).join('; ')}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="chart-grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="chart-axis" textAnchor="end">
              {inrShort(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = pad.l + band * i + (band - bar * 2 - 2) / 2;
          const on = i === shown;
          return (
            <g key={d.key} className={`chart-band${on ? ' on' : ''}`}>
              <rect
                x={pad.l + band * i}
                y={pad.t}
                width={band}
                height={plotH + pad.b}
                className="chart-hit"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onPick?.(d.key)}
              />
              {col(x0, d.in, IN_COLOR)}
              {col(x0 + bar + 2, d.out, OUT_COLOR)}
              <text x={pad.l + band * i + band / 2} y={h - 8} textAnchor="middle" className={`chart-axis${on ? ' strong' : ''}`}>
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className="chart-tip" style={{ left: Math.min(width - 190, Math.max(0, pad.l + band * hover! + band / 2 - 95)) }}>
          <strong>{tip.label}</strong>
          <span>
            <i style={{ background: IN_COLOR }} /> In <b>{inrFull(tip.in)}</b>
          </span>
          <span>
            <i style={{ background: OUT_COLOR }} /> Out <b>{inrFull(tip.out)}</b>
          </span>
          <span className="chart-tip-net">
            Net <b>{inrFull(tip.in - tip.out)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars, one hue, value at the tip. For "where it went" and "who paid". */
export function HBars({ rows, empty = 'Nothing yet.' }: { rows: { label: string; value: number; hint?: string; color?: string }[]; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${inrFull(r.value)}${r.hint ? ` · ${r.hint}` : ''}`}>
          <div className="hbars-top">
            <span>{r.label}</span>
            <b>{inrFull(r.value)}</b>
          </div>
          <div className="hbars-track">
            <i style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, ...(r.color && { '--bar': r.color }) } as CSSProperties} />
          </div>
        </li>
      ))}
    </ul>
  );
}
