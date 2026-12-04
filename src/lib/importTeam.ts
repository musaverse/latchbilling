import { parseDate, readWorkbooks } from './importXlsx';
import { DEFAULT_PROF_TAX, KINDS } from './payments';
import { todayIso, uid } from './format';
import type { Payee, PayeeProfile } from './types';

/**
 * Reads the team joining sheet (one row per person, as the Google Form writes it:
 * Timestamp, Full Name, Designation, Date of Joining, … LinkedIn Profile URL) and
 * turns each row into a team member. Nothing is saved here: the page shows the
 * list first so the person can pick employee or consultant and the monthly amount.
 */

type Col =
  | 'timestamp'
  | 'name'
  | 'designation'
  | 'joined'
  | 'dob'
  | 'gender'
  | 'bloodGroup'
  | 'photoUrl'
  | 'phone'
  | 'email'
  | 'permanentAddress'
  | 'currentAddress'
  | 'emergencyName'
  | 'emergencyPhone'
  | 'aadhaar'
  | 'aadhaarUrl'
  | 'pan'
  | 'panUrl'
  | 'passport'
  | 'passportUrl'
  | 'bankName'
  | 'accountNumber'
  | 'ifsc'
  | 'qualification'
  | 'linkedin'
  | 'kind'
  | 'amount';

const norm = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Order matters: the more specific tests come first ("Upload PAN Card" before "PAN Number"). */
function matchHeader(h: unknown): Col | null {
  const n = norm(h);
  if (!n) return null;
  const aadhaar = /aa?dh?aa?r/.test(n);
  const upload = n.includes('upload') || n.includes('copy') || n.includes('scan');
  if (n.includes('timestamp')) return 'timestamp';
  if (n.includes('emergency')) return n.includes('number') || n.includes('phone') || n.includes('mobile') || n.includes('contactno') ? 'emergencyPhone' : 'emergencyName';
  if (aadhaar) return upload ? 'aadhaarUrl' : 'aadhaar';
  if (n.includes('passport')) return n.includes('photo') ? 'photoUrl' : upload ? 'passportUrl' : 'passport';
  if (n.includes('photo')) return 'photoUrl';
  if (n.includes('pan')) return upload || n.includes('card') ? 'panUrl' : 'pan';
  if (n.includes('linkedin')) return 'linkedin';
  if (n.includes('ifsc')) return 'ifsc';
  if (n.includes('bankname') || n === 'bank') return 'bankName';
  if (n.includes('account') && (n.includes('number') || n.includes('no'))) return 'accountNumber';
  if (n.includes('permanent')) return 'permanentAddress';
  if (n.includes('current') || n.includes('present') || n.includes('communication')) return n.includes('address') ? 'currentAddress' : null;
  if (n.includes('address')) return 'permanentAddress';
  if (n.includes('joining') || n === 'doj' || n.includes('joined')) return 'joined';
  if (n.includes('birth') || n === 'dob') return 'dob';
  if (n.includes('blood')) return 'bloodGroup';
  if (n.includes('gender') || n === 'sex') return 'gender';
  if (n.includes('qualification') || n.includes('education')) return 'qualification';
  if (n.includes('designation') || n === 'role' || n.includes('position') || n.includes('jobtitle')) return 'designation';
  if (n.includes('mobile') || n.includes('phone') || n.includes('contactnumber')) return 'phone';
  if (n.includes('email')) return 'email';
  if (n.includes('salary') || n.includes('fee') || n.includes('ctc') || n.includes('monthlyamount')) return 'amount';
  if (n === 'type' || n.includes('employeeorconsultant') || n.includes('employmenttype')) return 'kind';
  if (n.includes('fullname') || n === 'name' || n === 'employeename') return 'name';
  return null;
}

type Cell = string | number | boolean | Date | null;

/** Numbers that are really text: phone, account, Aadhaar. Avoids "9.88E+09" and "123.0". */
function text(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('fullwide', { useGrouping: false }) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/** Only web links are kept, so a link in the sheet can never run script when clicked. */
export function safeUrl(s: string | undefined): string {
  const t = (s ?? '').trim();
  return /^https?:\/\/\S+$/i.test(t) ? t : '';
}

export interface TeamRow {
  key: string;
  /** Excel row number. */
  row: number;
  payee: Payee;
  /** Set when this person is already saved (same PAN, or same name): the sheet fills in their details. */
  existingId?: string;
  warnings: string[];
}

export interface TeamPlan {
  rows: TeamRow[];
  file: string;
  /** Headers in the sheet that were not used. */
  ignored: string[];
}

export async function readTeamSheet(file: File, existing: Payee[]): Promise<TeamPlan> {
  const sheets = await readWorkbooks([file]);
  // The sheet with a "Full Name" (or "Name") column; the header is in its first few rows.
  for (const sh of sheets) {
    const headerAt = sh.rows.slice(0, 6).findIndex((r) => r.some((c) => matchHeader(c) === 'name'));
    if (headerAt < 0) continue;
    const header = sh.rows[headerAt];
    const cols = new Map<Col, number>();
    const ignored: string[] = [];
    header.forEach((h, i) => {
      const c = matchHeader(h);
      if (c && !cols.has(c)) cols.set(c, i);
      else if (text(h)) ignored.push(text(h));
    });
    const get = (r: Cell[], c: Col) => (cols.has(c) ? r[cols.get(c)!] ?? null : null);
    const t = (r: Cell[], c: Col) => text(get(r, c));

    const rows: TeamRow[] = [];
    sh.rows.slice(headerAt + 1).forEach((r, i) => {
      const name = t(r, 'name').replace(/\s+/g, ' ');
      if (!name) return;
      const warnings: string[] = [];
      let pan = t(r, 'pan').toUpperCase().replace(/\s/g, '');
      if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) {
        warnings.push(`PAN "${pan}" doesn't look right; left out`);
        pan = '';
      }
      let ifsc = t(r, 'ifsc').toUpperCase().replace(/\s/g, '');
      if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) warnings.push(`IFSC "${ifsc}" doesn't look right`);
      ifsc = ifsc.slice(0, 11);
      const account = t(r, 'accountNumber').replace(/\s/g, '');
      if (typeof get(r, 'accountNumber') === 'number' && account.length >= 16) warnings.push('Account number may have lost digits in Excel; check it');
      const aadhaar = t(r, 'aadhaar').replace(/\D/g, '');
      if (aadhaar && aadhaar.length !== 12) warnings.push('Aadhaar number is not 12 digits');

      const kindText = norm(t(r, 'kind'));
      const kind = kindText.includes('consult') || kindText.includes('freelanc') ? 'consultant' : 'employee';
      const k = KINDS.find((x) => x.key === kind)!;
      const amount = Number(t(r, 'amount').replace(/[^0-9.]/g, '')) || 0;

      const profile: PayeeProfile = {
        dob: parseDate(get(r, 'dob')) || undefined,
        gender: t(r, 'gender') || undefined,
        bloodGroup: t(r, 'bloodGroup') || undefined,
        photoUrl: safeUrl(t(r, 'photoUrl')) || undefined,
        permanentAddress: t(r, 'permanentAddress') || undefined,
        currentAddress: t(r, 'currentAddress') || undefined,
        emergencyName: t(r, 'emergencyName') || undefined,
        emergencyPhone: t(r, 'emergencyPhone') || undefined,
        aadhaar: aadhaar || undefined,
        aadhaarUrl: safeUrl(t(r, 'aadhaarUrl')) || undefined,
        panUrl: safeUrl(t(r, 'panUrl')) || undefined,
        passport: t(r, 'passport').toUpperCase() || undefined,
        passportUrl: safeUrl(t(r, 'passportUrl')) || undefined,
        qualification: t(r, 'qualification') || undefined,
        linkedin: safeUrl(t(r, 'linkedin')) || undefined,
        submittedAt: t(r, 'timestamp') || undefined,
      };
      for (const key of Object.keys(profile) as (keyof PayeeProfile)[]) if (profile[key] === undefined) delete profile[key];

      // Same person already saved? Match on PAN first, then on name.
      const match =
        (pan && existing.find((p) => p.pan.toUpperCase() === pan)) || existing.find((p) => norm(p.name) === norm(name) && (p.kind === 'employee' || p.kind === 'consultant'));
      const sheetPart: Partial<Payee> = {
        name,
        ...(t(r, 'designation') && { role: t(r, 'designation') }),
        ...(pan && { pan }),
        ...(t(r, 'email') && { email: t(r, 'email') }),
        ...(t(r, 'phone') && { phone: t(r, 'phone') }),
        ...(t(r, 'bankName') && { bankName: t(r, 'bankName') }),
        ...(account && { accountNumber: account }),
        ...(ifsc && { ifsc }),
        ...(parseDate(get(r, 'joined')) && { since: parseDate(get(r, 'joined')) }),
      };
      const payee: Payee = match
        ? { ...match, ...sheetPart, profile: { ...match.profile, ...profile } }
        : {
            id: uid(),
            kind,
            role: '',
            pan: '',
            gstin: '',
            email: '',
            phone: '',
            monthlyAmount: amount,
            tdsRate: k.tds[0],
            tdsSection: k.tds[1],
            bankName: '',
            accountNumber: '',
            ifsc: '',
            since: todayIso(),
            active: true,
            profTax: DEFAULT_PROF_TAX,
            ...sheetPart,
            name,
            profile,
          };
      rows.push({ key: `${headerAt + i + 2}`, row: headerAt + i + 2, payee, existingId: match ? match.id : undefined, warnings });
    });
    // Later rows (newer form answers) replace earlier ones for the same person.
    const latest = new Map<string, TeamRow>();
    for (const row of rows) latest.set(row.payee.pan || norm(row.payee.name), row);
    return { rows: [...latest.values()], file: file.name, ignored };
  }
  throw new Error('No "Full Name" column was found. Upload the team sheet with its header row (Timestamp, Full Name, Designation, …).');
}
