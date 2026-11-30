import { useMemo, useState, type CSSProperties } from 'react';
import { Lines } from '../components/Brand';
import { FlowTrend, LILAC, MINT, MoneyFlow, Spark } from '../components/FlowCharts';
import { TaxBadge } from '../components/ui';
import { lastMonths, monthFlows } from '../lib/flows';
import { computeTotals } from '../lib/gst';
import { inr, monthKey, monthLabel, shortDate, todayIso } from '../lib/format';
import { useCountUp } from '../lib/motion';
import { CATEGORIES, CATEGORY_LABEL, netPaid, payeeName } from '../lib/payments';
import { go } from '../lib/router';
import { useStore } from '../lib/store';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Count({ value, className }: { value: number; className?: string }) {
  const v = useCountUp(value);
  return <span className={className}>{inr(Math.round(v))}</span>;
}

/** Ring gauge: share of money in that was kept. */
function KeptRing({ pct }: { pct: number | null }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <svg width={64} height={64} viewBox="0 0 64 64" className="ov-ring" aria-hidden>
      <circle cx={32} cy={32} r={r} fill="none" stroke="rgba(232,240,230,0.12)" strokeWidth={6} />
      <circle
        cx={32}
        cy={32}
        r={r}
        fill="none"
        stroke={MINT}
        strokeWidth={6}
        strokeLinecap="round"
        strokeDasharray={`${(p / 100) * c} ${c}`}
        transform="rotate(-90 32 32)"
        className="ov-ring-arc"
      />
    </svg>
  );
}

/** The month at a glance, on the Latch Deep canvas: what was kept, how money moved, what is due. */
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
  const sixKey = six.join();
  const flows = useMemo(() => monthFlows(sixKey.split(','), invoices, payments, company, clientById), [sixKey, invoices, payments, company, clientById]);
  const f = flows.get(month)!;
  const prev = flows.get(six[4]);
  const net = f.in - f.out;
  const prevNet = prev ? prev.in - prev.out : 0;
  const delta = prev && prevNet !== 0 ? Math.round(((net - prevNet) / Math.abs(prevNet)) * 100) : null;
  const kept = f.in > 0 ? Math.round((net / f.in) * 100) : null;
  const monthName = monthLabel(month).split(' ')[0];

  const rows = invoices
    .filter((i) => monthKey(i.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .map((inv) => ({ inv, client: clientById(inv.clientId), t: computeTotals(inv, company, clientById(inv.clientId)) }));

  // Flow sources: top clients (INR); the rest fold into "Other clients".
  const byClient = new Map<string, number>();
  for (const r of rows) if (r.inv.currency === 'INR') byClient.set(r.client?.name ?? '—', (byClient.get(r.client?.name ?? '—') ?? 0) + r.t.total);
  const clientList = [...byClient.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const sources =
    clientList.length > 5 ? [...clientList.slice(0, 4), { label: 'Other clients', value: clientList.slice(4).reduce((s, x) => s + x.value, 0) }] : clientList;
  const uses = CATEGORIES.map((c) => ({ label: c.short, value: f.byCategory[c.key] ?? 0 }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value);

  const due = payments.filter((p) => p.status === 'due').sort((a, b) => a.date.localeCompare(b.date));
  const [y, m] = month.split('-').map(Number);
  const nextName = new Date(y, m, 1).toLocaleDateString('en-GB', { month: 'short' });
  const gstToPay = Math.max(0, f.gstOut - f.gstIn);

  return (
    <>
      <section className="ov-stage">
        <div className="ov-lines" aria-hidden>
          <Lines width={760} height={300} count={5} stroke={10} colors={['#b1f7bb', '#3f473e']} at={0.38} />
        </div>

        <header className="ov-top">
          <p className="ov-intro">
            {greeting()} · {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <div className="ov-actions">
            <select className="input input-dark" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((k) => (
                <option key={k} value={k}>
                  {monthLabel(k)}
                </option>
              ))}
            </select>
            <button className="btn btn-ghost-dark" onClick={() => go('/payments')}>
              Record a payment
            </button>
            <button className="btn btn-mint" onClick={() => go('/invoices/new')}>
              New invoice
            </button>
          </div>
        </header>

        <div className="ov-head">
          <div className="ov-headline">
            <p className="ov-kicker">
              {monthName} · {net >= 0 ? 'kept' : 'short'}
            </p>
            <h1 className="ov-net">
              <Count value={Math.abs(net)} />
            </h1>
            <p className="ov-sub">
              {net >= 0 ? 'left after every payment.' : 'more went out than came in.'}
              {delta !== null && (
                <span className={`ov-delta ${delta >= 0 ? 'up' : 'down'}`}>
                  {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}% vs {monthLabel(six[4]).split(' ')[0]}
                </span>
              )}
            </p>
          </div>

          <div className="ov-kpis">
            <div className="ov-kpi">
              <small>
                <i className="sw-in" /> Money in
              </small>
              <Count value={f.in} className="ov-kpi-num" />
              <Spark values={six.map((k) => flows.get(k)!.in)} color={MINT} />
            </div>
            <div className="ov-kpi">
              <small>
                <i className="sw-out" /> Money out
              </small>
              <Count value={f.out} className="ov-kpi-num" />
              <Spark values={six.map((k) => flows.get(k)!.out)} color={LILAC} />
            </div>
            <div className="ov-kpi ov-kpi-ring">
              <KeptRing pct={kept} />
              <div>
                <small>Kept</small>
                <span className="ov-kpi-num">{kept === null ? '—' : `${kept}%`}</span>
                <small>of money in</small>
              </div>
            </div>
          </div>
        </div>

        <div className="ov-flow">
          <div className="ov-flow-head">
            <h2>Where every rupee went</h2>
            <span className="ov-legend">
              <span>
                <i className="sw-in" /> From clients
              </span>
              <span>
                <i className="sw-out" /> Paid out
              </span>
              <span>
                <i className="sw-kept" /> Kept
              </span>
            </span>
          </div>
          <MoneyFlow sources={sources} uses={uses} />
          {!owner && <p className="ov-note">Salaries and consultant fees are left out: only the owner sees them.</p>}
        </div>
      </section>

      <section className="ov-stage ov-trend">
        <div className="ov-flow-head">
          <div>
            <p className="ov-kicker">Six months</p>
            <h2>The rhythm of money</h2>
          </div>
          <span className="ov-legend">
            <span>
              <i className="sw-in" /> In (area)
            </span>
            <span>
              <i className="sw-out" /> Out (line)
            </span>
            <span className="ov-hint">Click a month to open it</span>
          </span>
        </div>
        <FlowTrend
          data={six.map((k) => ({ key: k, label: monthLabel(k, 'short').split(' ')[0], in: flows.get(k)!.in, out: flows.get(k)!.out }))}
          active={month}
          onPick={setMonth}
        />
      </section>

      <div className="ov-grid">
        <section className="card ov-tax">
          <p className="intro-text">Due next</p>
          <h2 className="h2">Tax calendar</h2>
          <ul className="ov-dates">
            <li>
              <span className="ov-day">
                7<small>{nextName}</small>
              </span>
              <span>
                <b>Deposit TDS</b>
                <small>Deducted from {monthName} payments</small>
              </span>
              <strong>{inr(f.tdsDeducted)}</strong>
            </li>
            <li>
              <span className="ov-day">
                20<small>{nextName}</small>
              </span>
              <span>
                <b>Pay GST (GSTR-3B)</b>
                <small>
                  {inr(f.gstOut)} on invoices − {inr(f.gstIn)} input credit
                </small>
              </span>
              <strong>{inr(gstToPay)}</strong>
            </li>
            <li>
              <span className="ov-day ov-day-soft">
                TDS<small>credit</small>
              </span>
              <span>
                <b>Clients will deduct</b>
                <small>Claim it in your return (Form 26AS)</small>
              </span>
              <strong>{inr(f.tdsByClients)}</strong>
            </li>
          </ul>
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
            <p className="muted">Everything is paid.</p>
          ) : (
            <ul className="due-list">
              {due.slice(0, 5).map((p) => (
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

        <section className="card ov-recent">
          <div className="card-head">
            <div>
              <p className="intro-text">{monthName}</p>
              <h2 className="h2">Recently latched</h2>
            </div>
            <a className="link" href="#/invoices">
              Register →
            </a>
          </div>
          {rows.length === 0 ? (
            <p className="muted">No invoices this month yet.</p>
          ) : (
            <ul className="feed">
              {rows.slice(0, 5).map(({ inv, client, t }, i) => (
                <li key={inv.id} style={{ '--i': i } as CSSProperties}>
                  <button className="feed-item" onClick={() => go(`/invoices/${inv.id}`)}>
                    <span className="feed-mark">{(client?.name ?? '?').slice(0, 2).toUpperCase()}</span>
                    <span className="feed-body">
                      <strong>{client?.name ?? '—'}</strong>
                      <span className="muted">
                        <span className="mono">{inv.number}</span> · {shortDate(inv.date)}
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
      </div>
    </>
  );
}
