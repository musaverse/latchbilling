import { useMemo, useRef, useState } from 'react';
import { money } from '../lib/format';
import { TAX_MODE_LABEL, computeTotals } from '../lib/gst';
import { draftFromExtract, extractFile, type Extracted, type FileDraft } from '../lib/importInvoiceFile';
import { go } from '../lib/router';
import { useStore } from '../lib/store';
import type { Client } from '../lib/types';

interface Entry {
  key: string;
  file: File;
  state: 'waiting' | 'reading' | 'read' | 'failed';
  error?: string;
  data?: Extracted;
}

const ACCEPT = '.pdf,.xlsx,.xls,.xlsm,.csv,.docx,.png,.jpg,.jpeg,.webp';

/** Past invoices as files: Cloudflare Workers AI reads each one, the person reviews, then saves. */
export function FilesImport() {
  const { invoices, clients, company, importRecords, saveClient } = useStore();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ invoices: number; clients: number; skipped: number; updated: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const update = (key: string, patch: Partial<Entry>) => setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...patch } : e)));

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setDone(null);
    setError(null);
    const fresh: Entry[] = [...list].map((file) => ({ key: `${file.name}-${file.size}-${crypto.randomUUID()}`, file, state: 'waiting' }));
    setEntries((old) => [...old, ...fresh]);
    if (input.current) input.current.value = '';
    // Three at a time keeps it quick without flooding the server.
    const queue = [...fresh];
    const worker = async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        update(e.key, { state: 'reading' });
        try {
          update(e.key, { state: 'read', data: await extractFile(e.file) });
        } catch (err) {
          update(e.key, { state: 'failed', error: err instanceof Error ? err.message : String(err) });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  const drafts = useMemo(() => {
    const pending = { clients: [] as Client[], numbers: new Set<string>() };
    const map = new Map<string, FileDraft>();
    for (const e of entries) if (e.data) map.set(e.key, draftFromExtract(e.file.name, e.data, { invoices, clients }, company, pending));
    return map;
  }, [entries, invoices, clients, company]);

  const chosen = entries.filter((e) => drafts.get(e.key)?.status === 'ready' && !skip.has(e.key));
  const busy = entries.some((e) => e.state === 'waiting' || e.state === 'reading');

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const ds = chosen.map((e) => drafts.get(e.key)!);
      const newClients = new Map<string, Client>();
      const updates = new Map<string, Client>();
      for (const d of ds) {
        if (d.client && !clients.some((c) => c.id === d.client!.id)) newClients.set(d.client.id, d.client);
        if (d.clientUpdate) updates.set(d.clientUpdate.id, d.clientUpdate);
      }
      const r = await importRecords([...newClients.values()], ds.map((d) => d.invoice!));
      updates.forEach((c) => saveClient(c));
      setDone({ ...r, updated: updates.size });
      setEntries((list) => list.filter((e) => !chosen.includes(e)));
      setSkip(new Set());
    } catch (e) {
      setError(`Not saved: ${e instanceof Error ? e.message : String(e)}. Nothing was lost; you can try again.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {done && (
        <section className="card import-done">
          <h2 className="card-title">Saved to Cloudflare.</h2>
          <p>
            {done.invoices} invoice{done.invoices === 1 ? '' : 's'}
            {done.clients ? `, ${done.clients} new client${done.clients === 1 ? '' : 's'}` : ''}
            {done.updated ? `, ${done.updated} client${done.updated === 1 ? '' : 's'} given a missing address or GSTIN` : ''} added
            {done.skipped ? `; ${done.skipped} were already there and left unchanged` : ''}.
          </p>
          <div className="row-actions">
            <button className="btn btn-primary" onClick={() => go('/invoices')}>
              Open the register
            </button>
          </div>
        </section>
      )}

      <section className="card import-drop">
        <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void pick(e.target.files)} />
        <div
          className="import-zone"
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void pick(e.dataTransfer.files);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
          </svg>
          <strong>{busy ? 'Reading invoices…' : 'Choose invoice files'}</strong>
          <span>
            PDF, Excel, Word or a clear photo (PNG, JPG), up to 8 MB each. Each file is read inside your Cloudflare account by Cloudflare's AI and
            is not kept; only the invoices you approve are saved.
          </span>
        </div>
        {error && (
          <p className="auth-error import-error" role="alert">
            {error}
          </p>
        )}
      </section>

      {entries.length > 0 && (
        <section className="card import-summary">
          <p className="muted">
            {entries.length} file{entries.length === 1 ? '' : 's'} · {chosen.length} ready to save
            {busy ? ' · still reading…' : ''}. Untick any you do not want. After saving, you can still correct an invoice with Edit.
          </p>
          <div className="row-actions">
            <button className="btn btn-primary" disabled={!chosen.length || saving || busy} onClick={() => void save()}>
              {saving ? 'Saving…' : `Save ${chosen.length} invoice${chosen.length === 1 ? '' : 's'} to Cloudflare`}
            </button>
            <button className="btn btn-ghost" disabled={saving} onClick={() => (setEntries([]), setSkip(new Set()))}>
              Clear list
            </button>
          </div>
        </section>
      )}

      {entries.length > 0 && (
        <ul className="file-cards">
          {entries.map((e) => (
            <FileCard
              key={e.key}
              entry={e}
              draft={drafts.get(e.key)}
              included={!skip.has(e.key)}
              onToggle={() =>
                setSkip((s) => {
                  const n = new Set(s);
                  if (n.has(e.key)) n.delete(e.key);
                  else n.add(e.key);
                  return n;
                })
              }
              onRemove={() => setEntries((list) => list.filter((x) => x.key !== e.key))}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function FileCard({ entry, draft, included, onToggle, onRemove }: { entry: Entry; draft?: FileDraft; included: boolean; onToggle: () => void; onRemove: () => void }) {
  const { company } = useStore();
  const inv = draft?.invoice;
  const t = inv && draft?.client ? computeTotals(inv, company, draft.client) : null;
  const badge =
    entry.state === 'waiting'
      ? ['', 'Waiting']
      : entry.state === 'reading'
        ? ['', 'Reading…']
        : entry.state === 'failed'
          ? ['bad', 'Could not read']
          : draft?.status === 'error'
            ? ['bad', 'Cannot import']
            : draft?.status === 'duplicate'
              ? ['', 'Already saved']
              : draft?.warnings.length
                ? ['warn', 'Ready · check note']
                : ['ok', 'Ready'];

  return (
    <li className={`card file-card${draft?.status === 'ready' && !included ? ' off' : ''}`}>
      <div className="import-row-top">
        <span className="file-name">{entry.file.name}</span>
        <span className={`import-badge ${badge[0]}`}>{badge[1]}</span>
      </div>
      {entry.state === 'failed' && <p className="import-note bad">{entry.error}</p>}
      {draft && (
        <>
          <dl className="file-facts">
            <dt>Invoice</dt>
            <dd className="mono">{draft.number || '—'}</dd>
            <dt>Date</dt>
            <dd>{draft.date || '—'}</dd>
            <dt>Client</dt>
            <dd>
              {draft.client?.billingName ?? '—'}
              {draft.client && draft.client.name !== draft.client.billingName && <em> · short name "{draft.client.name}"</em>}
              {draft.newClient && <em> · new client</em>}
              {draft.clientUpdate && <em> · full name/address added</em>}
              {draft.client?.gstin && <span className="mono file-sub">{draft.client.gstin}</span>}
              {draft.client?.address && <span className="file-sub">{draft.client.address}</span>}
            </dd>
            {inv && (
              <>
                <dt>Lines</dt>
                <dd>
                  {inv.items.map((it) => (
                    <span key={it.id} className="file-line">
                      {it.description} · {it.quantity} × {money(it.rate, inv.currency)}
                    </span>
                  ))}
                </dd>
              </>
            )}
            {t && (
              <>
                <dt>Total</dt>
                <dd>
                  <strong>{money(t.total, inv!.currency)}</strong>{' '}
                  <span className="file-sub-inline">
                    taxable {money(t.subtotal, inv!.currency)} · {inv!.taxRate}% {TAX_MODE_LABEL[t.mode]}
                  </span>
                </dd>
              </>
            )}
          </dl>
          {[...draft.errors, ...draft.warnings].map((m) => (
            <p key={m} className={`import-note ${draft.errors.includes(m) ? 'bad' : 'warn'}`}>
              {m}
            </p>
          ))}
        </>
      )}
      <div className="row-actions">
        {draft?.status === 'ready' && (
          <label className="file-include">
            <input type="checkbox" checked={included} onChange={onToggle} /> Save this invoice
          </label>
        )}
        {entry.state !== 'reading' && (
          <button className="btn btn-ghost" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    </li>
  );
}
