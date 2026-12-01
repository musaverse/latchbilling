import { useRef, type ReactNode } from 'react';
import { Lines } from './Brand';
import { prefersReducedMotion, useTweenList } from '../lib/motion';

export interface DonutPart {
  key: string;
  label: string;
  value: number;
  color: string;
}

const TAU = Math.PI * 2;

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  if (a1 - a0 <= 0.0005) return '';
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`;
  return `M${p(r1, a0)} A${r1},${r1} 0 ${large} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

/**
 * Where the month's money went, as one ring on the Deep panel.
 * Slices tween between months; the hovered slice steps out a few pixels (same size, so
 * nothing is exaggerated) and the others dim. The panel tilts gently with the pointer.
 */
export function MoneyDonut({
  parts,
  active,
  onActive,
  center,
}: {
  parts: DonutPart[];
  active: string | null;
  onActive: (key: string | null) => void;
  center: ReactNode;
}) {
  const values = useTweenList(parts.map((p) => Math.max(0, p.value)));
  const total = values.reduce((s, v) => s + v, 0);
  const panel = useRef<HTMLDivElement>(null);

  const size = 340;
  const c = size / 2;
  const r1 = 150;
  const r0 = 104;
  const gap = total > 0 ? 0.014 : 0;

  let a = 0;
  const slices = parts.map((p, i) => {
    const share = total > 0 ? values[i] / total : 0;
    const a0 = a + (share > 0 ? gap / 2 : 0);
    const a1 = a + share * TAU - (share > 0 ? gap / 2 : 0);
    a += share * TAU;
    const mid = (a0 + a1) / 2;
    return { ...p, d: arc(c, c, r0, r1, a0, Math.max(a0, a1)), dx: Math.sin(mid) * 7, dy: -Math.cos(mid) * 7 };
  });

  const tilt = (e: React.PointerEvent) => {
    const el = panel.current;
    if (!el || e.pointerType !== 'mouse' || prefersReducedMotion()) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.classList.add('tilting');
    el.style.setProperty('--ry', `${(x * 7).toFixed(2)}deg`);
    el.style.setProperty('--rx', `${(-y * 7).toFixed(2)}deg`);
    el.style.setProperty('--px', `${(x * -18).toFixed(1)}px`);
    el.style.setProperty('--py', `${(y * -12).toFixed(1)}px`);
  };
  const untilt = () => {
    const el = panel.current;
    if (!el) return;
    el.classList.remove('tilting');
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.style.removeProperty('--px');
    el.style.removeProperty('--py');
  };

  return (
    <div className="md-panel" ref={panel} onPointerMove={tilt} onPointerLeave={untilt}>
      <div className="md-lines" aria-hidden>
        <Lines width={620} height={300} count={4} stroke={9} colors={['#b1f7bb', '#3f473e']} at={0.3} />
      </div>
      <div className="md-stage">
        <svg viewBox={`0 0 ${size} ${size}`} className="md-svg" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round(p.value)}`).join(', ')}>
          <circle cx={c} cy={c} r={r1 + 14} className="md-orbit" />
          <circle cx={c} cy={c} r={(r0 + r1) / 2} fill="none" stroke="rgba(232,240,230,0.06)" strokeWidth={r1 - r0} />
          {slices.map((s) =>
            s.d ? (
              <path
                key={s.key}
                d={s.d}
                fill={s.color}
                className={`md-slice${active === s.key ? ' on' : ''}${active && active !== s.key ? ' dim' : ''}`}
                style={{ transform: active === s.key ? `translate(${s.dx}px, ${s.dy}px)` : undefined }}
                onPointerEnter={() => onActive(s.key)}
                onPointerLeave={() => onActive(null)}
              />
            ) : null,
          )}
        </svg>
        <div className="md-center">{center}</div>
      </div>
    </div>
  );
}
