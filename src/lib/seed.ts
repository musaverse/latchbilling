import type { Company } from './types';

export const DEFAULT_COMPANY: Company = {
  name: 'Latch Infinity Private Limited',
  address:
    '4th Floor, UNIT 1, B BLOCK, Uma Sree Dream World Apt, Garvebhavipalya, Kudlu Gate, Bengaluru Urban, Karnataka, 560068',
  email: 'info@latchinfinity.com',
  website: 'www.latchinfinity.com',
  gstin: '29AAFCL7230F1ZI',
  stateCode: '29',
  signatory: 'Authorised Signatory',
  numberPrefix: 'INLI',
  numberDigits: 5,
  startSeq: 1,
  startFy: '2627',
  defaultTaxRate: 18,
  defaultTdsRate: 10,
  defaultHsn: '998361',
  footerNote: 'Thank you for your business!',
  cin: '',
  phone: '',
  signature: '',
  // Left blank on purpose: enter the real details in Settings (never commit them).
  bank: {
    bankName: '',
    branch: '',
    accountNumber: '',
    accountType: 'Current',
    accountName: 'Latch Infinity Private Limited',
    swift: '',
    ifsc: '',
  },
};

/** Records from the old public demo; never moved into the database. */
export const DEMO_CLIENT_IDS = ['c-sherwood', 'c-kis', 'c-zari'];
export const DEMO_INVOICE_IDS = ['i-35', 'i-36', 'i-37'];
export const DEMO_BANK_NAME = 'Sample Bank (demo)';
