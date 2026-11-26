import { computeTotals, fyCode, isValidGstin, stateFromGstin } from './gst';
import { parseAmount, parseDate } from './importXlsx';
import { CURRENCIES, type Client, type Company, type Currency, type Invoice } from './types';

/** What the Worker's /api/extract returns for one past invoice file. */
export interface Extracted {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string | null;
  title: string | null;
  client: { billingName: string | null; shortName: string | null; address: string | null; gstin: string | null; email: string | null } | null;
  items: { description: string; hsn: string | null; quantity: number | null; rate: number | null; amount: number | null }[] | null;
  taxableValue: number | null;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  taxTotal: number | null;
  taxRate: number | null;
  total: number | null;
}

export interface FileDraft {
  file: string;
  status: 'ready' | 'duplicate' | 'error';
  errors: string[];
  warnings: string[];
  invoice?: Invoice;
  client?: Client;
  /** True when the client does not exist yet and will be created. */
  newClient: boolean;
  /** An existing client that gets the address or GSTIN it was missing. */
  clientUpdate?: Client;
  total: number;
  number: string;
  date: string;
}

const STANDARD_RATES = [0, 5, 12, 18, 28, 40, 3, 0.25, 1.5];
const round2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const id = (p: string) => `${p}-${crypto.randomUUID()}`;
const num = (v: unknown) => (typeof v === 'number' ? v : parseAmount(v as string | null));

export async function extractFile(file: File): Promise<Extracted> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch('/api/extract', { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.');
  }
  const body = (await res.json().catch(() => null)) as { data?: Extracted; error?: string } | null;
  if (!res.ok || !body?.data) throw new Error(body?.error ?? 'Could not read this file.');
  return body.data;
}

/**
 * Turns extracted fields into an invoice (and client) the app understands.
 * `pending` holds clients and numbers already planned in this batch.
 */
export function draftFromExtract(
  file: string,
  x: Extracted,
  existing: { invoices: Invoice[]; clients: Client[] },
  company: Company,
  pending: { clients: Client[]; numbers: Set<string> },
): FileDraft {
  const errors: string[] = [];
  const warnings: string[] = [];

  const number = (x.invoiceNumber ?? '').trim();
  if (!number) errors.push('No invoice number found.');
  const date = parseDate(x.invoiceDate ?? '');
  if (!date) errors.push('No invoice date found.');

  const cur = (x.currency ?? 'INR').trim().toUpperCase().replace('₹', 'INR').replace('$', 'USD');
  const currency: Currency = (CURRENCIES as string[]).includes(cur) ? (cur as Currency) : 'INR';

  // Line items
  const items = (x.items ?? [])
    .map((it) => {
      const qty = num(it.quantity);
      const rate = num(it.rate);
      const amount = num(it.amount);
      const quantity = qty && qty > 0 ? qty : 1;
      const r = rate && rate > 0 ? rate : amount && amount > 0 ? round2(amount / quantity) : 0;
      return { id: id('l'), description: (it.description ?? '').trim() || 'Services', hsn: (it.hsn ?? '').trim() || company.defaultHsn, quantity, rate: r };
    })
    .filter((it) => it.rate > 0);
  const taxableX = num(x.taxableValue);
  if (!items.length && taxableX && taxableX > 0) {
    items.push({ id: id('l'), description: (x.title ?? '').trim() || 'Services', hsn: company.defaultHsn, quantity: 1, rate: taxableX });
  }
  if (!items.length) errors.push('No line items or amount found.');
  const subtotal = round2(items.reduce((s, it) => s + it.quantity * it.rate, 0));
  if (taxableX && Math.abs(taxableX - subtotal) > 1) warnings.push(`Line items add up to ${subtotal.toFixed(2)}, the invoice says ${taxableX.toFixed(2)}.`);

  const cg = num(x.cgst) ?? 0;
  const sg = num(x.sgst) ?? 0;
  const ig = num(x.igst) ?? 0;
  const split = round2(cg + sg + ig);
  const gst = split > 0 ? split : round2(num(x.taxTotal) ?? ((num(x.taxRate) ?? 0) * subtotal) / 100);
  let taxRate = 0;
  if (currency === 'INR' && subtotal > 0) {
    const raw = (gst / subtotal) * 100;
    const snap = STANDARD_RATES.find((r) => Math.abs(raw - r) < 0.15);
    taxRate = snap ?? round2(raw);
    if (snap === undefined) warnings.push(`GST works out to ${taxRate}%, which is not a standard rate.`);
  }

  // Client: the full legal name and address from Bill To; a short name for the register.
  const billingName = (x.client?.billingName ?? '').trim().replace(/[,\s]+$/, '');
  const shortName = (x.client?.shortName ?? '').trim() || billingName;
  const gstinRaw = (x.client?.gstin ?? '').trim().toUpperCase().replace(/\s/g, '');
  const gstin = isValidGstin(gstinRaw) ? gstinRaw : '';
  if (gstinRaw && !gstin) warnings.push(`GSTIN "${gstinRaw}" is not valid; left blank.`);
  if (gstin === company.gstin.toUpperCase() || /latch\s*infinity/i.test(billingName)) {
    errors.push('Could not tell the client apart from Latch Infinity on this invoice.');
  }
  if (!billingName && !gstin) errors.push('No client name found.');
  const address = (x.client?.address ?? '').trim().replace(/^[,\s]+/, '');
  if (!address) warnings.push('No client address found; add it in Clients.');
  const email = (x.client?.email ?? '').trim();

  const all = [...existing.clients, ...pending.clients];
  let client =
    (gstin && all.find((c) => c.gstin.toUpperCase() === gstin)) ||
    (billingName && all.find((c) => norm(c.billingName) === norm(billingName) || norm(c.name) === norm(billingName))) ||
    (shortName && all.find((c) => norm(c.name) === norm(shortName))) ||
    undefined;
  let newClient = false;
  let clientUpdate: Client | undefined;
  if (!client && (billingName || gstin)) {
    let stateCode = stateFromGstin(gstin);
    if (!stateCode && currency !== 'INR') stateCode = '96';
    if (!stateCode && ig > 0) {
      stateCode = '97';
      warnings.push('IGST charged but no GSTIN; state set to "Other territory". Fix it in Clients.');
    }
    client = { id: id('c'), name: shortName || gstin, billingName: billingName || gstin, address, gstin, stateCode: stateCode || company.stateCode, email };
    newClient = true;
  } else if (client && existing.clients.includes(client)) {
    // A client first seen in a register has only its short name: give it the proper Bill To details.
    const shortOnly = !client.billingName || norm(client.billingName) === norm(client.name);
    const better = {
      billingName: shortOnly && billingName ? billingName : client.billingName,
      address: client.address || address,
      gstin: client.gstin || gstin,
      email: client.email || email,
    };
    if (better.billingName !== client.billingName || better.address !== client.address || better.gstin !== client.gstin || better.email !== client.email) {
      clientUpdate = { ...client, ...better, stateCode: client.gstin ? client.stateCode : stateFromGstin(better.gstin) || client.stateCode };
      client = clientUpdate;
    }
  }

  // Duplicates
  const key = number.toUpperCase();
  let status: FileDraft['status'] = errors.length ? 'error' : 'ready';
  if (number && existing.invoices.some((i) => i.number.trim().toUpperCase() === key)) status = 'duplicate';
  else if (number && pending.numbers.has(key)) {
    status = 'duplicate';
    warnings.push('Another uploaded file has the same invoice number.');
  }

  const seqMatch = number.match(/(\d+)\s*$/);
  if (date && /^\d{4}/.test(number) && number.slice(0, 4) !== fyCode(date)) warnings.push(`Number starts with ${number.slice(0, 4)} but the date falls in FY ${fyCode(date)}.`);

  const title = (x.title ?? '').trim() || items[0]?.description || 'Imported invoice';
  const invoice: Invoice | undefined =
    client && date && number && items.length
      ? {
          id: id('i'),
          seq: seqMatch ? parseInt(seqMatch[1].slice(-6), 10) : 0,
          number,
          date,
          clientId: client.id,
          title,
          currency,
          items,
          taxRate,
          tdsRate: company.defaultTdsRate,
          notes: '',
          createdAt: new Date().toISOString(),
          source: 'file',
          importedFrom: file,
        }
      : undefined;

  let total = round2(subtotal + gst);
  if (invoice && client) {
    const t = computeTotals(invoice, company, client);
    total = t.total;
    const totalX = num(x.total);
    if (totalX && Math.abs(totalX - t.total) > 1) warnings.push(`Invoice total ${totalX.toFixed(2)}, app calculates ${t.total.toFixed(2)}.`);
    if (ig > 0 && t.mode === 'intra') warnings.push('Invoice shows IGST, but this client is in Karnataka (CGST + SGST).');
    if ((cg > 0 || sg > 0) && t.mode === 'inter') warnings.push('Invoice shows CGST + SGST, but this client is outside Karnataka (IGST).');
  }

  if (status === 'ready') {
    pending.numbers.add(key);
    if (newClient && client) pending.clients.push(client);
  }
  return { file, status, errors, warnings, invoice: status === 'ready' ? invoice : undefined, client, newClient, clientUpdate, total, number, date };
}
