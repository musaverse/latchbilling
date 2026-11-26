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
