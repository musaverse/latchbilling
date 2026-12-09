import { computeTotals } from './gst';
import { longDate, monthLabel } from './format';
import type { Client, Company, Invoice, Payee, Payment } from './types';
import { CATEGORY_LABEL, MODES, netPaid, payeeName } from './payments';

/**
 * Exports the register in the same column layout as LI_<Mon>_<Year>.xlsx
 * (Short Name, Billing Name, Address, GSTIN, email, …, After TDS), with TDS and
 * the GST split added at the end.
 */
export async function exportRegister(
  invoices: Invoice[],
  clients: Client[],
  company: Company,
  monthKey: string | null,
): Promise<void> {
  const XLSX = await import('xlsx');
  const byId = new Map(clients.map((c) => [c.id, c]));

  const rows = invoices.map((inv, idx) => {
    const client = byId.get(inv.clientId);
    const t = computeTotals(inv, company, client);
    const [y, m] = inv.date.split('-').map(Number);
    return {
      'Sl. No.': idx + 1,
      Year: y,
      Month: new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' }),
      'Short Name': client?.name ?? '',
      'Billing Name': client?.billingName ?? '',
      Address: client?.address ?? '',
      GSTIN: client?.gstin || 'NA',
      email: client?.email ?? '',
      'Invoice Name': inv.title,
      'Invoice Number': inv.number,
      'Invoice Date': longDate(inv.date),
      Currency: inv.currency,
      'Invoice Amount': t.total,
      'Original Currency': t.subtotal,
      GST: t.tax,
      'After TDS': t.receivable,
      TDS: t.tds,
      CGST: t.cgst,
      SGST: t.sgst,
      IGST: t.igst,
    };
  });

  const sum = (k: keyof (typeof rows)[number]) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const totals: Record<string, string | number> = { 'Invoice Date': 'Total' };
  for (const k of ['Invoice Amount', 'Original Currency', 'GST', 'After TDS', 'TDS', 'CGST', 'SGST', 'IGST'] as const) {
    totals[k] = Math.round(sum(k) * 100) / 100;
  }

  const sheet = XLSX.utils.json_to_sheet([...rows, {}, totals]);
  sheet['!cols'] = [6, 6, 6, 18, 32, 48, 18, 28, 36, 16, 18, 9, 15, 17, 12, 14, 12, 12, 12, 12].map((wch) => ({ wch }));

  const name = monthKey ? `${monthLabel(monthKey, 'short')} Invoices` : 'All Invoices';
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, name.slice(0, 31));
  const file = monthKey ? `LI_${monthLabel(monthKey, 'short').replace(' ', '_')}.xlsx` : 'LI_All_Invoices.xlsx';
  if (import.meta.env.VITE_DEMO === '1') return alert(`In the real app this downloads ${file}. Downloads are switched off in this demo page.`);
  XLSX.writeFile(book, file);
}

/** Monthly payments register: one row per payment, with totals. */
export async function exportPayments(payments: Payment[], payees: Payee[], monthKey: string): Promise<void> {
  const XLSX = await import('xlsx');
  const list = [...payments].sort((a, b) => a.date.localeCompare(b.date));
  const rows = list.map((p, i) => {
    const payee = payees.find((x) => x.id === p.payeeId);
    return {
      'Sl. No.': i + 1,
      Date: longDate(p.date),
      Category: CATEGORY_LABEL[p.category],
      'Paid To': payeeName(p, payees),
      PAN: payee?.pan ?? '',
      GSTIN: payee?.gstin || '',
      'What For': p.description,
      'Their Invoice No.': p.billNo ?? '',
      'For Month': p.forMonth ? monthLabel(p.forMonth, 'short') : '',
      Amount: p.amount,
      'Bill Currency': p.currency && p.currency !== 'INR' ? p.currency : 'INR',
      'Bill Amount': p.currency && p.currency !== 'INR' ? (p.foreignAmount ?? '') : p.amount,
      'Rate (₹)': p.currency && p.currency !== 'INR' ? (p.fxRate ?? '') : '',
      GST: p.gst,
      TDS: p.tds,
      'TDS Section': payee?.tdsSection ?? '',
      'Prof. Tax': p.pt ?? 0,
      'Paid Out': netPaid(p),
      Mode: MODES.find((m) => m.key === p.mode)?.label ?? p.mode,
      Reference: p.reference,
      Status: p.status === 'paid' ? 'Paid' : 'Still to pay',
    };
  });
  const sum = (k: 'Amount' | 'GST' | 'TDS' | 'Prof. Tax' | 'Paid Out') => Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
  const sheet = XLSX.utils.json_to_sheet([...rows, {}, { 'What For': 'Total', Amount: sum('Amount'), GST: sum('GST'), TDS: sum('TDS'), 'Prof. Tax': sum('Prof. Tax'), 'Paid Out': sum('Paid Out') }]);
  sheet['!cols'] = [6, 18, 20, 28, 12, 18, 36, 18, 10, 12, 10, 12, 10, 10, 10, 10, 10, 12, 14, 18, 12].map((wch) => ({ wch }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, `${monthLabel(monthKey, 'short')} Payments`.slice(0, 31));
  const file = `LI_Payments_${monthLabel(monthKey, 'short').replace(' ', '_')}.xlsx`;
  if (import.meta.env.VITE_DEMO === '1') return alert(`In the real app this downloads ${file}. Downloads are switched off in this demo page.`);
  XLSX.writeFile(book, file);
}
