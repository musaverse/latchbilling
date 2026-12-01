import { useMemo, useState } from 'react';
import { Climb } from '../components/Brand';
import { KeptChart } from '../components/KeptChart';
import { lastMonths, monthFlows } from '../lib/flows';
import { computeTotals } from '../lib/gst';
import { dayMonth, inr, monthKey, monthLabel, todayIso } from '../lib/format';
import { useCountUp } from '../lib/motion';
import { netPaid, payeeName } from '../lib/payments';
import { go } from '../lib/router';
import { useStore } from '../lib/store';

function Count({ value }: { value: number }) {
  return <>{inr(Math.round(useCountUp(value)))}</>;
}

/** The month in one line: money in − money out = kept. Then six months, then what is coming up. */
export function Dashboard() {
  const { invoices, payments, payees, company, clientById, me } = useStore();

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
  const kept = f.in - f.out;
  const [y, m] = month.split('-').map(Number);
  const monthName = monthLabel(month).split(' ')[0];

  // Coming up: tax deadlines for this month, then payments still due, by date.
  const tds = { key: 'tds', date: `${y + (m === 12 ? 1 : 0)}-${String((m % 12) + 1).padStart(2, '0')}-07`, title: 'Deposit TDS', note: `Deducted in ${monthName}`, amount: f.tdsDeducted };
  const gst = { key: 'gst', date: `${y + (m === 12 ? 1 : 0)}-${String((m % 12) + 1).padStart(2, '0')}-20`, title: 'Pay GST', note: 'GSTR-3B, after input credit', amount: Math.max(0, f.gstOut - f.gstIn) };
  const dues = payments
    .filter((p) => p.status === 'due')
    .map((p) => ({ key: p.id, date: p.date, title: payeeName(p, payees), note: p.description || 'Payment due', amount: netPaid(p) }));
  const coming = [tds, gst, ...dues].filter((x) => x.amount > 0).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);

  const latest = invoices
    .filter((i) => monthKey(i.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .slice(0, 6);

  return (
    <>
      <section className="ov">
        <div className="ov-copy">
          <div className="ov-row">
            <p className="ov-eyebrow">
              {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
              {me.role === 'owner' ? '' : ' · salaries not included'}
            </p>
            <select className="input input-dark ov-month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((k) => (
                <option key={k} value={k}>
                  {monthLabel(k)}
                </option>
              ))}
            </select>
          </div>

          <dl className="ov-sum">
            <div className="ov-pair">
              <div>
                <dt>Money in</dt>
                <dd>
                  <Count value={f.in} />
                </dd>
              </div>
              <span className="ov-op" aria-hidden>
                −
              </span>
              <div>
                <dt>Money out</dt>
                <dd>
                  <Count value={f.out} />
                </dd>
              </div>
            </div>
            <div className="ov-kept">
              <span className="ov-op" aria-hidden>
                =
              </span>
              <div>
                <dt>Kept in {monthName}</dt>
                <dd>
                  <Count value={kept} />
                </dd>
              </div>
            </div>
          </dl>

          <div className="ov-actions">
            <button className="btn btn-mint" onClick={() => go('/invoices/new')}>
              New invoice
            </button>
            <button className="btn btn-ghost-dark" onClick={() => go('/payments')}>
              Record a payment
            </button>
          </div>
        </div>
        <Climb width={620} height={300} className="ov-climb" animate key={month} />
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
            <ul className="ov-list">
              {coming.map((c) => (
                <li key={c.key}>
                  <span className="ov-date">{dayMonth(c.date)}</span>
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
            <ul className="ov-list">
              {latest.map((inv) => {
                const client = clientById(inv.clientId);
                return (
                  <li key={inv.id}>
                    <button onClick={() => go(`/invoices/${inv.id}`)}>
                      <span className="ov-date">{dayMonth(inv.date)}</span>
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
