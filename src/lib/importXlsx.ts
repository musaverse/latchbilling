import { computeTotals, fyCode, isValidGstin, stateFromGstin } from './gst';
import { CURRENCIES, type Client, type Company, type Currency, type Invoice } from './types';

/**
 * Reads past invoice registers (LI_<Mon>_<Year>.xlsx and similar) and turns each
 * row into an invoice the app understands. Nothing is saved here: the result is a
 * plan the person reviews first.
 */

type Field =
  | 'number'
  | 'date'
  | 'client'
  | 'gstin'
  | 'title'
  | 'currency'
  | 'total'
  | 'taxable'
  | 'gst'
  | 'cgst'
  | 'sgst'
  | 'igst'
  | 'tds'
  | 'year'
  | 'month'
  | 'shortName'
  | 'billingName'
  | 'address'
  | 'email'
  | 'afterTds';

/** Header names we recognise, lower-case with spaces and punctuation removed. */
const SYNONYMS: Record<Field, string[]> = {
  number: ['invoicenumber', 'invoiceno', 'invno', 'invoicenum', 'invoice', 'billno', 'billnumber', 'invoiceid'],
  date: ['invoicedate', 'date', 'billdate', 'dateofinvoice', 'invdate'],
  client: ['client', 'clientname', 'customer', 'customername', 'party', 'partyname', 'company', 'name'],
  shortName: ['shortname', 'short', 'clientshortname', 'alias', 'nickname'],
  billingName: ['billingname', 'billto', 'billedto', 'legalname', 'clientlegalname', 'companyname', 'billtoname'],
  address: ['address', 'billingaddress', 'clientaddress', 'billtoaddress'],
  email: ['email', 'emailid', 'emailaddress', 'mail', 'clientemail'],
  afterTds: ['aftertds', 'amountaftertds', 'netaftertds', 'receivable', 'netreceivable'],
  gstin: ['gstin', 'gstno', 'gstnumber', 'clientgstin', 'gstinuin', 'customergstin', 'gstinno'],
  title: ['invoicename', 'description', 'particulars', 'service', 'services', 'item', 'items', 'details', 'invoicetitle', 'work'],
  currency: ['currency', 'curr', 'ccy'],
  total: ['invoiceamount', 'total', 'totalamount', 'grandtotal', 'amount', 'invoicevalue', 'grossamount', 'amountinclgst', 'totalinvoicevalue', 'totalvalue'],
  taxable: ['taxablevalue', 'taxableamount', 'originalcurrency', 'basicamount', 'amountbeforegst', 'subtotal', 'netamount', 'basevalue', 'value', 'taxable'],
  gst: ['gst', 'gstamount', 'tax', 'totalgst', 'taxamount', 'totaltax'],
  cgst: ['cgst', 'cgstamount'],
  sgst: ['sgst', 'sgstamount', 'utgst'],
  igst: ['igst', 'igstamount'],
  tds: ['tds', 'tdsamount', 'tdsdeducted'],
  year: ['year'],
  month: ['month'],
};

const STANDARD_RATES = [0, 5, 12, 18, 28, 40, 3, 0.25, 1.5];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const norm = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

function matchHeader(h: string): Field | null {
  const n = norm(h);
  if (!n) return null;
  for (const f of Object.keys(SYNONYMS) as Field[]) if (SYNONYMS[f].includes(n)) return f;
  if (n.includes('cgst')) return 'cgst';
  if (n.includes('sgst') || n.includes('utgst')) return 'sgst';
  if (n.includes('igst')) return 'igst';
  if (n.includes('gstin')) return 'gstin';
  if (n.includes('after') && n.includes('tds')) return 'afterTds';
  if (n.includes('tds')) return 'tds';
  if (n.includes('invoice') && (n.includes('no') || n.includes('number'))) return 'number';
  if (n.includes('taxable')) return 'taxable';
  return null;
}

export type RowStatus = 'ready' | 'duplicate' | 'error';

export interface ImportRow {
  key: string;
  file: string;
  sheet: string;
  /** Row number as Excel shows it. */
  row: number;
  status: RowStatus;
  errors: string[];
  warnings: string[];
  number: string;
  date: string;
  clientName: string;
  newClient: boolean;
  invoice?: Invoice;
  taxable: number;
  gst: number;
  total: number;
  currency: Currency;
}

export interface ImportPlan {
  rows: ImportRow[];
  /** Clients that do not exist yet and are needed by ready rows. */
  newClients: Client[];
  /** Existing clients that get a better name, address, GSTIN or email from the sheet. */
  clientUpdates: Client[];
  /** Sheets that had no recognisable invoice table. */
  skippedSheets: string[];
  /** Columns that were found, per sheet, for the "how we read it" note. */
  columns: { file: string; sheet: string; found: Field[] }[];
}

type Cell = string | number | boolean | Date | null;

export async function readWorkbooks(files: File[]): Promise<{ file: string; sheet: string; rows: Cell[][] }[]> {
  const XLSX = await import('xlsx');
  const out: { file: string; sheet: string; rows: Cell[][] }[] = [];
  for (const file of files) {
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false, dense: true });
    for (const name of book.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<Cell[]>(book.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
      out.push({ file: file.name, sheet: name, rows });
    }
  }
  return out;
}

function serialToIso(serial: number): string {
  // Excel's day 1 is 1900-01-01, with the 1900 leap-year bug: serial 60 does not exist.
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return d.toISOString().slice(0, 10);
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function validIso(y: number, m: number, d: number): string {
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return '';
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return '';
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Excel serials, 2026-11-07, 07/11/2026 (day first, as in India), 07 Nov 2026, Nov 7, 2026. */
export function parseDate(v: Cell): string {
  if (v == null || v === '') return '';
  if (v instanceof Date) return validIso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialToIso(v) : '';
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return validIso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]+([a-z]+)[\s\-/.,]+(\d{2,4})$/i);
  if (m) return validIso(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = s.match(/^([a-z]+)[\s\-/.]+(\d{1,2})(?:st|nd|rd|th)?,?[\s\-/.]+(\d{2,4})$/i);
  if (m) return validIso(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  return '';
}

export function parseAmount(v: Cell): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (!s || /^(na|n\/a|nil|-|—)$/i.test(s)) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const digits = s.replace(/[^0-9.]/g, '');
  if (!digits || digits === '.') return null;
  const n = Number(digits);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

function parseCurrency(v: Cell): Currency | null {
  const s = String(v ?? '')
    .trim()
    .toUpperCase();
  if (!s || s === 'INR' || s === 'RS' || s === 'RS.' || s === '₹' || s === 'RUPEES') return 'INR';
  if (s === '$' || s === 'US$' || s === 'USD') return 'USD';
  if (s === '€' || s === 'EUR' || s === 'EURO') return 'EUR';
  if (s === '£' || s === 'GBP') return 'GBP';
  if (s === 'AED' || s === 'DHS') return 'AED';
  if (s === 'SGD' || s === 'S$') return 'SGD';
  return (CURRENCIES as string[]).includes(s) ? (s as Currency) : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function snapRate(rate: number): { rate: number; exact: boolean } {
  for (const r of STANDARD_RATES) if (Math.abs(rate - r) < 0.15) return { rate: r, exact: true };
  return { rate: round2(rate), exact: false };
}

function newId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function planImport(
  sheets: { file: string; sheet: string; rows: Cell[][] }[],
  existing: { invoices: Invoice[]; clients: Client[] },
  company: Company,
): ImportPlan {
  const rows: ImportRow[] = [];
  const skippedSheets: string[] = [];
  const columns: ImportPlan['columns'] = [];
  const usedNumbers = new Set(existing.invoices.map((i) => i.number.trim().toUpperCase()));
  const seenInFile = new Set<string>();
  const newClients = new Map<string, Client>();
  const clientUpdates = new Map<string, Client>();
  const byGstin = new Map(existing.clients.filter((c) => c.gstin).map((c) => [c.gstin.toUpperCase(), c]));
  const byName = new Map<string, Client>();
  for (const c of existing.clients) {
    byName.set(norm(c.name), c);
    if (c.billingName) byName.set(norm(c.billingName), c);
  }

  for (const { file, sheet, rows: grid } of sheets) {
    // Find the header row: the one in the first 25 rows that names the most known columns.
    let headerAt = -1;
    let map: Partial<Record<Field, number>> = {};
    for (let r = 0; r < Math.min(grid.length, 25); r++) {
      const m: Partial<Record<Field, number>> = {};
      (grid[r] ?? []).forEach((cell, c) => {
        const f = typeof cell === 'string' ? matchHeader(cell) : null;
        if (f && m[f] === undefined) m[f] = c;
      });
      const score = Object.keys(m).length;
      if (m.number !== undefined && (m.total !== undefined || m.taxable !== undefined) && score > Object.keys(map).length) {
        headerAt = r;
        map = m;
      }
    }
    if (headerAt === -1) {
      skippedSheets.push(`${file} › ${sheet}`);
      continue;
    }
    columns.push({ file, sheet, found: Object.keys(map) as Field[] });
    const get = (row: Cell[], f: Field): Cell => (map[f] === undefined ? null : (row[map[f]!] ?? null));

    for (let r = headerAt + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const numberRaw = get(row, 'number');
      const number = String(numberRaw ?? '').trim();
      if (!number || /total/i.test(number)) continue;
      if (row.some((c) => typeof c === 'string' && /^\s*(grand\s*)?total\s*$/i.test(c)) && !/\d/.test(number)) continue;

      const errors: string[] = [];
      const warnings: string[] = [];

      // Date
      let date = parseDate(get(row, 'date'));
      if (!date) {
        const y = parseAmount(get(row, 'year'));
        const mName = String(get(row, 'month') ?? '').slice(0, 3).toLowerCase();
        const mNum = MONTHS.indexOf(mName) + 1 || parseAmount(get(row, 'month')) || 0;
        if (y && mNum) {
          date = validIso(y, mNum, 1);
          if (date) warnings.push('No invoice date; used the 1st of the month.');
        }
      }
      if (!date) errors.push('Invoice date is missing or not readable.');

      // Currency
      const currency = parseCurrency(get(row, 'currency')) ?? 'INR';
      if (get(row, 'currency') && !parseCurrency(get(row, 'currency'))) warnings.push(`Unknown currency "${get(row, 'currency')}"; used INR.`);

      // Amounts
      const totalX = parseAmount(get(row, 'total'));
      const cg = parseAmount(get(row, 'cgst')) ?? 0;
      const sg = parseAmount(get(row, 'sgst')) ?? 0;
      const ig = parseAmount(get(row, 'igst')) ?? 0;
      const splitKnown = map.cgst !== undefined || map.sgst !== undefined || map.igst !== undefined;
      let gst = parseAmount(get(row, 'gst'));
      if (gst === null && splitKnown) gst = cg + sg + ig;
      let taxable = parseAmount(get(row, 'taxable'));
      if (taxable === null && totalX !== null) taxable = gst !== null ? totalX - gst : totalX;
      if (gst === null && taxable !== null && totalX !== null) gst = Math.max(0, totalX - taxable);
      if (gst === null) {
        gst = 0;
        if (currency === 'INR') warnings.push('No GST amount found; saved as 0% GST.');
      }
      if (taxable === null || taxable <= 0) errors.push('No amount found.');
      taxable = round2(taxable ?? 0);
      gst = round2(gst);

      const { rate, exact } = currency === 'INR' && taxable > 0 ? snapRate((gst / taxable) * 100) : { rate: 0, exact: true };
      if (!exact) warnings.push(`GST works out to ${rate}%, which is not a standard rate.`);

      // TDS: its own column, or worked out from "After TDS" (= taxable value − TDS in the Latch register).
      let tdsAmt = parseAmount(get(row, 'tds'));
      const afterTds = parseAmount(get(row, 'afterTds'));
      if (tdsAmt === null && afterTds !== null && taxable > 0) {
        const fromTaxable = taxable - afterTds;
        const fromTotal = (totalX ?? taxable + gst) - afterTds;
        tdsAmt = fromTaxable >= 0 && fromTaxable <= taxable * 0.5 ? fromTaxable : fromTotal >= 0 && fromTotal <= taxable * 0.5 ? fromTotal : null;
        if (tdsAmt === null) warnings.push('Could not work out TDS from "After TDS"; saved as 0%.');
      }
      let tdsRate = tdsAmt && taxable > 0 ? (tdsAmt / taxable) * 100 : 0;
      tdsRate = [0, 1, 2, 5, 7.5, 10].find((r) => Math.abs(r - tdsRate) < 0.05) ?? round2(tdsRate);

      // Client: short name for the register, the full billing name and address for the invoice.
      const gstinRaw = String(get(row, 'gstin') ?? '')
        .trim()
        .toUpperCase();
      const gstin = isValidGstin(gstinRaw) ? gstinRaw : '';
      if (gstinRaw && !gstin && !/^(NA|N\/A|NIL|-|URP|UNREGISTERED)$/i.test(gstinRaw)) warnings.push(`GSTIN "${gstinRaw}" is not valid; left blank.`);
      const plain = (v: Cell) => decodeEntities(String(v ?? '')).replace(/\s+/g, ' ').trim();
      const shortName = plain(get(row, 'shortName')) || plain(get(row, 'client')) || plain(get(row, 'billingName'));
      const billingName = plain(get(row, 'billingName')) || plain(get(row, 'client')) || shortName;
      const address = cleanAddress(String(get(row, 'address') ?? ''), billingName);
      const email = plain(get(row, 'email')).toLowerCase();
      if (/latch\s*infinity/i.test(billingName) || gstin === company.gstin.toUpperCase()) continue; // the company's own line
      if (!shortName && !gstin) errors.push('Client name is missing.');
      const clientName = shortName;

      let client =
        (gstin && (byGstin.get(gstin) ?? [...newClients.values()].find((c) => c.gstin === gstin))) ||
        (billingName && byName.get(norm(billingName))) ||
        (shortName && byName.get(norm(shortName))) ||
        undefined;
      const key = gstin || norm(billingName) || norm(shortName);
      let isNew = false;
      if (!client && key) {
        client = newClients.get(key);
        if (!client) {
          let stateCode = stateFromGstin(gstin);
          if (!stateCode && currency !== 'INR') stateCode = '96';
          if (!stateCode && ig > 0) {
            stateCode = '97';
            warnings.push('IGST charged but the client has no GSTIN; state set to "Other territory". Fix it in Clients.');
          }
          client = {
            id: newId('c'),
            name: shortName || billingName || gstin,
            billingName: billingName || shortName || gstin,
            address,
            gstin,
            stateCode: stateCode || company.stateCode,
            email,
          };
          newClients.set(key, client);
          byName.set(norm(billingName), client);
          byName.set(norm(shortName), client);
        }
        isNew = true;
      } else if (client && existing.clients.some((c) => c.id === client!.id)) {
        // Fill in what an earlier import left out (or got wrong, e.g. the GSTIN as its name).
        const base = clientUpdates.get(client.id) ?? client;
        const nameIsGstin = isValidGstin(base.name) || norm(base.name) === norm(base.gstin);
        const next: Client = {
          ...base,
          name: nameIsGstin && shortName ? shortName : base.name,
          billingName: (isValidGstin(base.billingName) || norm(base.billingName) === norm(base.name)) && billingName ? billingName : base.billingName,
          address: base.address || address,
          gstin: base.gstin || gstin,
          email: base.email || email,
        };
        if (!base.gstin && gstin) next.stateCode = stateFromGstin(gstin) || base.stateCode;
        if (JSON.stringify(next) !== JSON.stringify(client)) {
          clientUpdates.set(client.id, next);
          client = next;
        }
      }

      // Duplicates
      const numKey = number.toUpperCase();
      let status: RowStatus = errors.length ? 'error' : 'ready';
      if (usedNumbers.has(numKey)) {
        status = 'duplicate';
      } else if (seenInFile.has(numKey)) {
        status = 'duplicate';
        warnings.push('Appears twice in the uploaded files; only the first is kept.');
      }
      if (status === 'ready') seenInFile.add(numKey);

      const seqMatch = number.match(/(\d+)\s*$/);
      const seq = seqMatch ? parseInt(seqMatch[1].slice(-6), 10) : 0;
      if (date && /^\d{4}/.test(number) && number.slice(0, 4) !== fyCode(date)) {
        warnings.push(`Number starts with ${number.slice(0, 4)} but the date falls in FY ${fyCode(date)}.`);
      }

      const title = String(get(row, 'title') ?? '').trim() || 'Imported invoice';
      const invoice: Invoice | undefined =
        client && date
          ? {
              id: newId('i'),
              seq,
              number,
              date,
              clientId: client.id,
              title,
              currency,
              items: [{ id: newId('l'), description: title, hsn: company.defaultHsn, quantity: 1, rate: taxable }],
              taxRate: rate,
              tdsRate,
              notes: '',
              createdAt: new Date().toISOString(),
              source: 'excel',
              importedFrom: `${file} › ${sheet}, row ${r + 1}`,
            }
          : undefined;

      // Check the app reproduces the Excel figures.
      if (invoice && client) {
        const t = computeTotals(invoice, company, client);
        if (totalX !== null && Math.abs(t.total - totalX) > 1) {
          warnings.push(`Excel total ${totalX.toFixed(2)}, app calculates ${t.total.toFixed(2)}.`);
        }
        if (splitKnown && currency === 'INR' && gst > 0) {
          if (ig > 0 && t.mode === 'intra') warnings.push('Excel shows IGST, but this client is in Karnataka (CGST + SGST).');
          if ((cg > 0 || sg > 0) && t.mode === 'inter') warnings.push('Excel shows CGST + SGST, but this client is outside Karnataka (IGST).');
        }
      }

      rows.push({
        key: `${file}|${sheet}|${r}`,
        file,
        sheet,
        row: r + 1,
        status,
        errors,
        warnings,
        number,
        date,
        clientName: client?.name ?? clientName,
        newClient: isNew,
        invoice: status === 'ready' ? invoice : undefined,
        taxable,
        gst,
        total: totalX ?? round2(taxable + gst),
        currency,
      });
    }
  }

  const needed = new Set(rows.filter((r) => r.status === 'ready' && r.invoice).map((r) => r.invoice!.clientId));
  return {
    rows,
    newClients: [...newClients.values()].filter((c) => needed.has(c.id)),
    clientUpdates: [...clientUpdates.values()],
    skippedSheets,
    columns,
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCharCode(Number(e.slice(1)));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** One line, no HTML codes, and without the billing name repeated at the start. */
export function cleanAddress(raw: string, billingName: string): string {
  let a = decodeEntities(raw)
    .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f]/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/[\s,]+$/, ''))
    .filter(Boolean)
    .join(', ')
    .replace(/\s+/g, ' ')
    .trim();
  const name = billingName.trim().replace(/[.,\s]+$/, '');
  if (name && a.toLowerCase().startsWith(name.toLowerCase())) {
    a = a.slice(name.length).replace(/^[\s.,;:-]+/, '');
  }
  return a.replace(/^[\s.,;:-]+|[\s,]+$/g, '');
}

export const FIELD_LABEL: Record<Field, string> = {
  number: 'Invoice number',
  date: 'Date',
  client: 'Client',
  gstin: 'GSTIN',
  title: 'Invoice name',
  currency: 'Currency',
  total: 'Invoice amount',
  taxable: 'Taxable value',
  gst: 'GST',
  cgst: 'CGST',
  sgst: 'SGST',
  igst: 'IGST',
  tds: 'TDS',
  year: 'Year',
  month: 'Month',
  shortName: 'Short name',
  billingName: 'Billing name',
  address: 'Address',
  email: 'Email',
  afterTds: 'After TDS',
};
