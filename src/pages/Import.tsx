import { useMemo, useRef, useState } from 'react';
import { PageHeader } from '../components/ui';
import { FilesImport } from './ImportFiles';
import { money } from '../lib/format';
import { FIELD_LABEL, planImport, readWorkbooks, type ImportPlan, type ImportRow } from '../lib/importXlsx';
import { go } from '../lib/router';
import { useStore } from '../lib/store';

type Filter = 'all' | 'ready' | 'attention' | 'duplicate';

export function Import() {
  const [tab, setTab] = useState<'register' | 'files'>('register');
  return (
    <>
      <PageHeader
        intro="Import"
        title="Bring in past invoices."
        subtitle="From your monthly Excel registers, or from the invoices themselves (PDF, Excel or a photo). You check everything before it is saved."
      />
      <div className="import-filter import-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'register'} className={tab === 'register' ? 'on' : ''} onClick={() => setTab('register')}>
          Monthly registers
        </button>
        <button role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
          Invoice files
        </button>
      </div>
      {tab === 'register' ? <RegisterImport /> : <FilesImport />}
    </>
  );
}

function RegisterImport() {
  const { invoices, clients, company, importRecords, saveClient } = useStore();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [done, setDone] = useState<{ invoices: number; clients: number; skipped: number; updated: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const input = useRef<HTMLInputElement>(null);

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    setError(null);
    setDone(null);
    try {
      const chosen = [...list];
      const sheets = await readWorkbooks(chosen);
      setFiles(chosen.map((f) => f.name));
      setPlan(planImport(sheets, { invoices, clients }, company));
      setFilter('all');
    } catch (e) {
      setPlan(null);
      setError(`Could not read the file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  };

  const ready = useMemo(() => plan?.rows.filter((r) => r.status === 'ready' && r.invoice) ?? [], [plan]);
  const counts = useMemo(() => {
    const rows = plan?.rows ?? [];
    return {
      ready: ready.length,
      warn: ready.filter((r) => r.warnings.length).length,
      error: rows.filter((r) => r.status === 'error').length,
      duplicate: rows.filter((r) => r.status === 'duplicate').length,
    };
  }, [plan, ready]);
  const inrTotal = ready.filter((r) => r.currency === 'INR').reduce((s, r) => s + r.total, 0);

  const shown = (plan?.rows ?? []).filter((r) =>
    filter === 'all'
      ? true
      : filter === 'ready'
        ? r.status === 'ready'
        : filter === 'duplicate'
          ? r.status === 'duplicate'
          : r.status === 'error' || (r.status === 'ready' && r.warnings.length > 0),
  );

  const save = async () => {
    if (!plan || (!ready.length && !plan.clientUpdates.length)) return;
    setSaving(0);
    setError(null);
    try {
      const result = ready.length
        ? await importRecords(
            plan.newClients,
            ready.map((r) => r.invoice!),
            (n) => setSaving(n),
          )
        : { invoices: 0, clients: 0, skipped: 0 };
      plan.clientUpdates.forEach((c) => saveClient(c));
      setDone({ ...result, updated: plan.clientUpdates.length });
      setPlan(null);
    } catch (e) {
      setError(`Not saved: ${e instanceof Error ? e.message : String(e)}. Nothing was lost; you can try again.`);
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      {done && (
        <section className="card import-done">
          <h2 className="card-title">Saved to Cloudflare.</h2>
          <p>
            {done.invoices} invoice{done.invoices === 1 ? '' : 's'}
            {done.clients ? ` and ${done.clients} new client${done.clients === 1 ? '' : 's'}` : ''} added
            {done.updated ? `; ${done.updated} client${done.updated === 1 ? '' : 's'} updated with full name, address and email` : ''}
            {done.skipped ? `; ${done.skipped} were already there and left unchanged` : ''}. Past invoices now count in the register, Overview
            totals and Excel exports, and new invoice numbers continue after them.
          </p>
          <div className="row-actions">
            <button className="btn btn-primary" onClick={() => go('/invoices')}>
              Open the register
            </button>
            <button className="btn" onClick={() => (setDone(null), input.current?.click())}>
              Import another file
            </button>
          </div>
        </section>
      )}

      <section className="card import-drop">
        <input
          ref={input}
          type="file"
          accept=".xlsx,.xls,.xlsm,.csv"
          multiple
          hidden
          onChange={(e) => void pick(e.target.files)}
        />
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
          <strong>{reading ? 'Reading…' : files.length ? 'Choose other files' : 'Choose Excel files'}</strong>
          <span>or drop them here. You can pick several months at once. The file stays on this device; only the rows you approve are saved.</span>
        </div>
        <details className="import-help">
          <summary>Which columns are read?</summary>
          <p>
            One row per invoice, with a header row. Needed: <b>Invoice Number</b>, <b>Invoice Date</b>, <b>Client</b> and an amount (
            <b>Invoice Amount</b> and/or <b>Taxable value</b>). Also read when present: GSTIN, Invoice Name, Currency, GST or CGST/SGST/IGST,
            TDS, Year and Month. Common spellings such as "Invoice No", "Customer" or "Total" are recognised.
          </p>
        </details>
        {error && (
          <p className="auth-error import-error" role="alert">
            {error}
          </p>
        )}
      </section>

      {plan && (
        <>
          <section className="card import-summary">
            <div className="import-stats">
              <Stat label="Ready to save" value={counts.ready} tone="ok" />
              <Stat label="Check the note" value={counts.warn} tone="warn" />
              <Stat label="Cannot import" value={counts.error} tone="bad" />
              <Stat label="Already saved" value={counts.duplicate} />
            </div>
            <p className="muted">
              From {files.join(', ')}.{' '}
              {plan.newClients.length > 0 && `${plan.newClients.length} new client${plan.newClients.length === 1 ? '' : 's'} will be added. `}
              {plan.clientUpdates.length > 0 && `${plan.clientUpdates.length} existing client${plan.clientUpdates.length === 1 ? '' : 's'} will get their full name, address or email. `}
              Ready INR invoices total {money(inrTotal)}.
            </p>
            {plan.columns.map((c) => (
              <p key={c.file + c.sheet} className="field-hint">
                {c.file} › {c.sheet}: read {c.found.map((f) => FIELD_LABEL[f]).join(', ')}.
              </p>
            ))}
            {plan.skippedSheets.length > 0 && <p className="field-hint">No invoice table found in: {plan.skippedSheets.join(', ')}.</p>}
            <div className="row-actions">
              <button className="btn btn-primary" disabled={(!counts.ready && !plan.clientUpdates.length) || saving !== null} onClick={() => void save()}>
                {saving !== null
                  ? `Saving… ${saving}/${counts.ready}`
                  : counts.ready
                    ? `Save ${counts.ready} invoice${counts.ready === 1 ? '' : 's'} to Cloudflare`
                    : `Update ${plan.clientUpdates.length} client${plan.clientUpdates.length === 1 ? '' : 's'}`}
              </button>
              <button className="btn btn-ghost" disabled={saving !== null} onClick={() => (setPlan(null), setFiles([]))}>
                Cancel
              </button>
            </div>
          </section>

          {plan.rows.length > 0 && (
            <section className="card card-flush">
              <div className="import-filter" role="tablist">
                {(
                  [
                    ['all', `All ${plan.rows.length}`],
                    ['ready', `Ready ${counts.ready}`],
                    ['attention', `Needs a look ${counts.warn + counts.error}`],
                    ['duplicate', `Already saved ${counts.duplicate}`],
                  ] as [Filter, string][]
                ).map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                    {label}
                  </button>
                ))}
              </div>
              <ul className="import-rows">
                {shown.map((r) => (
                  <RowItem key={r.key} r={r} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={`import-stat${tone ? ` ${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function RowItem({ r }: { r: ImportRow }) {
  const status =
    r.status === 'error' ? 'Cannot import' : r.status === 'duplicate' ? 'Already saved' : r.warnings.length ? 'Ready · check note' : 'Ready';
  const tone = r.status === 'error' ? 'bad' : r.status === 'duplicate' ? '' : r.warnings.length ? 'warn' : 'ok';
  return (
    <li className="import-row">
      <div className="import-row-top">
        <span className="mono import-num">{r.number}</span>
        <span className={`import-badge ${tone}`}>{status}</span>
      </div>
      <div className="import-row-mid">
        <span>
          {r.clientName || '—'}
          {r.newClient && r.status === 'ready' && <em> · new client</em>}
        </span>
        <span className="import-amt">{money(r.total, r.currency)}</span>
      </div>
      <div className="import-row-meta">
        {r.date || 'no date'} · taxable {money(r.taxable, r.currency)} · GST {money(r.gst, r.currency)} · {r.sheet} row {r.row}
      </div>
      {[...r.errors, ...r.warnings].map((m) => (
        <p key={m} className={`import-note ${r.errors.includes(m) ? 'bad' : 'warn'}`}>
          {m}
        </p>
      ))}
    </li>
  );
}
