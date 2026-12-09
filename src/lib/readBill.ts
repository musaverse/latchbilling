import { isValidGstin } from './gst';
import { parseAmount, parseDate } from './importXlsx';
import { KINDS, PRIVATE_CATEGORIES } from './payments';
import { inr, shortDate, uid } from './format';
import { CURRENCIES, type Company, type Currency, type Payee, type PayeeKind, type Payment, type PaymentCategory, type PaymentMode } from './types';

/** What the Worker's /api/extract-bill returns for one bill. */
export interface ExtractedBill {
  documentType: string | null;
  vendor: {
    name: string | null;
    gstin: string | null;
    pan: string | null;
    country: string | null;
    email: string | null;
    phone: string | null;
    bankName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
  } | null;
  buyer: { name: string | null; gstin: string | null } | null;
  billNumber: string | null;
  billDate: string | null;
  dueDate: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  currency: string | null;
  items: { description: string; hsn: string | null; amount: number | null }[] | null;
  taxableValue: number | null;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  taxRate: number | null;
  reverseCharge: boolean | null;
  total: number | null;
  paid: boolean | null;
  paidDate: string | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  category: PaymentCategory | null;
  summary: string | null;
}

export interface BillNote {
  tone: 'ok' | 'warn';
  text: string;
}

export interface BillDraft {
  /** Fields to put into the payment form. */
  patch: Partial<Payment>;
  /** The saved payee this bill is from, if one matches. */
  payee?: Payee;
  /** A payee made from the bill when none matches; saved only if the person keeps the tick. */
  newPayee?: Payee;
  notes: BillNote[];
  /** One line saying what was read, for the top of the form. */
  headline: string;
}

export const BILL_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.docx';

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (typeof v === 'number' ? v : parseAmount((v as string | null) ?? null)) ?? 0;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
/** Models sometimes answer "true" / "yes" as text. */
const yes = (v: unknown) => v === true || (typeof v === 'string' && /^(true|yes|paid)$/i.test(v.trim()));
const BILL_CATEGORIES: PaymentCategory[] = ['product', 'service', 'rent', 'consultant', 'welfare', 'travel', 'misc'];
/** Company names without the legal suffix, so "SFJ Business Solutions Pvt. Ltd." finds "SFJ Business Solutions". */
const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(private|pvt|limited|ltd|llp|inc|pbc|llc|corp|corporation|co|company|the|fy\s*\d{2}-\d{2})\b\.?/g, '')
    .replace(/[^a-z0-9]/g, '');

/** Draws the first page of a PDF as a JPEG, so scanned bills (no text inside) can still be read. */
async function pdfFirstPage(file: File): Promise<Blob | null> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1600 / base.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    void doc.destroy();
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85));
  } catch {
    return null;
  }
}

/**
 * Whether a PDF carries real text (it names fonts). Scans are only pictures, so they have none.
 * Unsure (fonts hidden in compressed object streams) counts as no text, so the picture is sent.
 */
async function pdfHasText(file: File): Promise<boolean> {
  try {
    const head = new TextDecoder('latin1').decode(new Uint8Array(await file.arrayBuffer()));
    return /\/Font\b/.test(head);
  } catch {
    return false;
  }
}

async function postBill(file: File, page: Blob | null): Promise<{ ok: boolean; status: number; data?: ExtractedBill; error?: string }> {
  const form = new FormData();
  form.append('file', file);
  if (page) form.append('page', page, 'page-1.jpg');
  let res: Response;
  try {
    res = await fetch('/api/extract-bill', { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.');
  }
  const body = (await res.json().catch(() => null)) as { data?: ExtractedBill; error?: string } | null;
  return { ok: res.ok && !!body?.data, status: res.status, data: body?.data, error: body?.error };
}

export interface MarketRate {
  rate: number;
  /** The day the rate is from (the last working day on or before the one asked). */
  date: string;
  source: string;
}

/** ₹ per unit of `from` on `date`, from the Worker (European Central Bank reference rates). */
export async function marketRate(from: Currency, date: string): Promise<MarketRate> {
  let res: Response;
  try {
    res = await fetch(`/api/fx?from=${from}&date=${encodeURIComponent(date)}`, { credentials: 'same-origin' });
  } catch {
    throw new Error('Could not reach the server. Type the rate in.');
  }
  const body = (await res.json().catch(() => null)) as (MarketRate & { error?: string }) | null;
  if (!res.ok || !body?.rate) throw new Error(body?.error ?? 'Could not get the market rate. Type the rate in.');
  return { rate: body.rate, date: body.date, source: body.source };
}

/** Starts downloading pdf.js early (e.g. when the upload box is clicked), so a scanned bill is drawn sooner. */
export function preloadPdfReader(): void {
  void import('pdfjs-dist/legacy/build/pdf.mjs').catch(() => undefined);
}

export async function readBill(file: File): Promise<ExtractedBill> {
  const isPdf = /\.pdf$/i.test(file.name);
  // A PDF with real text is read from its text alone: much faster than drawing and sending a picture.
  const withText = isPdf && (await pdfHasText(file));
  let page = isPdf && !withText ? await pdfFirstPage(file) : null;
  let r = await postBill(file, page);
  // If the text was not enough, try once more with a picture of the page.
  if (!r.ok && withText && r.status === 422) {
    page = await pdfFirstPage(file);
    if (page) r = await postBill(file, page);
  }
  if (!r.ok || !r.data) throw new Error(r.error ?? 'Could not read this bill.');
  return r.data;
}

/**
 * A date from the model's answer, also when it is wrapped in other words:
 * "December 2, 2026", "Date of issue: 02 Dec 2026", "1-Dec-26", "02/12/2026" (day first).
 */
export function findDate(s: string): string {
  if (!s) return '';
  const whole = parseDate(s);
  if (whole) return whole;
  const patterns = [
    /\d{4}-\d{1,2}-\d{1,2}/,
    /\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/,
    /\d{1,2}(?:st|nd|rd|th)?[\s\-/.,]+[A-Za-z]{3,9}[\s\-/.,]+\d{2,4}/,
    /[A-Za-z]{3,9}[\s\-/.]+\d{1,2}(?:st|nd|rd|th)?,?[\s\-/.]+\d{2,4}/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    const d = m ? parseDate(m[0]) : '';
    if (d) return d;
  }
  return '';
}

function modeFrom(method: string): PaymentMode {
  if (/visa|master|amex|rupay|card|diners/i.test(method)) return 'card';
  if (/upi|gpay|phonepe|paytm|bhim/i.test(method)) return 'upi';
  if (/cheque|check/i.test(method)) return 'cheque';
  if (/cash/i.test(method)) return 'cash';
  return 'bank';
}

const KIND_FOR: Record<PaymentCategory, PayeeKind> = {
  salary: 'employee',
  consultant: 'consultant',
  rent: 'landlord',
  product: 'vendor',
  service: 'vendor',
  welfare: 'vendor',
  travel: 'vendor',
  misc: 'other',
};

/**
 * Turns what was read into payment fields, finds the payee (GSTIN, then PAN, then name),
 * and lists what the person should check before saving.
 */
export function draftFromBill(
  x: ExtractedBill,
  ctx: { payees: Payee[]; payments: Payment[]; company: Company; owner: boolean; editingId?: string },
): BillDraft {
  const items = Array.isArray(x.items) ? x.items.filter((it) => it && typeof it === 'object') : [];
  const notes: BillNote[] = [];
  const warn = (text: string) => notes.push({ tone: 'warn', text });
  const ok = (text: string) => notes.push({ tone: 'ok', text });

  // Who sent it
  const vendorName = str(x.vendor?.name).replace(/\s+FY\s*\d{2}-\d{2}$/i, '');
  const gstinText = str(x.vendor?.gstin).toUpperCase().replace(/\s/g, '');
  const gstinRaw = gstinText.match(/\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]/)?.[0] ?? gstinText;
  const gstin = isValidGstin(gstinRaw) ? gstinRaw : '';
  const panRaw = str(x.vendor?.pan).toUpperCase().replace(/\s/g, '');
  const pan = /^[A-Z]{5}\d{4}[A-Z]$/.test(panRaw) ? panRaw : gstin ? gstin.slice(2, 12) : '';
  const country = str(x.vendor?.country);
  const foreign = !gstin && (!!country && !/india/i.test(country));

  const active = ctx.payees.filter((p) => p.active);
  const payee =
    (gstin && active.find((p) => p.gstin.toUpperCase() === gstin)) ||
    (pan && active.find((p) => p.pan.toUpperCase() === pan)) ||
    (vendorName && active.find((p) => normName(p.name) === normName(vendorName))) ||
    undefined;

  // What for
  const cat = str(x.category).toLowerCase() as PaymentCategory;
  let category: PaymentCategory = BILL_CATEGORIES.includes(cat) ? cat : 'service';
  // A saved landlord's bills are rent and a consultant's are fees, whatever the bill looks like.
  if (payee?.kind === 'landlord') category = 'rent';
  if (payee?.kind === 'consultant') category = 'consultant';
  if (!ctx.owner && PRIVATE_CATEGORIES.includes(category)) category = 'service';

  // Money
  const cur = str(x.currency).toUpperCase().replace(/^(₹|RS\.?|INR)$/, 'INR').replace(/^\$$/, 'USD').replace(/^€$/, 'EUR').replace(/^£$/, 'GBP');
  const currency: Currency = (CURRENCIES as string[]).includes(cur) ? (cur as Currency) : 'INR';
  const cg = num(x.cgst);
  const sg = num(x.sgst);
  const ig = num(x.igst);
  const reverse = yes(x.reverseCharge);
  const gst = reverse ? 0 : round2(cg + sg + ig);
  const taxable = num(x.taxableValue) || round2(items.reduce((s, it) => s + num(it.amount), 0));
  let total = num(x.total);
  if (!total && taxable) total = round2(taxable + gst);
  if (taxable && total && Math.abs(taxable + gst - total) > 1 && !reverse) {
    warn(`Taxable value ${inr(taxable)} + GST ${inr(gst)} does not add up to the total ${inr(total)}. Check the amounts.`);
  }
  const inINR = currency === 'INR';
  if (!inINR) ok(`Bill in ${currency} ${total.toFixed(2)}: converted to rupees at the market rate. If your bank or card statement shows a different rupee amount, type that in Amount (₹).`);

  // TDS on the value before GST, at the payee's rate (or the usual rate for that kind of payee).
  const kind: PayeeKind = payee?.kind ?? KIND_FOR[category];
  const kindInfo = KINDS.find((k) => k.key === kind)!;
  const tdsRate = foreign ? 0 : payee ? payee.tdsRate : kindInfo.tds[0];
  const tdsSection = payee ? payee.tdsSection : kindInfo.tds[1];
  const base = taxable || total - gst;
  const tds = inINR && tdsRate ? Math.round((base * tdsRate) / 100) : 0;
  if (tds) warn(`TDS of ${tdsRate}%${tdsSection ? ` (${tdsSection})` : ''} on ${inr(base)} = ${inr(tds)} is kept back. Change it if this bill is below the TDS limit or your CA says otherwise.`);

  // Dates and status
  // The payment is dated with the invoice date; the paid or due date only when there is none.
  const billDate = findDate(str(x.billDate));
  const paidDate = findDate(str(x.paidDate));
  const paid = yes(x.paid) || !!paidDate;
  const date = billDate || paidDate || findDate(str(x.dueDate)) || '';
  const forMonth = (findDate(str(x.periodFrom)) || billDate || date).slice(0, 7);
  if (!billDate) warn(date ? `No invoice date found; using ${shortDate(date)} from the bill. Check the date.` : 'No date found on the bill. Fill in the date.');

  const billNo = str(x.billNumber);
  if (!billNo) warn('No invoice number found on the bill.');

  // Already recorded?
  if (billNo) {
    const twin = ctx.payments.find(
      (p) =>
        p.id !== ctx.editingId &&
        p.billNo?.trim().toUpperCase() === billNo.toUpperCase() &&
        ((payee && p.payeeId === payee.id) || normName(p.payeeName) === normName(vendorName)),
    );
    if (twin) warn(`Invoice ${billNo} from this payee is already recorded (${shortDate(twin.date)}). Make sure this is not a duplicate.`);
  }

  // Billed to us? GST input credit needs our GSTIN on the bill.
  // Receipts may print "IN GST 29AAFCL7230F1ZI": keep just the GSTIN.
  const buyerRaw = str(x.buyer?.gstin).toUpperCase().replace(/\s/g, '');
  const buyerGstin = buyerRaw.match(/\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]/)?.[0] ?? buyerRaw;
  const buyerName = str(x.buyer?.name);
  const ours = ctx.company.gstin.toUpperCase();
  if (buyerGstin && buyerGstin !== ours) warn(`The bill shows GSTIN ${buyerGstin} for the buyer, not Latch's ${ours}. GST input credit needs Latch's GSTIN.`);
  else if (!buyerGstin && buyerName && !/latch/i.test(buyerName)) warn(`The bill is addressed to "${buyerName}", not Latch Infinity.`);
  else if (!buyerGstin && gst > 0) warn("Latch's GSTIN is not on this bill, so its GST may not count as input credit.");
  else if (buyerGstin === ours && gst > 0) ok(`Billed to Latch's GSTIN: ${inr(gst)} GST can be claimed as input credit.`);

  if (paid) ok(`Already paid${paidDate ? ` on ${shortDate(paidDate)}` : ''}${x.paymentMethod ? ` by ${str(x.paymentMethod)}` : ''}.`);
  else ok('Not paid yet: saved as "Still to pay".');

  // A new payee from the bill's details, when there is no match.
  let newPayee: Payee | undefined;
  if (!payee && vendorName) {
    const allowedKind: PayeeKind = !ctx.owner && (kind === 'employee' || kind === 'consultant') ? 'vendor' : kind;
    const ifsc = str(x.vendor?.ifsc).toUpperCase().match(/[A-Z]{4}0[A-Z0-9]{6}/)?.[0] ?? '';
    newPayee = {
      id: uid(),
      kind: allowedKind,
      name: vendorName,
      role: x.summary ? str(x.summary).split(/[,.]/)[0].slice(0, 40) : '',
      pan,
      gstin,
      email: str(x.vendor?.email),
      phone: str(x.vendor?.phone),
      monthlyAmount: 0,
      tdsRate,
      tdsSection,
      bankName: str(x.vendor?.bankName).replace(/\s*CC\s*A\/c.*$/i, ''),
      accountNumber: str(x.vendor?.accountNumber).replace(/\s/g, ''),
      ifsc,
      since: billDate,
      active: true,
    };
  }

  const description =
    str(x.summary) ||
    items
      .map((it) => str(it.description))
      .filter(Boolean)
      .join(', ')
      .slice(0, 120);

  const patch: Partial<Payment> = {
    category,
    payeeId: payee?.id ?? '',
    payeeName: payee?.name ?? vendorName,
    description,
    billNo: billNo || undefined,
    status: paid ? 'paid' : 'due',
    ...(date ? { date } : {}),
    ...(forMonth ? { forMonth } : {}),
    ...(inINR
      ? { amount: total, gst, tds, currency: undefined, foreignAmount: undefined, fxRate: undefined }
      : { currency, foreignAmount: total, fxRate: undefined, amount: 0, gst: 0, tds: 0 }),
    pt: 0,
    ...(paid ? { mode: modeFrom(str(x.paymentMethod)), reference: str(x.paymentReference) } : {}),
  };

  const headline = [vendorName || 'Unknown sender', billNo && `invoice ${billNo}`, inINR && total ? inr(total) : total ? `${currency} ${total}` : '']
    .filter(Boolean)
    .join(' · ');

  return { patch, payee, newPayee, notes, headline };
}
