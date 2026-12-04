import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { DEFAULT_COMPANY, DEMO_BANK_NAME, DEMO_CLIENT_IDS, DEMO_INVOICE_IDS } from './seed';
import type { AppData, Client, Company, Invoice, Payee, Payment } from './types';
import { demoData } from './demo';
import { CATEGORIES, KINDS, deductionsFor } from './payments';
import { uid } from './format';

/** Built with VITE_DEMO=1: sample data, no server, nothing saved. */
export const DEMO = import.meta.env.VITE_DEMO === '1';

type Data = AppData & { payees: Payee[]; payments: Payment[] };

/**
 * Shared storage in Cloudflare D1, through the Worker API (worker/index.ts).
 * Changes show at once and are sent in the background; if the server refuses
 * one, the reason is shown and the data is reloaded from the server.
 */

/** Where the browser-only prototype kept data. Read once to offer moving it, then removed. */
const OLD_KEY = 'latchbilling.v1';

export interface Me {
  email: string;
  name: string;
  /** Owners see salaries and consultant fees; staff do not. */
  role: 'owner' | 'staff';
}

interface Store extends Data {
  me: Me;
  savePayee: (payee: Payee) => void;
  deletePayee: (id: string) => boolean;
  savePayment: (payment: Payment) => void;
  deletePayment: (id: string) => void;
  /** The salary and fee entries Run payroll would add for the month (nothing is saved). */
  payrollPlan: (month: string, opts?: PayrollOptions) => Payment[];
  /** Creates salary and fee entries for the month; returns how many were added. */
  runPayroll: (month: string, opts?: PayrollOptions) => number;
  /** Removes the month's payroll entries, except ones marked paid by hand since. */
  undoPayroll: (month: string) => { removed: number; keptPaid: number };
  saveInvoice: (invoice: Invoice) => void;
  deleteInvoice: (id: string) => void;
  saveClient: (client: Client) => void;
  deleteClient: (id: string) => boolean;
  saveCompany: (company: Company) => void;
  clientById: (id: string) => Client | undefined;
  /** Browser-only data from before the database, if this browser still has some. */
  leftover: { clients: number; invoices: number } | null;
  moveLeftover: () => Promise<string>;
  discardLeftover: () => void;
  reload: () => Promise<void>;
  /** Saves past invoices (and the clients they need) in batches; never overwrites. */
  importRecords: (clients: Client[], invoices: Invoice[], onProgress?: (done: number) => void) => Promise<{ invoices: number; clients: number; skipped: number }>;
}

const StoreContext = createContext<Store | null>(null);

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function withDefaults(company: Partial<Company> | null): Company {
  return { ...DEFAULT_COMPANY, ...company, bank: { ...DEFAULT_COMPANY.bank, ...company?.bank } };
}

function readLeftover(): AppData | null {
  try {
    const raw = localStorage.getItem(OLD_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<AppData>;
    const clients = (data.clients ?? []).filter((c) => !DEMO_CLIENT_IDS.includes(c.id));
    const invoices = (data.invoices ?? []).filter((i) => !DEMO_INVOICE_IDS.includes(i.id));
    const bank = data.company?.bank;
    const realBank = !!bank?.accountNumber && bank.bankName !== DEMO_BANK_NAME;
    if (!clients.length && !invoices.length && !realBank) {
      localStorage.removeItem(OLD_KEY);
      return null;
    }
    return { company: withDefaults(realBank ? data.company! : null), clients, invoices };
  } catch {
    return null;
  }
}

function forgetLeftover() {
  try {
    localStorage.removeItem(OLD_KEY);
  } catch {
    /* ignore */
  }
}

export function StoreProvider({ me, children }: { me: Me; children: ReactNode }) {
  const [data, setData] = useState<Data | null>(() => (DEMO ? demoData() : null));
  const [error, setError] = useState<string | null>(null);
  const [leftover, setLeftover] = useState<AppData | null>(() => (DEMO ? null : readLeftover()));

  const reload = useCallback(async () => {
    if (DEMO) return;
    try {
      const d = await api<{ company: Company | null; clients: Client[]; invoices: Invoice[]; payees?: Payee[]; payments?: Payment[] }>('/api/data');
      setData({ company: withDefaults(d.company), clients: d.clients, invoices: d.invoices, payees: d.payees ?? [], payments: d.payments ?? [] });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Runs a write; on failure tells the person why and resyncs with the server. */
  const send = useCallback(
    (path: string, method: 'PUT' | 'DELETE', body?: unknown) => {
      if (DEMO) return;
      api(path, method, body).catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 401)) {
          alert(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
        }
        void reload();
      });
    },
    [reload],
  );

  const clientById = useCallback((id: string) => data?.clients.find((c) => c.id === id), [data?.clients]);

  const store = useMemo<Store | null>(() => {
    if (!data) return null;
    return {
      ...data,
      me,
      clientById,
      saveInvoice: (invoice) => {
        setData((d) => d && { ...d, invoices: upsert(d.invoices, invoice) });
        send(`/api/invoices/${invoice.id}`, 'PUT', invoice);
      },
      deleteInvoice: (id) => {
        setData((d) => d && { ...d, invoices: d.invoices.filter((i) => i.id !== id) });
        send(`/api/invoices/${id}`, 'DELETE');
      },
      saveClient: (client) => {
        setData((d) => d && { ...d, clients: upsert(d.clients, client) });
        send(`/api/clients/${client.id}`, 'PUT', client);
      },
      deleteClient: (id) => {
        if (data.invoices.some((i) => i.clientId === id)) return false;
        setData((d) => d && { ...d, clients: d.clients.filter((c) => c.id !== id) });
        send(`/api/clients/${id}`, 'DELETE');
        return true;
      },
      saveCompany: (company) => {
        setData((d) => d && { ...d, company });
        send('/api/company', 'PUT', company);
      },
      savePayee: (payee) => {
        setData((d) => d && { ...d, payees: upsert(d.payees, payee) });
        send(`/api/payees/${payee.id}`, 'PUT', payee);
      },
      deletePayee: (id) => {
        if (data.payments.some((p) => p.payeeId === id)) return false;
        setData((d) => d && { ...d, payees: d.payees.filter((p) => p.id !== id) });
        send(`/api/payees/${id}`, 'DELETE');
        return true;
      },
      savePayment: (payment) => {
        setData((d) => d && { ...d, payments: upsert(d.payments, payment) });
        send(`/api/payments/${payment.id}`, 'PUT', payment);
      },
      deletePayment: (id) => {
        setData((d) => d && { ...d, payments: d.payments.filter((p) => p.id !== id) });
        send(`/api/payments/${id}`, 'DELETE');
      },
      payrollPlan: (month, opts) => payrollPlan(data, month, opts),
      runPayroll: (month, opts) => {
        const fresh = payrollPlan(data, month, opts);
        setData((d) => d && { ...d, payments: [...d.payments, ...fresh] });
        fresh.forEach((p) => send(`/api/payments/${p.id}`, 'PUT', p));
        return fresh.length;
      },
      undoPayroll: (month) => {
        const ran = data.payments.filter((p) => p.payroll === month);
        const gone = ran.filter(payrollUndoable);
        const ids = new Set(gone.map((p) => p.id));
        setData((d) => d && { ...d, payments: d.payments.filter((p) => !ids.has(p.id)) });
        gone.forEach((p) => send(`/api/payments/${p.id}`, 'DELETE'));
        return { removed: gone.length, keptPaid: ran.length - gone.length };
      },
      leftover: leftover ? { clients: leftover.clients.length, invoices: leftover.invoices.length } : null,
      moveLeftover: async () => {
        if (!leftover) return 'Nothing to move.';
        const r = await api<{ added: number; skipped: number }>('/api/import', 'POST', leftover);
        forgetLeftover();
        setLeftover(null);
        await reload();
        return r.skipped
          ? `Moved ${r.added} records. ${r.skipped} were already in Cloudflare (same ID or invoice number) and were left as they are.`
          : `Moved ${r.added} records to Cloudflare.`;
      },
      discardLeftover: () => {
        forgetLeftover();
        setLeftover(null);
      },
      reload,
      importRecords: async (clients, invoices, onProgress) => {
        type R = { added: number; skipped: number };
        let addedClients = 0;
        let addedInvoices = 0;
        let skipped = 0;
        if (clients.length) {
          const r = await api<R>('/api/import', 'POST', { clients, invoices: [] });
          addedClients += r.added;
        }
        for (let i = 0; i < invoices.length; i += 100) {
          const r = await api<R>('/api/import', 'POST', { clients: [], invoices: invoices.slice(i, i + 100) });
          addedInvoices += r.added;
          skipped += r.skipped;
          onProgress?.(Math.min(i + 100, invoices.length));
        }
        await reload();
        return { invoices: addedInvoices, clients: addedClients, skipped };
      },
    };
  }, [data, me, clientById, send, leftover, reload]);

  if (!store) {
    return (
      <div className="boot">
        {error ? (
          <>
            <p>{error}</p>
            <button className="btn btn-mint" onClick={() => void reload()}>
              Try again
            </button>
          </>
        ) : (
          <p className="boot-loading">Loading your invoices…</p>
        )}
      </div>
    );
  }
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error('useStore must be used inside StoreProvider');
  return s;
}

/** Due salary and fee entries for every active employee and consultant not yet in for the month. */
export interface PayrollOptions {
  /** Pay date, yyyy-mm-dd. Defaults to today. */
  date?: string;
  /** 'paid' for a past month that has already gone out. Defaults to 'due'. */
  status?: 'paid' | 'due';
}

/** Undo takes back what Run payroll added: unpaid entries, and ones it added as already paid. */
export const payrollUndoable = (p: Payment) => !!p.payroll && (p.status === 'due' || !!p.payrollPaid);

function payrollPlan(data: Data, month: string, opts: PayrollOptions = {}): Payment[] {
  const today = opts.date || new Date().toISOString().slice(0, 10);
  const status = opts.status ?? 'due';
  const fresh: Payment[] = [];
  for (const p of data.payees) {
    if (!p.active || !(p.monthlyAmount > 0) || (p.kind !== 'employee' && p.kind !== 'consultant')) continue;
    if (p.since && p.since.slice(0, 7) > month) continue; // Joined after that month.
    const category = KINDS.find((k) => k.key === p.kind)!.category;
    if (data.payments.some((x) => x.payeeId === p.id && x.forMonth === month && x.category === category)) continue;
    const label = CATEGORIES.find((c) => c.key === category)!.label;
    fresh.push({
      id: uid(),
      date: today,
      category,
      payeeId: p.id,
      payeeName: p.name,
      description: `${category === 'salary' ? 'Salary' : label} for ${new Date(month + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`,
      amount: p.monthlyAmount,
      gst: 0,
      ...deductionsFor(p, p.monthlyAmount),
      mode: 'bank',
      reference: '',
      status,
      forMonth: month,
      payroll: month,
      ...(status === 'paid' && { payrollPaid: true }),
      createdAt: new Date().toISOString(),
    });
  }
  return fresh;
}
