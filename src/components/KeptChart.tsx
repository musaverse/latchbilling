import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { inrShort } from './Charts';

export interface KeptPoint {
  key: string;
  label: string;
  in: number;
  out: number;
}

const full = (n: number) => `${n < 0 ? '−' : ''}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(n)))}`;

/**
 * What was kept each month (in − out), as capsules filling a light track.
 * The chosen month fills in Mint with its amount in a pill above; hover for in and out.
 * Earlier months walk the Green ramp, darker for older ones. A month that spent more than it earned shows a Lilac track and sliver and a minus amount.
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
  const h = 230;
  const top = 34;
  const base = h - 30;
  const max = Math.max(1, ...kept);
  const band = width / data.length;
  const bar = Math.max(18, Math.min(44, band * 0.36));
  const ai = data.findIndex((d) => d.key === active);
  const tip = hover !== null ? data[hover] : null;

  return (
    <div className="kc" ref={ref}>
      <svg width={width} height={h} role="img" aria-label={data.map((d, i) => `${d.label}: kept ${full(kept[i])}`).join('; ')} onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => {
          const v = kept[i];
          const cx = band * i + band / 2;
          const x0 = cx - bar / 2;
          const trackH = base - top;
          const fillH = v > 0 ? Math.max(bar, (v / max) * trackH) : bar * 0.5;
          const on = i === ai;
          const pillW = 64;
          return (
            <g key={d.key} className={`kc-col${on ? ' on' : ''}${hover === i ? ' hover' : ''}${v <= 0 ? ' neg' : ''}`} style={{ animationDelay: `${i * 50}ms` }}>
              <rect x={x0} y={top} width={bar} height={trackH} rx={bar / 2} className="kc-track" />
              <rect
                x={x0}
                y={base - fillH}
                width={bar}
                height={fillH}
                rx={bar / 2}
                className="kc-fill"
                // Older months walk down the Green ramp (steps 2 to 7); the chosen month is Mint (step 10).
                style={{ '--kc-step': `var(--green-${Math.min(7, 2 + Math.round((i * 5) / Math.max(1, data.length - 1)))})` } as CSSProperties}
              />
              {(on || hover === i) && (
                <g className="kc-pill">
                  <rect x={cx - pillW / 2} y={Math.max(2, base - fillH - 30)} width={pillW} height={22} rx={11} />
                  <text x={cx} y={Math.max(2, base - fillH - 30) + 15} textAnchor="middle">
                    {v < 0 ? `−${inrShort(-v)}` : inrShort(v)}
                  </text>
                </g>
              )}
              <text x={cx} y={h - 8} textAnchor="middle" className="kc-label">
                {d.label}
              </text>
              <rect x={band * i} y={0} width={band} height={h} fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setHover(i)} onClick={() => onPick(d.key)} />
            </g>
          );
        })}
      </svg>
      {tip && hover !== null && (
        <div className="kc-tip" style={{ left: Math.min(width - 180, Math.max(0, band * hover + band / 2 + bar / 2 + 10 > width - 180 ? band * hover + band / 2 - bar / 2 - 190 : band * hover + band / 2 + bar / 2 + 10)) }}>
          <strong>{tip.label}</strong>
          <span>
            <em>
              <i style={{ background: 'var(--mint)' }} />
              In
            </em>
            <b>{full(tip.in)}</b>
          </span>
          <span>
            <em>
              <i style={{ background: 'var(--ice)' }} />
              Out
            </em>
            <b>{full(tip.out)}</b>
          </span>
          <span className="kc-tip-kept">
            Kept <b>{full(tip.in - tip.out)}</b>
          </span>
        </div>
      )}
    </div>
  );
}
