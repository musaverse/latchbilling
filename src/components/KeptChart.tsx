import { useLayoutEffect, useRef, useState } from 'react';
import { inrShort } from './Charts';

export interface KeptPoint {
  key: string;
  label: string;
  in: number;
  out: number;
}

const full = (n: number) => `${n < 0 ? '−' : ''}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(n)))}`;

/**
 * One series, six columns: what was kept each month (in − out).
 * Deep columns, the chosen month in Mint, a value on its cap; hover for in and out.
 */
export function KeptChart({ data, active, onPick }: { data: KeptPoint[]; active: string; onPick: (key: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.max(260, el.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const kept = data.map((d) => d.in - d.out);
  const h = 210;
  const pad = { t: 28, b: 28 };
  const hi = Math.max(1, ...kept);
  const lo = Math.min(0, ...kept);
  const span = hi - lo || 1;
  const y = (v: number) => pad.t + ((hi - v) / span) * (h - pad.t - pad.b);
  const band = width / data.length;
  const bar = Math.min(40, band * 0.42);
  const ai = data.findIndex((d) => d.key === active);
  const tip = hover !== null ? data[hover] : null;

  return (
    <div className="kc" ref={ref}>
      <svg width={width} height={h} role="img" aria-label={data.map((d, i) => `${d.label}: kept ${full(kept[i])}`).join('; ')} onMouseLeave={() => setHover(null)}>
        <line x1={0} x2={width} y1={y(0)} y2={y(0)} className="kc-base" />
        {data.map((d, i) => {
          const v = kept[i];
          const cx = band * i + band / 2;
          const top = Math.min(y(v), y(0));
          const hgt = Math.max(2, Math.abs(y(v) - y(0)));
          const r = Math.min(4, hgt / 2);
          const up = v >= 0;
          // Rounded on the data end, square on the baseline.
          const x0 = cx - bar / 2;
          const path = up
            ? `M${x0},${top + hgt} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bar - r} Q${x0 + bar},${top} ${x0 + bar},${top + r} V${top + hgt} Z`
            : `M${x0},${top} V${top + hgt - r} Q${x0},${top + hgt} ${x0 + r},${top + hgt} H${x0 + bar - r} Q${x0 + bar},${top + hgt} ${x0 + bar},${top + hgt - r} V${top} Z`;
          const on = i === ai;
          return (
            <g key={d.key} className={`kc-col${on ? ' on' : ''}${hover === i ? ' hover' : ''}`}>
              <path d={path} className="kc-bar" />
              {on && (
                <text x={cx} y={up ? top - 8 : top + hgt + 16} textAnchor="middle" className="kc-val">
                  {inrShort(v)}
                </text>
              )}
              <text x={cx} y={h - 6} textAnchor="middle" className="kc-label">
                {d.label}
              </text>
              <rect x={band * i} y={0} width={band} height={h} fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setHover(i)} onClick={() => onPick(d.key)} />
            </g>
          );
        })}
      </svg>
      {tip && hover !== null && (
        <div className="kc-tip" style={{ left: Math.min(width - 180, Math.max(0, band * hover + band / 2 - 90)) }}>
          <strong>{tip.label}</strong>
          <span>
            In <b>{full(tip.in)}</b>
          </span>
          <span>
            Out <b>{full(tip.out)}</b>
          </span>
          <span className="kc-tip-kept">
            Kept <b>{full(tip.in - tip.out)}</b>
          </span>
        </div>
      )}
    </div>
  );
}
