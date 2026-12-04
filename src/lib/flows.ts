import { computeTotals } from './gst';
import { monthKey } from './format';
import type { Client, Company, Invoice, Payment } from './types';

/** Money in = INR invoice amounts (incl. GST) by invoice date. Money out = payments (paid + due) by date. */
export interface MonthFlow {
  key: string;
  in: number;
  inTaxable: number;
  gstOut: number;
  tdsByClients: number;
  out: number;
  outPaid: number;
  outDue: number;
  gstIn: number;
  tdsDeducted: number;
  ptDeducted: number;
  byCategory: Record<string, number>;
}

export function lastMonths(endKey: string, count: number): string[] {
  const [y, m] = endKey.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m - 1 - (count - 1 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

export function monthFlows(
  months: string[],
  invoices: Invoice[],
  payments: Payment[],
  company: Company,
  clientById: (id: string) => Client | undefined,
): Map<string, MonthFlow> {
  const map = new Map<string, MonthFlow>(
    months.map((k) => [k, { key: k, in: 0, inTaxable: 0, gstOut: 0, tdsByClients: 0, out: 0, outPaid: 0, outDue: 0, gstIn: 0, tdsDeducted: 0, ptDeducted: 0, byCategory: {} }]),
  );
  for (const inv of invoices) {
    const f = map.get(monthKey(inv.date));
    if (!f || inv.currency !== 'INR') continue;
    const t = computeTotals(inv, company, clientById(inv.clientId));
    f.in += t.total;
    f.inTaxable += t.subtotal;
    f.gstOut += t.tax;
    f.tdsByClients += t.tds;
  }
  for (const p of payments) {
    const f = map.get(monthKey(p.date));
    if (!f) continue;
    f.out += p.amount;
    if (p.status === 'paid') f.outPaid += p.amount;
    else f.outDue += p.amount;
    f.gstIn += p.gst;
    f.tdsDeducted += p.tds;
    f.ptDeducted += p.pt ?? 0;
    f.byCategory[p.category] = (f.byCategory[p.category] ?? 0) + p.amount;
  }
  return map;
}
