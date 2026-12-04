import type { Payee, PayeeKind, Payment, PaymentCategory, PaymentMode } from './types';

export const CATEGORIES: { key: PaymentCategory; label: string; short: string }[] = [
  { key: 'salary', label: 'Salary', short: 'Salary' },
  { key: 'consultant', label: 'Consultant fees', short: 'Consultants' },
  { key: 'product', label: 'Product purchases', short: 'Products' },
  { key: 'service', label: 'Services', short: 'Services' },
  { key: 'rent', label: 'Rent', short: 'Rent' },
  { key: 'welfare', label: 'Employee welfare', short: 'Welfare' },
  { key: 'travel', label: 'Travel reimbursement', short: 'Travel' },
  { key: 'misc', label: 'Miscellaneous', short: 'Misc' },
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])) as Record<PaymentCategory, string>;

/** Only owners see these: what each person is paid. */
export const PRIVATE_CATEGORIES: PaymentCategory[] = ['salary', 'consultant'];
export const PRIVATE_KINDS: PayeeKind[] = ['employee', 'consultant'];

export const KINDS: { key: PayeeKind; label: string; plural: string; category: PaymentCategory; tds: [number, string] }[] = [
  { key: 'employee', label: 'Employee (salary)', plural: 'Employees', category: 'salary', tds: [0, '192'] },
  { key: 'consultant', label: 'Consultant', plural: 'Consultants', category: 'consultant', tds: [10, '194J'] },
  { key: 'vendor', label: 'Vendor (products / services)', plural: 'Vendors', category: 'service', tds: [0, ''] },
  { key: 'landlord', label: 'Landlord', plural: 'Landlord', category: 'rent', tds: [10, '194-I'] },
  { key: 'other', label: 'Other', plural: 'Others', category: 'misc', tds: [0, ''] },
];
export const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.key, k.label])) as Record<PayeeKind, string>;

export const MODES: { key: PaymentMode; label: string }[] = [
  { key: 'bank', label: 'Bank transfer' },
  { key: 'upi', label: 'UPI' },
  { key: 'card', label: 'Card' },
  { key: 'cash', label: 'Cash' },
  { key: 'cheque', label: 'Cheque' },
];

/** Payments that should come with the payee's invoice. Salaries never do; claims and petty cash may not. */
export const INVOICE_CATEGORIES: PaymentCategory[] = ['consultant', 'product', 'service', 'rent'];
/** Payments with no invoice field at all. */
export const NO_INVOICE_CATEGORIES: PaymentCategory[] = ['salary'];
export const needsInvoice = (p: Pick<Payment, 'category' | 'billNo'>) => INVOICE_CATEGORIES.includes(p.category) && !p.billNo?.trim();

/** Professional tax kept back from each month's salary, in ₹. */
export const DEFAULT_PROF_TAX = 200;

/** What actually leaves the bank: amount − TDS − professional tax. */
export const netPaid = (p: Pick<Payment, 'amount' | 'tds' | 'pt'>) => Math.round((p.amount - p.tds - (p.pt ?? 0)) * 100) / 100;

/**
 * What is kept back from one month's pay. Employees: professional tax (₹200), no TDS
 * unless one is set. Consultants: TDS at their rate (10% under 194J).
 */
export function deductionsFor(payee: Payee, amount: number): { tds: number; pt: number } {
  const tds = Math.round((amount * (payee.tdsRate || 0)) / 100);
  const pt = payee.kind === 'employee' ? Math.min(amount, payee.profTax ?? DEFAULT_PROF_TAX) : 0;
  return { tds, pt };
}

/** The monthly amount that reaches the person's account. */
export const takeHome = (payee: Payee) => {
  const d = deductionsFor(payee, payee.monthlyAmount);
  return payee.monthlyAmount - d.tds - d.pt;
};

/** Professional tax for a month is due to the state by the 20th of the next month. */
export function ptDueDate(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 20).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export const payeeName = (p: Payment, payees: Payee[]) => payees.find((x) => x.id === p.payeeId)?.name ?? p.payeeName ?? '—';

/** TDS deducted in a month is due to the government by the 7th of the next month. */
export function tdsDueDate(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m, 7);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
