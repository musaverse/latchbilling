export type Currency = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'SGD';

export const CURRENCIES: Currency[] = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];

export interface BankDetails {
  bankName: string;
  branch: string;
  accountNumber: string;
  accountType: string;
  accountName: string;
  swift: string;
  ifsc: string;
}

export interface Company {
  name: string;
  address: string;
  email: string;
  website: string;
  gstin: string;
  /** Two-digit GST state code, e.g. "29" for Karnataka. */
  stateCode: string;
  signatory: string;
  /** Middle part of the invoice number: 2627 + INLI + 00036. */
  numberPrefix: string;
  numberDigits: number;
  /**
   * Running number to continue from in financial year `startFy`, so the app
   * can pick up where the Excel register left off. Ignored in other years.
   */
  startSeq: number;
  startFy: string;
  defaultTaxRate: number;
  defaultTdsRate: number;
  defaultHsn: string;
  footerNote: string;
  bank: BankDetails;
  /** Optional extras for the letterhead (Companies Act): CIN and phone. */
  cin?: string;
  phone?: string;
  /** Signature image as a PNG data URL, printed above the signatory line. */
  signature?: string;
}

export interface Client {
  id: string;
  /** Short name used in the register, e.g. "Hillcrest". */
  name: string;
  /** Full legal name printed on the invoice. */
  billingName: string;
  address: string;
  /** Empty when the client is not GST-registered. */
  gstin: string;
  stateCode: string;
  email: string;
}

export interface LineItem {
  id: string;
  description: string;
  hsn: string;
  quantity: number;
  rate: number;
}

export interface Invoice {
  id: string;
  /** Running number within the financial year. */
  seq: number;
  /** Full invoice number, e.g. 2627INLI00036. */
  number: string;
  /** ISO date, yyyy-mm-dd. */
  date: string;
  clientId: string;
  /** "Invoice Name" in the register, e.g. "Fridge Magnets B". */
  title: string;
  currency: Currency;
  items: LineItem[];
  taxRate: number;
  tdsRate: number;
  notes: string;
  createdAt: string;
  /** Set on past invoices: from an Excel register row, or read from an invoice file. */
  source?: 'excel' | 'file';
  /** File (and sheet and row) the invoice was imported from. */
  importedFrom?: string;
}

export interface AppData {
  company: Company;
  clients: Client[];
  invoices: Invoice[];
}

/** Who the company pays. Employees get a salary; consultants a fee. */
export type PayeeKind = 'employee' | 'consultant' | 'vendor' | 'landlord' | 'other';

export interface Payee {
  id: string;
  kind: PayeeKind;
  name: string;
  /** Role or what they supply, e.g. "Designer" or "Printing". */
  role: string;
  pan: string;
  gstin: string;
  email: string;
  phone: string;
  /** Monthly salary, fee or rent; 0 when it varies. */
  monthlyAmount: number;
  /** TDS usually deducted, in percent, and the section (194J, 194C, 194-I, 192…). */
  tdsRate: number;
  tdsSection: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  /** Joined / started on, yyyy-mm-dd. */
  since: string;
  active: boolean;
  /** Professional tax kept back from each month's salary (₹200 in Karnataka). Employees only. */
  profTax?: number;
  /** Personal details from the team joining form (the team Excel sheet). */
  profile?: PayeeProfile;
}

/** What the team joining form collects. All optional; links point to the uploaded files. */
export interface PayeeProfile {
  dob?: string;
  gender?: string;
  bloodGroup?: string;
  photoUrl?: string;
  permanentAddress?: string;
  currentAddress?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  aadhaar?: string;
  aadhaarUrl?: string;
  panUrl?: string;
  passport?: string;
  passportUrl?: string;
  qualification?: string;
  linkedin?: string;
  /** When the form was filled in, as the sheet shows it. */
  submittedAt?: string;
}

export type PaymentCategory = 'salary' | 'consultant' | 'product' | 'service' | 'rent' | 'welfare' | 'travel' | 'misc';
export type PaymentMode = 'bank' | 'upi' | 'card' | 'cash' | 'cheque';

/** One payment out of the company. */
export interface Payment {
  id: string;
  /** Paid on (or due on), yyyy-mm-dd. */
  date: string;
  category: PaymentCategory;
  /** Saved payee, or '' for a one-off payee named in payeeName. */
  payeeId: string;
  payeeName: string;
  description: string;
  /** The bill or salary amount before TDS, including any GST. */
  amount: number;
  /** GST included in amount (input credit on a GST bill). */
  gst: number;
  /** TDS deducted and kept back for the government. */
  tds: number;
  /** Professional tax kept back from a salary (paid to the state). */
  pt?: number;
  mode: PaymentMode;
  /** UTR, cheque number or note. */
  reference: string;
  /** The payee's own invoice or bill number (consultants and bills; not salaries). */
  billNo?: string;
  /** A bill in another currency: its currency, its amount there, and the ₹ per unit used for `amount`. */
  currency?: Currency;
  foreignAmount?: number;
  fxRate?: number;
  status: 'paid' | 'due';
  /** The month the payment is for, yyyy-mm (salary for October paid in November). */
  forMonth: string;
  /** Set on entries made by Run payroll (the yyyy-mm it ran for), so that run can be undone. */
  payroll?: string;
  /** Run payroll added it already marked paid (a past month), so Undo may remove it. */
  payrollPaid?: boolean;
  createdAt: string;
}
