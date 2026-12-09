import { useMemo, useState, type CSSProperties } from 'react';
import { HBars } from '../components/Charts';
import { Modal } from '../components/Modal';
import { PaymentForm } from '../components/PaymentForm';
import { Empty, Field, PageHeader } from '../components/ui';
import { exportPayments } from '../lib/exportXlsx';
import { monthFlows } from '../lib/flows';
import { dayMonth, inr, monthKey, monthLabel, shortDate, todayIso } from '../lib/format';
import { CATEGORIES, CATEGORY_LABEL, MODES, needsInvoice, netPaid, payeeName, ptDueDate, tdsDueDate } from '../lib/payments';
import { go } from '../lib/router';
import { payrollUndoable, useStore, type PayrollOptions } from '../lib/store';
import type { Payment, PaymentCategory } from '../lib/types';

type Tab = 'all' | PaymentCategory | 'due' | 'noinv';

/** Money out: every payment the company makes, by category. */
export function Payments() {
  const { payments, payees, invoices, company, clientById, savePayment, savePayee, deletePayment, payrollPlan, runPayroll, undoPayroll, me } = useStore();
  const owner = me.role === 'owner';
  const months = useMemo(() => {
    const set = new Set([...payments.map((p) => monthKey(p.date)), ...invoices.map((i) => monthKey(i.date)), monthKey(todayIso())]);
    return [...set].sort().reverse();
  }, [payments, invoices]);
  const [month, setMonth] = useState(monthKey(todayIso()));
  const [tab, setTab] = useState<Tab>('all');
  const [editing, setEditing] = useState<Payment | 'new' | null>(null);

  const inMonth = payments.filter((p) => monthKey(p.date) === month).sort((a, b) => b.date.localeCompare(a.date));
  const list = inMonth.filter((p) => (tab === 'all' ? true : tab === 'due' ? p.status === 'due' : tab === 'noinv' ? needsInvoice(p) : p.category === tab));
  const f = monthFlows([month], invoices, payments, company, clientById).get(month)!;
  const net = f.in - f.out;
  const allDue = payments.filter((p) => p.status === 'due').sort((a, b) => a.date.localeCompare(b.date));
  const cats = CATEGORIES.filter((c) => inMonth.some((p) => p.category === c.key));
  const monthName = monthLabel(month).split(' ')[0];

  const [running, setRunning] = useState(false);
  // Payroll runs whose entries are dated in this month, and can still be undone.
  const runs = [...new Set(inMonth.filter(payrollUndoable).map((p) => p.payroll!))].sort().map((m) => {
    const all = payments.filter((p) => p.payroll === m);
    const undoable = all.filter(payrollUndoable);
    return { month: m, undoable, kept: all.length - undoable.length, due: undoable.filter((p) => p.status === 'due').length };
  });
  const undo = (r: (typeof runs)[number]) => {
    const msg = `Remove the ${r.undoable.length} ${r.undoable.length === 1 ? 'entry' : 'entries'} that Run payroll added for ${monthLabel(r.month)}?${r.kept ? ` ${r.kept} you marked paid since will stay.` : ''}`;
    if (confirm(msg)) undoPayroll(r.month);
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
              <button className="btn" onClick={() => setRunning(true)}>
                Run payroll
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

      {owner &&
        runs.map((r) => (
          <div className="card payroll-bar" role="status" key={r.month}>
            <span>
              <b>{monthLabel(r.month).split(' ')[0]} payroll is in:</b> {r.undoable.length} {r.undoable.length === 1 ? 'entry' : 'entries'}
              {r.due ? `, ${r.due} still to pay` : ', marked paid'}, {inr(r.undoable.reduce((t, p) => t + netPaid(p), 0))} in all.
            </span>
            <button className="btn btn-ghost" onClick={() => undo(r)}>
              Undo payroll
            </button>
          </div>
        ))}

      <div className="toolbar">
        <select className="input" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          {(months.includes(month) ? months : [...months, month].sort().reverse()).map((m) => (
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
            {(tab === 'noinv' || inMonth.some(needsInvoice)) && (
              <button role="tab" aria-selected={tab === 'noinv'} className={tab === 'noinv' ? 'on' : ''} onClick={() => setTab('noinv')}>
                No invoice no. {inMonth.filter(needsInvoice).length}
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
                      {p.billNo ? (
                        <span className="rg-sub bill-no">Invoice {p.billNo}</span>
                      ) : (
                        needsInvoice(p) && <span className="bill-missing">Add invoice no.</span>
                      )}
                    </td>
                    <td>
                      <span className={`cat cat-${p.category}`}>{CATEGORIES.find((c) => c.key === p.category)?.short}</span>
                    </td>
                    <td className="num">
                      <span className="rg-main">{inr(p.amount)}</span>
                      {p.currency && p.currency !== 'INR' && p.foreignAmount ? <span className="rg-sub">{inr(p.foreignAmount, p.currency)}{p.fxRate ? ` @ ₹${p.fxRate}` : ''}</span> : null}
                      <span className={`st st-${p.status} st-inline`}>{p.status === 'paid' ? 'Paid' : 'To pay'}</span>
                      {(p.tds > 0 || (p.pt ?? 0) > 0) && <span className="rg-sub"><span className="po-long">Paid out</span><span className="po-short">Net</span> {inr(netPaid(p))}</span>}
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
              rows={CATEGORIES.map((c) => ({
                label: c.short,
                value: f.byCategory[c.key] ?? 0,
                color: c.key === 'salary' ? 'var(--green-0)' : c.key === 'consultant' ? 'var(--ice-5)' : 'var(--lilac-6)',
              }))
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

      {running && (
        <Modal title="Run payroll" onClose={() => setRunning(false)}>
          <PayrollRun
            initialMonth={month}
            plan={payrollPlan}
            onCancel={() => setRunning(false)}
            onRun={(m, opts) => {
              runPayroll(m, opts);
              setRunning(false);
              if (opts.date) setMonth(monthKey(opts.date));
            }}
          />
        </Modal>
      )}

      {editing && (
        <Modal title={editing === 'new' ? 'New payment' : 'Edit payment'} onClose={() => setEditing(null)}>
          <PaymentForm
            initial={editing === 'new' ? undefined : editing}
            payees={payees}
            owner={owner}
            company={company}
            payments={payments}
            onSavePayee={savePayee}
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

const lastDayOf = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
};

/** Pick the month (this one or an earlier one), the pay date and whether it is already paid; see the entries first. */
function PayrollRun({
  initialMonth,
  plan,
  onRun,
  onCancel,
}: {
  initialMonth: string;
  plan: (month: string, opts: PayrollOptions) => Payment[];
  onRun: (month: string, opts: PayrollOptions) => void;
  onCancel: () => void;
}) {
  const now = monthKey(todayIso());
  const defaults = (m: string): PayrollOptions => (m < now ? { date: lastDayOf(m), status: 'paid' } : { date: todayIso(), status: 'due' });
  const [m, setM] = useState(initialMonth > now ? now : initialMonth);
  const [opts, setOpts] = useState<PayrollOptions>(defaults(m));
  const list = m && opts.date ? plan(m, opts) : [];
  const past = m < now;

  return (
    <div className="form">
      <div className="grid-2 payroll-opts">
        <Field label="Payroll for" hint={past ? 'An earlier month: entries are dated back to it' : undefined}>
          <input
            className="input"
            type="month"
            max={now}
            value={m}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              setM(v);
              setOpts(defaults(v));
            }}
          />
        </Field>
        <Field label={opts.status === 'paid' ? 'Paid on' : 'Due on'} hint={past ? `Defaults to ${shortDate(lastDayOf(m))}, the month's last day` : undefined}>
          <input className="input" type="date" value={opts.date} onChange={(e) => setOpts((o) => ({ ...o, date: e.target.value }))} />
        </Field>
        <Field label="Status" wide>
          <div className="seg">
            {(['paid', 'due'] as const).map((st) => (
              <button type="button" key={st} className={opts.status === st ? 'on' : ''} onClick={() => setOpts((o) => ({ ...o, status: st }))}>
                {st === 'paid' ? 'Already paid' : 'Still to pay'}
              </button>
            ))}
          </div>
        </Field>
      </div>
      {list.length === 0 ? (
        <p className="muted">
          Everyone's pay for {monthLabel(m)} is already in, or no active employee or consultant has a monthly amount set (Team &amp; payees).
        </p>
      ) : (
        <>
          <p className="muted payroll-intro">
            Adds one entry per person below, dated {shortDate(opts.date!)} and marked <b>{opts.status === 'paid' ? 'Paid' : 'Still to pay'}</b>. You can undo this afterwards.
          </p>
          <ul className="payroll-list">
            {list.map((p) => (
              <li key={p.payeeId}>
                <span>
                  <b>{p.payeeName}</b>
                  <small>
                    {p.category === 'salary' ? 'Salary' : 'Consultant fee'} {inr(p.amount)} · {p.pt ? `less ${inr(p.pt)} prof. tax` : p.tds ? `less ${inr(p.tds)} TDS` : 'no deduction'}
                  </small>
                </span>
                <b className="num">{inr(netPaid(p))}</b>
              </li>
            ))}
            <li className="total">
              <span>{opts.status === 'paid' ? 'Paid in all' : 'To pay in all'}</span>
              <b className="num">{inr(list.reduce((t, p) => t + netPaid(p), 0))}</b>
            </li>
          </ul>
        </>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          {list.length ? 'Cancel' : 'Close'}
        </button>
        {list.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => onRun(m, opts)}>
            Add {list.length} {list.length === 1 ? 'entry' : 'entries'}
          </button>
        )}
      </div>
    </div>
  );
}
