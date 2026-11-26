import { LatchSymbol, Lines } from './Brand';
import { computeTotals } from '../lib/gst';
import { longDate } from '../lib/format';
import { amountInWords } from '../lib/words';
import type { Client, Company, Invoice } from '../lib/types';

export type DocFocus = 'client' | 'items' | 'totals' | 'all';

interface Props {
  invoice: Invoice;
  client?: Client;
  company: Company;
  /** In the composer, the part of the paper being worked on is lifted forward. */
  focus?: DocFocus;
}

/** "₹ 3,00,000" like the Excel invoices; paise only when there are any. */
function docMoney(n: number, cur: string): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  const v = new Intl.NumberFormat('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n || 0);
  return cur === 'INR' ? `₹ ${v}` : `${cur} ${v}`;
}

/**
 * The printable tax invoice. Content follows the Latch Excel invoice line for line:
 * supplier block, Tax Invoice / number / date / GSTIN, Bill To with invoice date and
 * customer GSTIN, SL No. · Description · HSN/SAC · Quantity · Rate · Amount, Subtotal,
 * Tax Rate, Tax, Total, Amount in words, Payment Details and the signature.
 */
export function InvoiceDocument({ invoice, client, company, focus }: Props) {
  const t = computeTotals(invoice, company, client);
  const cur = invoice.currency;
  const fmt = (n: number) => docMoney(n, cur);
  const taxKind = t.mode === 'intra' ? 'CGST + SGST' : t.mode === 'inter' ? 'IGST' : 'Zero-rated';
  const bank = company.bank;

  return (
    <article className={`doc${focus ? ` doc-focus-${focus}` : ''}`}>
      <header className="doc-head">
        <div className="doc-from">
          <div className="doc-lockup">
            <LatchSymbol size={34} color="#333A32" title="Latch Infinity" />
            <div className="doc-company">{company.name}</div>
          </div>
          <p>{company.address}</p>
          <p>
            {[company.email && `email: ${company.email}`, company.website && `website: ${company.website}`].filter(Boolean).join('   ·   ')}
          </p>
          {(company.phone || company.cin) && (
            <p>{[company.phone && `phone: ${company.phone}`, company.cin && `CIN: ${company.cin}`].filter(Boolean).join('   ·   ')}</p>
          )}
        </div>
        <div className="doc-meta">
          <h1>Tax Invoice</h1>
          <dl>
            <dt>Invoice No.</dt>
            <dd>
              <span className="doc-hl">{invoice.number || '—'}</span>
            </dd>
            <dt>Date</dt>
            <dd>{longDate(invoice.date)}</dd>
            <dt>GSTIN</dt>
            <dd>{company.gstin}</dd>
          </dl>
        </div>
      </header>

      <section className="doc-bill doc-zone-client">
        <div className="doc-bill-to">
          <div className="doc-kicker">Bill To</div>
          <div className="doc-bill-name">{client?.billingName || 'Your client'}</div>
          <p>{client?.address || 'Pick a client to fill this in.'}</p>
        </div>
        <dl className="doc-bill-facts">
          <dt>Invoice Date</dt>
          <dd>{longDate(invoice.date)}</dd>
          <dt>Customer GSTIN</dt>
          <dd>{client ? client.gstin || 'NA' : '—'}</dd>
        </dl>
      </section>

      <table className="doc-items doc-zone-items">
        <thead>
          <tr>
            <th className="c-sl">SL No.</th>
            <th>Description</th>
            <th className="c-mid">HSN/ SAC</th>
            <th className="c-mid">Quantity</th>
            <th className="num">Rate</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((it, i) => (
            <tr key={it.id}>
              <td className="c-sl">{i + 1}</td>
              <td>{it.description || <span className="doc-ghost">Description</span>}</td>
              <td className="c-mid">{it.hsn}</td>
              <td className="c-mid">{it.quantity}</td>
              <td className="num">{fmt(it.rate || 0)}</td>
              <td className="num">{fmt((it.quantity || 0) * (it.rate || 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="doc-summary doc-zone-totals">
        <div className="doc-thanks">
          <p className="doc-thanks-line">{company.footerNote}</p>
          {invoice.notes && <p className="doc-notes">{invoice.notes}</p>}
          {t.mode === 'export' && <p className="doc-notes">Supply meant for export under LUT without payment of IGST.</p>}
        </div>
        <dl className="doc-totals">
          <dt>Subtotal</dt>
          <dd>{fmt(t.subtotal)}</dd>
          <dt>Tax Rate</dt>
          <dd>{t.mode === 'export' ? '0%' : `${invoice.taxRate}%`}</dd>
          <dt>
            Tax <span className="doc-taxkind">({taxKind})</span>
          </dt>
          <dd>{fmt(t.tax)}</dd>
          <dt className="grand">Total</dt>
          <dd className="grand">
            <span className="doc-hl doc-grand-v">{fmt(t.total)}</span>
          </dd>
        </dl>
      </section>
      <section className="doc-words doc-zone-totals">
        <span className="doc-kicker">Amount in words</span>
        <span>{amountInWords(t.total, cur)}</span>
      </section>

      <footer className="doc-foot">
        {bank.accountNumber ? (
          <div className="doc-pay">
            <div className="doc-kicker">Payment Details</div>
            <dl className="doc-bank">
              <dt>Name of the Bank:</dt>
              <dd>{bank.bankName}</dd>
              <dt>Branch Address:</dt>
              <dd>{bank.branch}</dd>
              <dt>Account Number:</dt>
              <dd>{bank.accountNumber}</dd>
              <dt>Account Type:</dt>
              <dd>{bank.accountType}</dd>
              <dt>Name of the Account:</dt>
              <dd>{bank.accountName}</dd>
              <dt>Swift Code:</dt>
              <dd>{bank.swift}</dd>
              <dt>IFSC Code:</dt>
              <dd>{bank.ifsc}</dd>
            </dl>
          </div>
        ) : (
          <div />
        )}
        <div className="doc-sign">
          {company.signature ? <img className="doc-sign-img" src={company.signature} alt="Signature" /> : <div className="doc-sign-space" />}
          <div className="doc-sign-line">{company.signatory}</div>
        </div>
      </footer>

      <div className="doc-band" aria-hidden>
        <Lines width={794} height={56} count={3} stroke={4} at={0.12} />
        <span>{company.website}</span>
      </div>
    </article>
  );
}
