import { useMemo, useState, type CSSProperties } from 'react';
import { HBars } from '../components/Charts';
import { Modal } from '../components/Modal';
import { PaymentForm } from '../components/PaymentForm';
import { Empty, PageHeader } from '../components/ui';
import { exportPayments } from '../lib/exportXlsx';
import { monthFlows } from '../lib/flows';
import { dayMonth, inr, monthKey, monthLabel, shortDate, todayIso } from '../lib/format';
import { CATEGORIES, CATEGORY_LABEL, MODES, netPaid, payeeName, ptDueDate, tdsDueDate } from '../lib/payments';
import { go } from '../lib/router';
import { useStore } from '../lib/store';
import type { Payment, PaymentCategory } from '../lib/types';

type Tab = 'all' | PaymentCategory | 'due';

/** Money out: every payment the company makes, by category. */
export function Payments() {
  const { payments, payees, invoices, company, clientById, savePayment, deletePayment, runPayroll, me } = useStore();
  const owner = me.role === 'owner';
  const months = useMemo(() => {
    const set = new Set([...payments.map((p) => monthKey(p.date)), ...invoices.map((i) => monthKey(i.date)), monthKey(todayIso())]);
    return [...set].sort().reverse();
  }, [payments, invoices]);
  const [month, setMonth] = useState(monthKey(todayIso()));
  const [tab, setTab] = useState<Tab>('all');
  const [editing, setEditing] = useState<Payment | 'new' | null>(null);

  const inMonth = payments.filter((p) => monthKey(p.date) === month).sort((a, b) => b.date.localeCompare(a.date));
  const list = inMonth.filter((p) => (tab === 'all' ? true : tab === 'due' ? p.status === 'due' : p.category === tab));
  const f = monthFlows([month], invoices, payments, company, clientById).get(month)!;
  const net = f.in - f.out;
  const allDue = payments.filter((p) => p.status === 'due').sort((a, b) => a.date.localeCompare(b.date));
  const cats = CATEGORIES.filter((c) => inMonth.some((p) => p.category === c.key));
  const monthName = monthLabel(month).split(' ')[0];

  const payroll = () => {
    const added = runPayroll(month);
    alert(added ? `Added ${added} salary and fee entries for ${monthLabel(month)} as "Still to pay". Mark each one paid when the money goes.` : `Payroll for ${monthLabel(month)} is already in.`);
  };

  return (
    <>
      <PageHeader
        intro="Payments"
        title="Every rupee out, latched too."
        subtitle={owner ? 'Salaries, consultants, purchases, rent and claims, in one register.' : 'Purchases, rent and claims. Salaries and consultant fees are visible to the owner only.'}
        actions={
          <>
            {owner && (
              <button className="btn" onClick={payroll}>
                Run {monthName} payroll
              </button>
            )}
            <button className="btn" disabled={!inMonth.length} onClick={() => exportPayments(inMonth, payees, month)}>
              Export to Excel
            </button>
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              New payment
            </button>
          </>
        }
      />

      <div className="toolbar">
        <select className="input" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <button className="btn btn-ghost" onClick={() => go('/team')}>
          Team &amp; payees →
        </button>
      </div>

      <div className="flow-cards">
        <div className="flow-card flow-in">
          <small>Money in · {monthName} invoices</small>
          <strong>{inr(f.in)}</strong>
          <span>
            Taxable {inr(f.inTaxable)} · GST {inr(f.gstOut)}
          </span>
        </div>
        <div className="flow-card flow-out">
          <small>Money out · {monthName} payments</small>
          <strong>{inr(f.out)}</strong>
          <span>
            {inMonth.length} payment{inMonth.length === 1 ? '' : 's'}
            {f.outDue > 0 ? ` · ${inr(f.outDue)} still to pay` : ''}
          </span>
        </div>
        <div className="flow-card flow-net">
          <small>Net for {monthName}</small>
          <strong>{inr(net)}</strong>
          <span>Money in − money out{owner ? '' : ' (salaries not included)'}</span>
        </div>
      </div>

      <div className="pay-grid">
        <section className="card card-flush">
          <div className="pill-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
              All {inMonth.length}
            </button>
            {cats.map((c) => (
              <button key={c.key} role="tab" aria-selected={tab === c.key} className={tab === c.key ? 'on' : ''} onClick={() => setTab(c.key)}>
                {c.short} {inMonth.filter((p) => p.category === c.key).length}
              </button>
            ))}
            {inMonth.some((p) => p.status === 'due') && (
              <button role="tab" aria-selected={tab === 'due'} className={tab === 'due' ? 'on' : ''} onClick={() => setTab('due')}>
                Still to pay {inMonth.filter((p) => p.status === 'due').length}
              </button>
            )}
          </div>
          {list.length === 0 ? (
            <Empty title={inMonth.length ? 'Nothing in this category.' : `No payments in ${monthLabel(month)} yet.`}>
              <button className="btn btn-primary" onClick={() => setEditing('new')}>
                Record a payment
              </button>
            </Empty>
          ) : (
            <table className="table pay-table">
              <colgroup>
                <col className="pc-date" />
                <col />
                <col className="pc-cat" />
                <col className="pc-amt" />
                <col className="pc-tax" />
                <col className="pc-st" />
              </colgroup>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Paid to</th>
                  <th>Category</th>
                  <th className="num">Amount</th>
                  <th className="num">TDS · GST</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p, i) => (
                  <tr key={p.id} className="clickable row-in" style={{ '--i': i } as CSSProperties} onClick={() => setEditing(p)}>
                    <td className="nowrap">{dayMonth(p.date)}</td>
                    <td>
                      <span className="rg-main">{payeeName(p, payees)}</span>
                      <span className="rg-sub">
                        {[p.description, MODES.find((m) => m.key === p.mode)?.label, p.reference].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td>
                      <span className={`cat cat-${p.category}`}>{CATEGORIES.find((c) => c.key === p.category)?.short}</span>
                    </td>
                    <td className="num">
                      <span className="rg-main">{inr(p.amount)}</span>
                      {(p.tds > 0 || (p.pt ?? 0) > 0) && <span className="rg-sub">Paid out {inr(netPaid(p))}</span>}
                    </td>
                    <td className="num">
                      {p.tds > 0 && <span className="rg-sub">TDS {inr(p.tds)}</span>}
                      {(p.pt ?? 0) > 0 && <span className="rg-sub">Prof. tax {inr(p.pt ?? 0)}</span>}
                      {p.gst > 0 && <span className="rg-sub">GST {inr(p.gst)}</span>}
                      {!p.tds && !p.gst && !p.pt && <span className="rg-sub">—</span>}
                    </td>
                    <td>
                      <span className={`st st-${p.status}`}>{p.status === 'paid' ? 'Paid' : 'To pay'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <aside className="pay-side">
          <section className="card">
            <h2 className="side-title">Where the money went</h2>
            <HBars
              rows={CATEGORIES.map((c) => ({ label: c.short, value: f.byCategory[c.key] ?? 0 }))
                .filter((r) => r.value > 0)
                .sort((a, b) => b.value - a.value)}
              empty="No payments this month."
            />
          </section>
          <section className="card">
            <h2 className="side-title">Tax this month</h2>
            <dl className="side-kv">
              <dt>TDS you deducted · deposit by {tdsDueDate(month)}</dt>
              <dd>{inr(f.tdsDeducted)}</dd>
              {f.ptDeducted > 0 && (
                <>
                  <dt>Professional tax · pay by {ptDueDate(month)}</dt>
                  <dd>{inr(f.ptDeducted)}</dd>
                </>
              )}
              <dt>GST on your invoices</dt>
              <dd>{inr(f.gstOut)}</dd>
              <dt>GST input credit (bills)</dt>
              <dd>− {inr(f.gstIn)}</dd>
              <dt className="strong">GST to pay, roughly</dt>
              <dd className="strong">{inr(Math.max(0, f.gstOut - f.gstIn))}</dd>
            </dl>
          </section>
          <section className="card">
            <h2 className="side-title">Still to pay</h2>
            {allDue.length === 0 ? (
              <p className="muted">All settled.</p>
            ) : (
              <ul className="due-list">
                {allDue.slice(0, 6).map((p) => (
                  <li key={p.id}>
                    <button onClick={() => setEditing(p)}>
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
        </aside>
      </div>

      {editing && (
        <Modal title={editing === 'new' ? 'New payment' : 'Edit payment'} onClose={() => setEditing(null)}>
          <PaymentForm
            initial={editing === 'new' ? undefined : editing}
            payees={payees}
            owner={owner}
            onCancel={() => setEditing(null)}
            onSave={(p) => {
              savePayment(p);
              setMonth(monthKey(p.date));
              setEditing(null);
            }}
          />
          {editing !== 'new' && (
            <div className="form-danger">
              <button
                className="btn btn-ghost danger"
                onClick={() => {
                  if (confirm('Delete this payment?')) {
                    deletePayment(editing.id);
                    setEditing(null);
                  }
                }}
              >
                Delete payment
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

