import { useRef, useState } from 'react';
import { Field } from './ui';
import { CATEGORIES, KINDS, MODES, NO_INVOICE_CATEGORIES, PRIVATE_CATEGORIES, deductionsFor, needsInvoice, netPaid } from '../lib/payments';
import { inr, shortDate, todayIso, uid } from '../lib/format';
import { BILL_ACCEPT, draftFromBill, marketRate, preloadPdfReader, readBill, type BillDraft } from '../lib/readBill';
import { CURRENCIES, type Company, type Currency, type Payee, type Payment, type PaymentCategory } from '../lib/types';

interface Props {
  initial?: Payment;
  payees: Payee[];
  owner: boolean;
  /** For reading uploaded bills: duplicate checks and the GSTIN the bill should be addressed to. */
  company: Company;
  payments: Payment[];
  /** Saves a payee made from an uploaded bill. */
  onSavePayee: (p: Payee) => void;
  onSave: (p: Payment) => void;
  onCancel: () => void;
}

const blank = (category: PaymentCategory): Payment => ({
  id: uid(),
  date: todayIso(),
  category,
  payeeId: '',
  payeeName: '',
  description: '',
  amount: 0,
  gst: 0,
  tds: 0,
  mode: 'bank',
  reference: '',
  status: 'paid',
  forMonth: todayIso().slice(0, 7),
  createdAt: new Date().toISOString(),
});

export function PaymentForm({ initial, payees, owner, company, payments, onSavePayee, onSave, onCancel }: Props) {
  const categories = CATEGORIES.filter((c) => owner || !PRIVATE_CATEGORIES.includes(c.key));
  const [p, setP] = useState<Payment>(initial ?? blank(categories.find((c) => c.key === 'service')?.key ?? categories[0].key));
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Payment>) => setP((x) => ({ ...x, ...patch }));
  // Opening a saved consultant fee or bill with no invoice number goes straight to that field.
  const [askInvoice] = useState(!!initial && needsInvoice(initial));

  // Upload a bill and let the server read it; the fields it finds are filled in for review.
  const fileInput = useRef<HTMLInputElement>(null);
  const [bill, setBill] = useState<{ file: string; busy: boolean; error?: string; draft?: BillDraft }>();
  const [addPayee, setAddPayee] = useState(true);
  const pickBill = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return setBill({ file: file.name, busy: false, error: 'That file is larger than 8 MB.' });
    setBill({ file: file.name, busy: true });
    try {
      const x = await readBill(file);
      const draft = draftFromBill(x, { payees, payments, company, owner, editingId: initial?.id });
      setP((cur) => ({ ...cur, ...draft.patch }));
      setAddPayee(true);
      setBill({ file: file.name, busy: false, draft });
      setFx({ busy: false });
      const c = draft.patch.currency;
      if (c && c !== 'INR') void getRate(c, draft.patch.date ?? todayIso(), draft.patch.foreignAmount);
    } catch (e) {
      setBill({ file: file.name, busy: false, error: e instanceof Error ? e.message : 'Could not read this bill.' });
    }
  };
  // Bills in another currency: bill amount × rate = ₹ amount. "Market rate" fills in the rate for the payment date.
  const [fx, setFx] = useState<{ busy: boolean; text?: string; error?: boolean }>({ busy: false });
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const foreign = !!p.currency && p.currency !== 'INR';
  const getRate = async (currency: Currency, date: string, foreignAmount?: number) => {
    setFx({ busy: true });
    try {
      const m = await marketRate(currency, date || todayIso());
      setP((cur) => ({ ...cur, fxRate: m.rate, ...(foreignAmount ?? cur.foreignAmount ? { amount: r2((foreignAmount ?? cur.foreignAmount ?? 0) * m.rate) } : {}) }));
      setFx({ busy: false, text: `Market rate ₹${m.rate} on ${shortDate(m.date)} (${m.source}).` });
    } catch (e) {
      setFx({ busy: false, error: true, text: e instanceof Error ? e.message : 'Could not get the market rate. Type the rate in.' });
    }
  };
  const newPayee = bill?.draft?.newPayee && !p.payeeId && p.payeeName.trim() ? bill.draft.newPayee : undefined;

  // Payees that fit the chosen category come first.
  const fitting = payees.filter((x) => x.active && KINDS.find((k) => k.key === x.kind)?.category === p.category);
  const others = payees.filter((x) => x.active && !fitting.includes(x));

  const choosePayee = (id: string) => {
    const payee = payees.find((x) => x.id === id);
    if (!payee) return set({ payeeId: '', payeeName: '' });
    const amount = p.amount || payee.monthlyAmount || 0;
    set({ payeeId: id, payeeName: payee.name, amount, ...deductionsFor(payee, amount) });
  };

  const errors = { payee: !p.payeeId && !p.payeeName.trim(), amount: !(p.amount > 0), date: !p.date, gst: p.gst < 0 || p.gst > p.amount, tds: p.tds < 0 || p.tds + (p.pt ?? 0) > p.amount };
  const valid = !Object.values(errors).some(Boolean);
  const num = (v: string) => Math.max(0, Number(v) || 0);
  const tdsFor = (amount: number) => {
    const payee = payees.find((x) => x.id === p.payeeId);
    return payee ? Math.round(((amount - (p.gst || 0)) * payee.tdsRate) / 100) : p.tds;
  };

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!valid) return;
        let saved = p;
        if (newPayee && addPayee) {
          const payee = { ...newPayee, name: p.payeeName.trim() };
          onSavePayee(payee);
          saved = { ...p, payeeId: payee.id };
        }
        onSave({ ...saved, billNo: NO_INVOICE_CATEGORIES.includes(p.category) ? undefined : p.billNo?.trim() || undefined, payeeName: p.payeeId ? (payees.find((x) => x.id === p.payeeId)?.name ?? p.payeeName) : p.payeeName.trim() });
      }}
    >
      <div className="bill-upload">
        <input ref={fileInput} type="file" accept={BILL_ACCEPT} hidden onChange={(e) => (void pickBill(e.target.files), (e.target.value = ''))} />
        <div
          className={`bill-zone${bill?.busy ? ' busy' : ''}`}
          role="button"
          tabIndex={0}
          aria-busy={bill?.busy}
          onPointerDown={preloadPdfReader}
          onClick={() => !bill?.busy && fileInput.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), !bill?.busy && fileInput.current?.click())}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!bill?.busy) void pickBill(e.dataTransfer.files);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
          </svg>
          <span className="bill-zone-text">
            <strong>{bill?.busy ? `Reading ${bill.file}…` : bill?.draft ? 'Upload another bill' : 'Upload their bill'}</strong>
            <span>{bill?.busy ? 'This takes a few seconds.' : 'PDF or photo of the invoice or receipt. The form fills itself in for you to check.'}</span>
          </span>
        </div>
        {bill?.error && (
          <p className="bill-error" role="alert">
            {bill.error}
          </p>
        )}
        {bill?.draft && !bill.busy && (
          <div className="bill-read" role="status">
            <p className="bill-headline">
              <span>Read from {bill.file}</span>
              <strong>{bill.draft.headline}</strong>
              {bill.draft.payee && <em>Matched to {bill.draft.payee.name} in your payees.</em>}
            </p>
            {bill.draft.notes.length > 0 && (
              <ul className="bill-notes">
                {bill.draft.notes.map((n, i) => (
                  <li key={i} className={n.tone}>
                    {n.text}
                  </li>
                ))}
              </ul>
            )}
            {newPayee && (
              <label className="bill-add-payee">
                <input type="checkbox" checked={addPayee} onChange={(e) => setAddPayee(e.target.checked)} />
                <span>
                  Add <strong>{p.payeeName.trim()}</strong> to payees as {KINDS.find((k) => k.key === newPayee.kind)?.label.toLowerCase()}
                  {[newPayee.gstin && 'GSTIN', newPayee.pan && 'PAN', newPayee.accountNumber && 'bank account'].filter(Boolean).length > 0 &&
                    ` with their ${[newPayee.gstin && 'GSTIN', newPayee.pan && 'PAN', newPayee.accountNumber && 'bank account'].filter(Boolean).join(', ')}`}
                </span>
              </label>
            )}
          </div>
        )}
      </div>
      <div className="grid-2">
        <Field label="Category">
          <select className="input" value={p.category} onChange={(e) => set({ category: e.target.value as PaymentCategory })} autoFocus={!askInvoice}>
            {categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Paid to">
          <select className={`input${tried && errors.payee ? ' invalid' : ''}`} value={p.payeeId} onChange={(e) => choosePayee(e.target.value)}>
            <option value="">Someone else (type below)</option>
            {fitting.length > 0 && (
              <optgroup label="Suggested">
                {fitting.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                    {x.role ? ` · ${x.role}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="All payees">
                {others.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>
        {!p.payeeId && (
          <Field label="Payee name" hint="For one-off payments, e.g. a cab company or a shop" wide>
            <input className={`input${tried && errors.payee ? ' invalid' : ''}`} value={p.payeeName} onChange={(e) => set({ payeeName: e.target.value })} />
          </Field>
        )}
        {!NO_INVOICE_CATEGORIES.includes(p.category) && (
          <Field label="Their invoice number" hint="The number on the consultant's or supplier's invoice" wide>
            <input className="input mono" value={p.billNo ?? ''} placeholder="e.g. INV-2026-014" autoFocus={askInvoice} onChange={(e) => set({ billNo: e.target.value })} />
          </Field>
        )}
        <Field label="What for" wide>
          <input className="input" value={p.description} placeholder="e.g. Salary for Nov 2026, brochure printing" onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Currency" hint={foreign ? 'The bill is in another currency' : undefined}>
          <select
            className="input"
            value={p.currency ?? 'INR'}
            onChange={(e) => {
              const c = e.target.value as Currency;
              if (c === 'INR') {
                setFx({ busy: false });
                return set({ currency: undefined, foreignAmount: undefined, fxRate: undefined });
              }
              set({ currency: c, fxRate: undefined, gst: 0 });
              void getRate(c, p.date);
            }}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c === 'INR' ? 'INR (₹)' : c}
              </option>
            ))}
          </select>
        </Field>
        {foreign && (
          <Field label={`Bill amount (${p.currency})`} hint="As on the bill">
            <input
              className="input num"
              type="number"
              min={0}
              step="0.01"
              value={p.foreignAmount || ''}
              onChange={(e) => {
                const foreignAmount = num(e.target.value);
                set({ foreignAmount, ...(p.fxRate ? { amount: r2(foreignAmount * p.fxRate) } : {}) });
              }}
            />
          </Field>
        )}
        {foreign && (
          <Field
            label={`Rate (₹ per ${p.currency})`}
            hint={fx.busy ? 'Getting the market rate…' : fx.text ? <span className={fx.error ? 'fx-error' : undefined}>{fx.text}</span> : 'Market rate for the payment date, or your bank\'s rate'}
          >
            <span className="fx-row">
              <input
                className="input num"
                type="number"
                min={0}
                step="0.0001"
                value={p.fxRate || ''}
                onChange={(e) => {
                  const fxRate = num(e.target.value);
                  set({ fxRate, ...(p.foreignAmount ? { amount: r2(p.foreignAmount * fxRate) } : {}) });
                }}
              />
              <button type="button" className="btn btn-ghost fx-btn" disabled={fx.busy} onClick={() => p.currency && void getRate(p.currency, p.date)}>
                Market rate
              </button>
            </span>
          </Field>
        )}
        <Field
          label="Amount (₹)"
          hint={foreign ? 'What left your bank in rupees. If your statement differs, type that here; the rate updates.' : 'The bill or salary amount, including any GST, before TDS'}
        >
          <input
            className={`input num${tried && errors.amount ? ' invalid' : ''}`}
            type="number"
            min={0}
            step="0.01"
            value={p.amount || ''}
            onChange={(e) => {
              const amount = num(e.target.value);
              set({ amount, tds: tdsFor(amount), ...(foreign && p.foreignAmount ? { fxRate: Math.round((amount / p.foreignAmount) * 10000) / 10000 } : {}) });
            }}
          />
        </Field>
        <Field label="GST in this bill (₹)" hint="Only for bills with GST: this is your input credit">
          <input className={`input num${tried && errors.gst ? ' invalid' : ''}`} type="number" min={0} step="0.01" value={p.gst || ''} onChange={(e) => set({ gst: num(e.target.value) })} />
        </Field>
        <Field label="TDS deducted (₹)" hint="Kept back and paid to the government by the 7th of next month">
          <input className={`input num${tried && errors.tds ? ' invalid' : ''}`} type="number" min={0} step="0.01" value={p.tds || ''} onChange={(e) => set({ tds: num(e.target.value) })} />
        </Field>
        {(p.category === 'salary' || (p.pt ?? 0) > 0) && (
          <Field label="Professional tax (₹)" hint="₹200 a month from each salary, paid to the state by the 20th">
            <input className={`input num${tried && errors.tds ? ' invalid' : ''}`} type="number" min={0} step="1" value={p.pt || ''} onChange={(e) => set({ pt: num(e.target.value) })} />
          </Field>
        )}
        <Field label="Leaves the bank" hint={(p.pt ?? 0) > 0 ? 'Amount − TDS − professional tax' : 'Amount − TDS'}>
          <div className="input input-readonly">{inr(netPaid(p))}</div>
        </Field>
        <Field label="Status">
          <div className="seg">
            {(['paid', 'due'] as const).map((s) => (
              <button type="button" key={s} className={p.status === s ? 'on' : ''} onClick={() => set({ status: s })}>
                {s === 'paid' ? 'Paid' : 'Still to pay'}
              </button>
            ))}
          </div>
        </Field>
        <Field label={p.status === 'paid' ? 'Paid on' : 'Due on'}>
          <input className={`input${tried && errors.date ? ' invalid' : ''}`} type="date" value={p.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label="For the month of" hint="e.g. October salary paid in November">
          <input className="input" type="month" value={p.forMonth} onChange={(e) => set({ forMonth: e.target.value })} />
        </Field>
        <Field label="Paid by">
          <select className="input" value={p.mode} onChange={(e) => set({ mode: e.target.value as Payment['mode'] })}>
            {MODES.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reference" hint="UTR, cheque number or a note" wide>
          <input className="input" value={p.reference} onChange={(e) => set({ reference: e.target.value })} />
        </Field>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Save payment
        </button>
      </div>
    </form>
  );
}
