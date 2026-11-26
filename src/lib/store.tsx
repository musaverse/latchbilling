import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { DEFAULT_COMPANY, DEMO_BANK_NAME, DEMO_CLIENT_IDS, DEMO_INVOICE_IDS } from './seed';
import type { AppData, Client, Company, Invoice } from './types';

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
}

interface Store extends AppData {
  me: Me;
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
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leftover, setLeftover] = useState<AppData | null>(readLeftover);

  const reload = useCallback(async () => {
    try {
      const d = await api<{ company: Company | null; clients: Client[]; invoices: Invoice[] }>('/api/data');
      setData({ company: withDefaults(d.company), clients: d.clients, invoices: d.invoices });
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
