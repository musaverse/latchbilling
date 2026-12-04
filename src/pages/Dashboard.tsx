import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { KeptChart } from '../components/KeptChart';
import { Ring3D, type RingPart } from '../components/Ring3D';
import { lastMonths, monthFlows } from '../lib/flows';
import { computeTotals } from '../lib/gst';
import { dayMonth, inr, monthKey, monthLabel, todayIso } from '../lib/format';
import { useCountUp } from '../lib/motion';
import { netPaid, payeeName } from '../lib/payments';
import { go } from '../lib/router';
import { useStore } from '../lib/store';

/**
 * Piece colours, from the brand palette: Kept is Mint (core), Salaries Deep green (core),
 * Consultants Ice and Other costs Lilac (the expressions). `ink` is a darker step of the
 * same family, for the % sign and the underline, so it reads on white.
 */
const TONE: Record<string, { fill: string; ink: string }> = {
  kept: { fill: '#b1f7bb', ink: '#59735b' },
  salary: { fill: '#333a32', ink: '#333a32' },
  consultant: { fill: '#b4e2ff', ink: '#56697b' },
  other: { fill: '#d8ccff', ink: '#676079' },
};

function Money({ value }: { value: number }) {
  return <>{inr(Math.round(useCountUp(value)))}</>;
}

function Pct({ value }: { value: number }) {
  const v = useCountUp(value, 700);
  return (
    <>
      {Math.round(v)}
      <span className="ov-unit">%</span>
    </>
  );
}

/** Month chips with a sliding marker. */
function MonthChips({ months, value, onChange }: { months: string[]; value: string; onChange: (m: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ x: number; w: number } | null>(null);
  const key = months.join();
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>('button.on');
    setMark(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
  }, [value, key]);
  return (
    <div className="ov-chips" ref={wrap} role="tablist" aria-label="Month">
      {mark && <span className="ov-chip-mark" style={{ transform: `translateX(${mark.x}px)`, width: mark.w }} />}
      {months.map((m) => (
        <button key={m} role="tab" aria-selected={m === value} className={m === value ? 'on' : ''} onClick={() => onChange(m)}>
          {monthLabel(m, 'short')}
        </button>
      ))}
    </div>
  );
}

/** Overview: where this month's money went, the six-month trend, and what is coming up. */
export function Dashboard() {
  const { invoices, payments, payees, company, clientById, me } = useStore();
  const owner = me.role === 'owner';

  const allMonths = useMemo(() => {
    const set = new Set([...invoices.map((i) => monthKey(i.date)), ...payments.map((p) => monthKey(p.date))]);
    set.add(monthKey(todayIso()));
    return [...set].sort();
  }, [invoices, payments]);
  const [month, setMonth] = useState(allMonths[allMonths.length - 1]);
  const chips = allMonths.slice(-6);
  const older = allMonths.slice(0, -6).reverse();

  const six = lastMonths(month, 6);
  const sixKey = six.join();
  const flows = useMemo(() => monthFlows(sixKey.split(','), invoices, payments, company, clientById), [sixKey, invoices, payments, company, clientById]);
  const f = flows.get(month)!;
  const monthName = monthLabel(month).split(' ')[0];

  const salary = f.byCategory.salary ?? 0;
  const consultant = f.byCategory.consultant ?? 0;
  const other = Math.max(0, f.out - salary - consultant);
  const kept = f.in - f.out;
  const base = Math.max(f.in, f.out);
  const parts: RingPart[] = [
    { key: 'kept', label: 'Kept', value: Math.max(0, kept), color: TONE.kept.fill },
    { key: 'salary', label: 'Salaries', value: salary, color: TONE.salary.fill },
    { key: 'consultant', label: 'Consultants', value: consultant, color: TONE.consultant.fill },
    { key: 'other', label: 'Other costs', value: other, color: TONE.other.fill },
  ];
  const stats = parts.filter((p) => p.key === 'kept' || p.key === 'other' || owner);
  const [active, setActive] = useState<string | null>(null);
  const focus = parts.find((p) => p.key === active);
  const pct = (v: number) => (base > 0 ? (v / base) * 100 : 0);

  // Coming up: tax deadlines for this month, then payments still due.
  const [y, m] = month.split('-').map(Number);
  const nextKey = `${y + (m === 12 ? 1 : 0)}-${String((m % 12) + 1).padStart(2, '0')}`;
  const coming = [
    { key: 'tds', kind: 'tax', date: `${nextKey}-07`, title: 'Deposit TDS', note: `Deducted in ${monthName}`, amount: f.tdsDeducted },
    { key: 'pt', kind: 'tax', date: `${nextKey}-20`, title: 'Pay professional tax', note: `Kept back from ${monthName} salaries`, amount: f.ptDeducted },
    { key: 'gst', kind: 'tax', date: `${nextKey}-20`, title: 'Pay GST', note: 'GSTR-3B, after input credit', amount: Math.max(0, f.gstOut - f.gstIn) },
    ...payments
      .filter((p) => p.status === 'due')
      .map((p) => ({ key: p.id, kind: 'pay', date: p.date, title: payeeName(p, payees), note: p.description || 'Payment due', amount: netPaid(p) })),
  ]
    .filter((x) => x.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 6);
  const latest = invoices
    .filter((i) => monthKey(i.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .slice(0, 6);

  return (
    <>
      <div className="ov-meta">
        <span className="ov-meta-name">Overview</span>
        <MonthChips months={chips} value={month} onChange={setMonth} />
        {older.length > 0 ? (
          <select
            className="input ov-older"
            value={chips.includes(month) ? '' : month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            aria-label="Earlier month"
          >
            <option value="">Earlier…</option>
            {older.map((k) => (
              <option key={k} value={k}>
                {monthLabel(k)}
              </option>
            ))}
          </select>
        ) : (
          <span className="ov-meta-end">{owner ? 'Latch Infinity' : 'Salaries not included'}</span>
        )}
      </div>

      <section className="ov-split">
        <div className="ov-left">
          <span className="ov-tag">{monthLabel(month)}</span>
          <h1 className="ov-title" key={month}>
            Where {monthName}’s
            <br />
            money went.
          </h1>
          <p className="ov-lede">
            {f.in > 0 ? (
              <>
                Of{' '}
                <b>
                  <Money value={f.in} />
                </b>{' '}
                that came in,{' '}
                <b className="ov-mint-ink">
                  <Money value={Math.max(0, kept)} />
                </b>{' '}
                stayed with Latch.
                {kept < 0 && (
                  <>
                    {' '}
                    Payments ran{' '}
                    <b>
                      <Money value={-kept} />
                    </b>{' '}
                    over.
                  </>
                )}
              </>
            ) : f.out > 0 ? (
              <>
                <b>
                  <Money value={f.out} />
                </b>{' '}
                went out and nothing is invoiced yet.
              </>
            ) : (
              <>Nothing has moved yet this month.</>
            )}
          </p>

          <div className="ov-stats">
            {stats.map((s) => (
              <button
                key={s.key}
                className={`ov-stat${active === s.key ? ' on' : ''}${active && active !== s.key ? ' dim' : ''}`}
                onPointerEnter={() => setActive(s.key)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(s.key)}
                onBlur={() => setActive(null)}
                style={{ '--tone': s.color, '--tone-ink': TONE[s.key].ink } as CSSProperties}
              >
                <span className="ov-stat-num">
                  <Pct value={pct(s.value)} />
                </span>
                <span className="ov-stat-label">
                  <i /> {s.label}
                </span>
                <span className="ov-stat-amt">
                  <Money value={s.value} />
                </span>
              </button>
            ))}
          </div>

          <div className="ov-cta">
            <button className="btn btn-primary ov-arrow" onClick={() => go('/invoices/new')}>
              New invoice <span aria-hidden>→</span>
            </button>
            <button className="btn ov-arrow" onClick={() => go('/payments')}>
              Record a payment <span aria-hidden>→</span>
            </button>
          </div>
        </div>

        <div className={`ov-ring${focus ? ' open' : ''}`}>
          <div className="ov-ring-stage">
            <Ring3D parts={parts} active={active} onActive={setActive} />
            <div className="ov-ring-center" aria-hidden>
              <small>Money in</small>
              <strong>
                <Money value={f.in} />
              </strong>
              <small>
                Out <Money value={f.out} />
              </small>
            </div>
          </div>
          <p className="ov-ring-caption" aria-live="polite">
            {focus ? (
              <>
                <i style={{ background: focus.color }} />
                <b>{focus.label}</b> {inr(Math.round(focus.value))} · {Math.round(pct(focus.value))}% of {f.in >= f.out ? 'money in' : 'money out'}
              </>
            ) : (
              <>Tap or point at a piece to lift it out</>
            )}
          </p>
        </div>
      </section>

      <section className="card ov-chart">
        <div className="ov-head">
          <h2>Kept, month by month</h2>
          <span>Tap or hover a month for money in and out</span>
        </div>
        <KeptChart
          data={six.map((k) => ({ key: k, label: monthLabel(k, 'short').split(' ')[0], in: flows.get(k)!.in, out: flows.get(k)!.out }))}
          active={month}
          onPick={setMonth}
        />
      </section>

      <div className="ov-lists">
        <section className="card">
          <div className="ov-head">
            <h2>Coming up</h2>
            <a className="link" href="#/payments">
              Payments
            </a>
          </div>
          {coming.length === 0 ? (
            <p className="muted">Nothing due. All clear.</p>
          ) : (
            <ul className="ov-list" key={`c${month}`}>
              {coming.map((c, i) => (
                <li key={c.key} style={{ '--i': i } as CSSProperties}>
                  <span className={`ov-date ov-kind-${c.kind}`}>{dayMonth(c.date)}</span>
                  <span className="ov-what">
                    {c.title}
                    <small>{c.note}</small>
                  </span>
                  <b>{inr(c.amount)}</b>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="ov-head">
            <h2>Latest invoices</h2>
            <a className="link" href="#/invoices">
              Register
            </a>
          </div>
          {latest.length === 0 ? (
            <p className="muted">No invoices in {monthName} yet.</p>
          ) : (
            <ul className="ov-list" key={`l${month}`}>
              {latest.map((inv, i) => {
                const client = clientById(inv.clientId);
                return (
                  <li key={inv.id} style={{ '--i': i } as CSSProperties}>
                    <button onClick={() => go(`/invoices/${inv.id}`)}>
                      <span className="ov-date ov-kind-inv">{dayMonth(inv.date)}</span>
                      <span className="ov-what">
                        {client?.name ?? '—'}
                        <small className="mono">{inv.number}</small>
                      </span>
                      <b>{inr(computeTotals(inv, company, client).total, inv.currency)}</b>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
