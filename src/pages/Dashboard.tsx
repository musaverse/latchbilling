import { useMemo, useState, type CSSProperties } from 'react';
import { Climb } from '../components/Brand';
import { HBars, InOutChart, IN_COLOR, OUT_COLOR } from '../components/Charts';
import { Empty, TaxBadge } from '../components/ui';
import { lastMonths, monthFlows } from '../lib/flows';
import { computeTotals } from '../lib/gst';
import { inr, monthKey, monthLabel, shortDate, todayIso } from '../lib/format';
import { useCountUp, useCycle } from '../lib/motion';
import { CATEGORIES, CATEGORY_LABEL, netPaid, payeeName, tdsDueDate } from '../lib/payments';
import { go } from '../lib/router';
import { useStore } from '../lib/store';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Count({ value, className }: { value: number; className?: string }) {
  const v = useCountUp(value);
  return <span className={className}>{inr(v)}</span>;
}

/** The month at a glance: money in, money out, what is left, and where it went. */
export function Dashboard() {
  const { invoices, payments, payees, company, clientById, me } = useStore();
  const owner = me.role === 'owner';

  const months = useMemo(() => {
    const set = new Set([...invoices.map((i) => monthKey(i.date)), ...payments.map((p) => monthKey(p.date))]);
    set.add(monthKey(todayIso()));
    return [...set].sort().reverse();
  }, [invoices, payments]);
  const [month, setMonth] = useState(months[0]);

  const six = lastMonths(month, 6);
  const flows = useMemo(() => monthFlows(six, invoices, payments, company, clientById), [six.join(), invoices, payments, company, clientById]);
  const f = flows.get(month)!;
  const net = f.in - f.out;
  const monthName = monthLabel(month).split(' ')[0];

  const rows = invoices
    .filter((i) => monthKey(i.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .map((inv) => ({ inv, client: clientById(inv.clientId), t: computeTotals(inv, company, clientById(inv.clientId)) }));

  const byClient = new Map<string, number>();
  for (const r of rows) if (r.inv.currency === 'INR') byClient.set(r.inv.clientId, (byClient.get(r.inv.clientId) ?? 0) + r.t.total);
  const clientRows = [...byClient.entries()]
    .map(([id, value]) => ({ label: clientById(id)?.name ?? '—', value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  const catRows = CATEGORIES.map((c) => ({ label: c.short, value: f.byCategory[c.key] ?? 0 }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const due = payments.filter((p) => p.status === 'due').sort((a, b) => a.date.localeCompare(b.date));

  const lines = [
    rows.length ? `${rows.length} invoice${rows.length === 1 ? '' : 's'} latched in ${monthName}.` : `Nothing latched in ${monthName} yet.`,
    `${inr(f.out)} paid out across ${catRows.length} categor${catRows.length === 1 ? 'y' : 'ies'}.`,
    net >= 0 ? `${inr(net)} left after every payment.` : `${inr(-net)} more went out than came in.`,
  ];
  const lineIdx = useCycle(lines.length, 3200);
  const margin = f.in > 0 ? Math.round((net / f.in) * 100) : null;

  return (
    <>
      <section className="hero hero-flow">
        <div className="hero-copy">
          <p className="hero-intro">
            {greeting()} · {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="display hero-title">
            <Count value={net} />
            <br />
            left in {monthName}.
          </h1>
          <p className="hero-cycle" aria-live="polite">
            {lines.map((l, i) => (
              <span key={l} className={i === lineIdx ? 'on' : ''}>
                {l}
              </span>
            ))}
          </p>
          <div className="hero-flowline" aria-label={`Money in ${inr(f.in)}, money out ${inr(f.out)}`}>
            <div>
              <small>
                <i style={{ background: IN_COLOR }} /> Money in
              </small>
              <Count value={f.in} className="hero-num" />
            </div>
            <span className="hero-minus">−</span>
            <div>
              <small>
                <i style={{ background: OUT_COLOR }} /> Money out
              </small>
              <Count value={f.out} className="hero-num" />
            </div>
            {margin !== null && (
              <div className="hero-margin">
                <small>Kept</small>
                <span className="hero-num">{margin}%</span>
              </div>
            )}
          </div>
          <div className="hero-actions">
            <button className="btn btn-mint btn-lg" onClick={() => go('/invoices/new')}>
              New invoice
            </button>
            <button className="btn btn-ghost-dark btn-lg" onClick={() => go('/payments')}>
              Record a payment
            </button>
            <select className="input input-dark" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Climb width={900} height={420} className="hero-climb" animate key={month} />
      </section>
      {!owner && <p className="note">Money out leaves out salaries and consultant fees, which only the owner can see.</p>}

      <section className="card dash-chart">
        <div className="card-head">
          <div>
            <p className="intro-text">Last six months</p>
            <h2 className="h2">In and out, month by month</h2>
          </div>
          <span className="muted small">Click a month to open it</span>
        </div>
        <InOutChart
          data={six.map((k) => ({ key: k, label: monthLabel(k, 'short').split(' ')[0], in: flows.get(k)!.in, out: flows.get(k)!.out }))}
          active={month}
          onPick={setMonth}
        />
      </section>

      <div className="dash-three">
        <section className="card">
          <p className="intro-text">{monthName}</p>
          <h2 className="h2">Who paid us</h2>
          <HBars rows={clientRows} empty="No invoices this month." />
        </section>
        <section className="card">
          <p className="intro-text">{monthName}</p>
          <h2 className="h2">Where it went</h2>
          <HBars rows={catRows} empty="No payments this month." />
        </section>
        <section className="card">
          <p className="intro-text">{monthName}</p>
          <h2 className="h2">Tax to keep ready</h2>
          <dl className="side-kv">
            <dt>GST on invoices</dt>
            <dd>{inr(f.gstOut)}</dd>
            <dt>GST input credit</dt>
            <dd>− {inr(f.gstIn)}</dd>
            <dt className="strong">GST to pay, roughly</dt>
            <dd className="strong">{inr(Math.max(0, f.gstOut - f.gstIn))}</dd>
            <dt>TDS you deducted · by {tdsDueDate(month)}</dt>
            <dd>{inr(f.tdsDeducted)}</dd>
            <dt>TDS clients will deduct</dt>
            <dd>{inr(f.tdsByClients)}</dd>
          </dl>
        </section>
      </div>

      <div className="dash-grid">
        <section className="card">
          <div className="card-head">
            <div>
              <p className="intro-text">{monthName}</p>
              <h2 className="h2">Recently latched</h2>
            </div>
            <a className="link" href="#/invoices">
              Open register →
            </a>
          </div>
          {rows.length === 0 ? (
            <Empty title="A clean slate.">
              <button className="btn btn-primary" onClick={() => go('/invoices/new')}>
                Latch an invoice
              </button>
            </Empty>
          ) : (
            <ul className="feed">
              {rows.slice(0, 6).map(({ inv, client, t }, i) => (
                <li key={inv.id} style={{ '--i': i } as CSSProperties}>
                  <button className="feed-item" onClick={() => go(`/invoices/${inv.id}`)}>
                    <span className="feed-mark">{(client?.name ?? '?').slice(0, 2).toUpperCase()}</span>
                    <span className="feed-body">
                      <strong>{inv.title}</strong>
                      <span className="muted">
                        {client?.name} · <span className="mono">{inv.number}</span> · {shortDate(inv.date)}
                      </span>
                    </span>
                    <TaxBadge mode={t.mode} />
                    <span className="feed-amount">{inr(t.total, inv.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <p className="intro-text">Any month</p>
              <h2 className="h2">Still to pay</h2>
            </div>
            <a className="link" href="#/payments">
              Payments →
            </a>
          </div>
          {due.length === 0 ? (
            <p className="muted">Everything is paid. Nice.</p>
          ) : (
            <ul className="due-list">
              {due.slice(0, 6).map((p) => (
                <li key={p.id}>
                  <button onClick={() => go('/payments')}>
                    <span>
                      {payeeName(p, payees)}
                      <small>
                        {CATEGORY_LABEL[p.category]} · {shortDate(p.date)}
                      </small>
                    </span>
                    <b>{inr(netPaid(p))}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
