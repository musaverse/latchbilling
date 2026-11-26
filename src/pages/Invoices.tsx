import { useMemo, useState, type CSSProperties } from 'react';
import { Empty, PageHeader, TaxBadge } from '../components/ui';
import { exportRegister } from '../lib/exportXlsx';
import { computeTotals, sequenceConflicts } from '../lib/gst';
import { money, monthKey, monthLabel, shortDate } from '../lib/format';
import { go } from '../lib/router';
import { useStore } from '../lib/store';
import type { Currency } from '../lib/types';

/** The invoice register: the web version of LI_<Mon>_<Year>.xlsx. */
export function Invoices() {
  const { invoices, clients, company, clientById } = useStore();
  const months = useMemo(() => [...new Set(invoices.map((i) => monthKey(i.date)))].sort().reverse(), [invoices]);
  const [month, setMonth] = useState<string>(months[0] ?? 'all');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const list = invoices
    .filter((i) => month === 'all' || monthKey(i.date) === month)
    .filter((i) => {
      if (!q) return true;
      const c = clientById(i.clientId);
      return [i.number, i.title, c?.name, c?.billingName, c?.gstin].some((v) => v?.toLowerCase().includes(q));
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);

  const rows = list.map((inv) => {
    const client = clientById(inv.clientId);
    return { inv, client, t: computeTotals(inv, company, client), outOfOrder: sequenceConflicts(invoices, inv).length > 0 };
  });
  const inr = rows.filter((r) => r.inv.currency === 'INR');
  const total = (k: 'subtotal' | 'tax' | 'total' | 'tds' | 'receivable') => inr.reduce((s, r) => s + r.t[k], 0);

  return (
    <>
      <PageHeader
        intro="Register"
        title="Every invoice, latched in order."
        subtitle="GST and TDS are worked out for you. Export gives the same columns as your monthly Excel."
        actions={
          <>
            <button className="btn" onClick={() => go('/import')}>
              Import past Excel
            </button>
            <button
              className="btn"
              disabled={list.length === 0}
              onClick={() => exportRegister(list, clients, company, month === 'all' ? null : month)}
            >
              Export to Excel
            </button>
            <button className="btn btn-primary" onClick={() => go('/invoices/new')}>
              New invoice
            </button>
          </>
        }
      />

      <div className="toolbar">
        <select className="input" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          <option value="all">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <input
          className="input input-search"
          placeholder="Search number, client, GSTIN…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {rows.length > 0 && (
        <section className="reg-mobile" aria-label="Invoices">
          <div className="reg-sum">
            <div>
              <small>Invoiced</small>
              <strong>{money(total('total'))}</strong>
            </div>
            <div>
              <small>GST</small>
              <span>{money(total('tax'))}</span>
            </div>
            <div>
              <small>After TDS</small>
              <span>{money(total('receivable'))}</span>
            </div>
          </div>
          <ul className="reg-cards">
            {rows.map(({ inv, client, t, outOfOrder }, i) => (
              <li key={inv.id} style={{ '--i': i } as CSSProperties}>
                <button className="reg-card" onClick={() => go(`/invoices/${inv.id}`)}>
                  <span className="reg-top">
                    <span className="mono">
                      {inv.number}
                      {outOfOrder && (
                        <span className="flag" title="Out of date order">
                          !
                        </span>
                      )}
                    </span>
                    <TaxBadge mode={t.mode} />
                  </span>
                  <span className="reg-mid">
                    <span className="reg-names">
                      <strong>{client?.name ?? '—'}</strong>
                      {client?.billingName && client.billingName !== client.name && <span>{client.billingName}</span>}
                      <span>
                        {inv.title} · {shortDate(inv.date)}
                      </span>
                    </span>
                    <span className="reg-amount">{money(t.total, inv.currency)}</span>
                  </span>
                  <span className="reg-foot">
                    <span>GST {money(t.tax, inv.currency)}</span>
                    <span>TDS {money(t.tds, inv.currency)}</span>
                    <span>After TDS {money(t.receivable, inv.currency)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card card-flush reg-table">
        {rows.length === 0 ? (
          <Empty title="Nothing latched here yet.">
            <button className="btn" onClick={() => go('/import')}>
              Import past invoices from Excel
            </button>
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table reg-grid">
              <colgroup>
                <col className="rg-sl" />
                <col className="rg-client" />
                <col className="rg-inv" />
                <col className="rg-date" />
                <col />
                <col className="rg-after" />
              </colgroup>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Client</th>
                  <th>Invoice</th>
                  <th>Date · Tax</th>
                  <th className="num">Amount</th>
                  <th className="num">After TDS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ inv, client, t, outOfOrder }, i) => {
                  const contact = [client?.gstin || 'NA', client?.email].filter(Boolean).join(' · ');
                  return (
                    <tr
                      key={inv.id}
                      className="clickable row-in"
                      style={{ '--i': i } as CSSProperties}
                      onClick={() => go(`/invoices/${inv.id}`)}
                    >
                      <td className="muted">{i + 1}</td>
                      <td>
                        <span className="rg-main">{client?.name ?? '—'}</span>
                        {client?.billingName && client.billingName !== client.name && (
                          <span className="rg-sub" title={[client.billingName, client.address].filter(Boolean).join('\n')}>
                            {client.billingName}
                          </span>
                        )}
                        <span className="rg-sub mono" title={contact}>
                          {contact}
                        </span>
                      </td>
                      <td>
                        <span className="rg-main mono">
                          {inv.number}
                          {outOfOrder && (
                            <span className="flag" title="Number is out of date order with another invoice this financial year">
                              !
                            </span>
                          )}
                        </span>
                        <span className="rg-sub" title={inv.title}>
                          {inv.title}
                        </span>
                      </td>
                      <td>
                        <span className="rg-date">{shortDate(inv.date)}</span>
                        <TaxBadge mode={t.mode} />
                      </td>
                      <td className="num">
                        <span className="rg-main">{amt(t.total, inv.currency)}</span>
                        <span className="rg-sub">Taxable {amt(t.subtotal, inv.currency)}</span>
                        <span className="rg-sub">GST {amt(t.tax, inv.currency)}</span>
                      </td>
                      <td className="num">
                        <span className="rg-main">{amt(t.receivable, inv.currency)}</span>
                        <span className="rg-sub">TDS {amt(t.tds, inv.currency)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td />
                  <td colSpan={3}>Total (INR, {inr.length} invoices)</td>
                  <td className="num">
                    <span className="rg-main">{amt(total('total'))}</span>
                    <span className="rg-sub">Taxable {amt(total('subtotal'))}</span>
                    <span className="rg-sub">GST {amt(total('tax'))}</span>
                  </td>
                  <td className="num">
                    <span className="rg-main">{amt(total('receivable'))}</span>
                    <span className="rg-sub">TDS {amt(total('tds'))}</span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
      <p className="note">
        After TDS = taxable value − TDS, as in the Excel register. TDS is {company.defaultTdsRate}% of the taxable value by default. Hover a
        billing name to see the full name and address.
      </p>
    </>
  );
}

/** ₹2,36,000 — paise only when there are any, so the register stays narrow. */
function amt(n: number, currency: Currency = 'INR'): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  const v = new Intl.NumberFormat('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n || 0);
  return currency === 'INR' ? `₹${v}` : `${currency} ${v}`;
}
