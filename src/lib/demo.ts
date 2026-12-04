import { DEFAULT_COMPANY } from './seed';
import type { AppData, Client, Invoice, Payee, Payment, PaymentCategory } from './types';

/**
 * Sample data for the demo build (VITE_DEMO=1). Every name, number and amount is
 * fictional; nothing here is real Latch Infinity data.
 */

const months = (() => {
  const out: string[] = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 5; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
})();

const fy = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = m >= 4 ? y : y - 1;
  return `${String(s % 100).padStart(2, '0')}${String((s + 1) % 100).padStart(2, '0')}`;
};

// Small deterministic "random" so the demo looks the same every time.
let seed = 7;
const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const round = (n: number, to = 500) => Math.round(n / to) * to;

export function demoData(): AppData & { payees: Payee[]; payments: Payment[] } {
  const clients: Client[] = [
    { id: 'dc1', name: 'Riverbank', billingName: 'Riverbank High School', address: '12 Lake View Road, Bengaluru, Karnataka 560001', gstin: '29AABCR1234C1Z5', stateCode: '29', email: 'accounts@riverbank.example' },
    { id: 'dc2', name: 'Hillview', billingName: 'Hillview International School', address: 'P.B. No. 25, Seven Roads Junction, Ooty, Tamil Nadu 643001', gstin: '33AAACH1234A1Z5', stateCode: '33', email: 'office@hillview.example' },
    { id: 'dc3', name: 'Westbrook', billingName: 'Westbrook Institute of Management', address: 'Electronics City Phase 1, Bengaluru 560100', gstin: '29AABCW1234G1Z9', stateCode: '29', email: 'finance@westbrook.example' },
    { id: 'dc4', name: 'Aura', billingName: 'Aura Hospitality Services', address: 'Srirangapatna, Mandya, Karnataka 571606', gstin: '29AACCA7922P1ZF', stateCode: '29', email: 'hello@aura.example' },
    { id: 'dc5', name: 'Northstar', billingName: 'Northstar Consultants Pte Ltd', address: '70 Avenue 5, Singapore 569880', gstin: '', stateCode: '96', email: 'ops@northstar.example' },
  ];
  const work: [string, string, number][] = [
    ['dc1', 'Digital Marketing Service', 50000],
    ['dc2', 'Content & Social Media Servicing', 300000],
    ['dc2', 'Ad Operations', 180000],
    ['dc3', 'Content & Social Media Servicing', 200000],
    ['dc4', 'Social Media & Design', 235000],
  ];

  const invoices: Invoice[] = [];
  let seq = 20;
  months.forEach((m, mi) => {
    const lastDay = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate();
    const label = new Date(m + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    for (const [clientId, title, base] of work) {
      if (rnd() < 0.15) continue;
      const day = Math.min(lastDay, 25 + Math.floor(rnd() * 6));
      const date = `${m}-${String(day).padStart(2, '0')}`;
      const rate = round(base * (0.85 + rnd() * 0.35 + mi * 0.03), 1000);
      seq++;
      invoices.push({
        id: `di${seq}`,
        seq,
        number: `${fy(date)}INLI${String(seq).padStart(5, '0')}`,
        date,
        clientId,
        title: `${title} for ${label}`,
        currency: 'INR',
        items: [{ id: `dl${seq}`, description: `${title} for ${label}`, hsn: '998361', quantity: 1, rate }],
        taxRate: 18,
        tdsRate: 10,
        notes: '',
        createdAt: date,
      });
    }
    if (mi % 2 === 1) {
      seq++;
      const date = `${m}-10`;
      invoices.push({
        id: `di${seq}`, seq, number: `${fy(date)}INLI${String(seq).padStart(5, '0')}`, date, clientId: 'dc5', title: 'Marcom Services',
        currency: 'USD', items: [{ id: `dl${seq}`, description: 'Marcom Services', hsn: '998361', quantity: 1, rate: 1500 }],
        taxRate: 0, tdsRate: 0, notes: '', createdAt: date,
      });
    }
  });

  const payee = (p: Partial<Payee> & Pick<Payee, 'id' | 'kind' | 'name'>): Payee => ({
    role: '', pan: '', gstin: '', email: '', phone: '', monthlyAmount: 0, tdsRate: 0, tdsSection: '',
    bankName: '', accountNumber: '', ifsc: '', since: '2025-06-01', active: true, ...p,
  });
  const payees: Payee[] = [
    payee({ id: 'dp1', kind: 'employee', name: 'Riya Sharma', role: 'Account manager', pan: 'ABCPS1234A', monthlyAmount: 65000, tdsRate: 0, tdsSection: '192', profTax: 200, bankName: 'Demo Bank', accountNumber: '000011110001', ifsc: 'DEMO0000001' }),
    payee({ id: 'dp2', kind: 'employee', name: 'Kiran Rao', role: 'Content writer', pan: 'ABCPR1234B', monthlyAmount: 45000, tdsRate: 0, tdsSection: '192', profTax: 200 }),
    payee({ id: 'dp3', kind: 'employee', name: 'Meera Nair', role: 'Social media executive', pan: 'ABCPN1234C', monthlyAmount: 38000, tdsRate: 0, tdsSection: '192', profTax: 200 }),
    payee({ id: 'dp4', kind: 'consultant', name: 'Arjun Kumar', role: 'Brand designer', pan: 'ABCPK1234D', monthlyAmount: 80000, tdsRate: 10, tdsSection: '194J' }),
    payee({ id: 'dp5', kind: 'consultant', name: 'Sana Iqbal', role: 'Video editor', pan: 'ABCPI1234E', monthlyAmount: 55000, tdsRate: 10, tdsSection: '194J' }),
    payee({ id: 'dp6', kind: 'vendor', name: 'PrintWorks Pvt Ltd', role: 'Printing', gstin: '29AAACP1234Q1Z2', tdsRate: 2, tdsSection: '194C' }),
    payee({ id: 'dp7', kind: 'vendor', name: 'Cloud Suite', role: 'Software licences', gstin: '29AAACC1234R1Z3' }),
    payee({ id: 'dp8', kind: 'landlord', name: 'Green Acres Properties', role: 'Office rent', pan: 'ABCFG1234F', monthlyAmount: 45000, tdsRate: 10, tdsSection: '194-I' }),
  ];

  const payments: Payment[] = [];
  let n = 0;
  const add = (m: string, day: number, category: PaymentCategory, payeeId: string, payeeName: string, description: string, amount: number, gst = 0, tds = 0, status: 'paid' | 'due' = 'paid', pt = 0) => {
    n++;
    payments.push({
      id: `dx${n}`, date: `${m}-${String(day).padStart(2, '0')}`, category, payeeId, payeeName, description, amount, gst, tds, ...(pt ? { pt } : {}),
      mode: pick(['bank', 'bank', 'upi', 'card']), reference: status === 'paid' ? `UTR${100000 + n * 37}` : '', status, forMonth: m, createdAt: `${m}-01`,
    });
  };
  months.forEach((m, mi) => {
    const last = mi === months.length - 1;
    const label = new Date(m + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    add(m, 5, 'rent', 'dp8', 'Green Acres Properties', `Office rent for ${label}`, 45000, 0, 4500);
    for (const p of payees.filter((x) => x.kind === 'employee' || x.kind === 'consultant')) {
      const cat = p.kind === 'employee' ? 'salary' : 'consultant';
      add(m, 28, cat, p.id, p.name, `${cat === 'salary' ? 'Salary' : 'Fee'} for ${label}`, p.monthlyAmount, 0, Math.round((p.monthlyAmount * p.tdsRate) / 100), last && p.kind === 'consultant' ? 'due' : 'paid', p.kind === 'employee' ? 200 : 0);
    }
    add(m, 12, 'service', 'dp7', 'Cloud Suite', 'Workspace and design tool licences', 11800, 1800);
    if (rnd() < 0.7) { const a = round(15000 + rnd() * 30000); const g = Math.round(a * 18 / 118); add(m, 18, 'product', 'dp6', 'PrintWorks Pvt Ltd', pick(['Fridge magnets print run', 'Brochure printing', 'Standee and banners']), a, g, Math.round((a - g) * 0.02)); }
    if (rnd() < 0.6) add(m, 14, 'welfare', '', pick(['Team lunch', 'Snacks and tea', 'Birthday celebration']), 'Team welfare', round(3000 + rnd() * 7000, 100));
    if (rnd() < 0.7) add(m, 20, 'travel', 'dp1', 'Riya Sharma', pick(['Client visit, Ooty: cab and stay', 'Client meeting, Mysuru: train', 'Shoot travel: cab']), round(2500 + rnd() * 6000, 50), 0, 0, last ? 'due' : 'paid');
    if (rnd() < 0.5) add(m, 22, 'misc', '', pick(['Courier', 'Stationery', 'Bank charges']), 'Office expense', round(500 + rnd() * 3000, 50));
  });

  return {
    company: {
      ...DEFAULT_COMPANY,
      bank: { bankName: 'Demo Bank of India', branch: 'Demo branch, Begur, Bangalore - 560068', accountNumber: '000011112222333', accountType: 'Current', accountName: 'Latch Infinity Private Limited', swift: 'DEMOINBB000', ifsc: 'DEMO0001234' },
    },
    clients,
    invoices,
    payees,
    payments,
  };
}
