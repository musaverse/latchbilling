import { useRef, useState, type CSSProperties } from 'react';
import { Modal } from '../components/Modal';
import { PayeeForm } from '../components/PayeeForm';
import { TeamSetup, type SetupRow } from '../components/TeamSetup';
import { Empty, PageHeader } from '../components/ui';
import { inr, todayIso } from '../lib/format';
import { readTeamSheet } from '../lib/importTeam';
import { DEFAULT_PROF_TAX, KINDS, PRIVATE_KINDS, takeHome } from '../lib/payments';
import { useStore } from '../lib/store';
import type { Payee, PayeeKind } from '../lib/types';

/** The people and companies Latch pays: employees, consultants, vendors, landlord. */
export function Team() {
  const { payees, payments, savePayee, deletePayee, me } = useStore();
  const owner = me.role === 'owner';
  const [editing, setEditing] = useState<Payee | 'new' | null>(null);
  const [kind, setKind] = useState<PayeeKind | 'all'>('all');
  const [setup, setSetup] = useState<{ title: string; rows: SetupRow[]; fresh: boolean } | null>(null);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const isTeam = (p: Payee) => p.kind === 'employee' || p.kind === 'consultant';
  const needSetup = payees.filter((p) => p.active && isTeam(p) && !(p.monthlyAmount > 0));

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      const plan = await readTeamSheet(file, payees);
      if (plan.rows.length === 0) return alert(`No team members were found in ${plan.file}.`);
      setSetup({
        title: `Team from ${plan.file}`,
        fresh: true,
        rows: plan.rows.map((r) => ({ key: r.key, payee: r.payee, note: r.existingId ? 'Already saved: details updated from the sheet' : 'New', warnings: r.warnings })),
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const kinds = KINDS.filter((k) => owner || !PRIVATE_KINDS.includes(k.key)).filter((k) => payees.some((p) => p.kind === k.key));
  const list = payees.filter((p) => kind === 'all' || p.kind === kind).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const year = todayIso().slice(0, 4);
  const paidThisYear = (id: string) => payments.filter((p) => p.payeeId === id && p.date.startsWith(year)).reduce((s, p) => s + p.amount, 0);
  const monthlyTeam = payees.filter((p) => p.active && (p.kind === 'employee' || p.kind === 'consultant')).reduce((s, p) => s + p.monthlyAmount, 0);

  return (
    <>
      <PageHeader
        intro="Team & payees"
        title="Everyone we pay, saved once."
        subtitle={
          owner
            ? `Salaried staff and consultants are kept apart. Monthly team cost: ${inr(monthlyTeam)}.`
            : 'Vendors, landlord and others. Employees and consultants are visible to the owner only.'
        }
        actions={
          <>
            {owner && (
              <>
                <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => void upload(e.target.files?.[0])} />
                <button className="btn btn-ghost" disabled={reading} onClick={() => fileRef.current?.click()} title="The team joining sheet: Full Name, Designation, Date of Joining, PAN, bank details…">
                  {reading ? 'Reading…' : 'Upload team sheet'}
                </button>
              </>
            )}
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              New payee
            </button>
          </>
        }
      />

      {owner && needSetup.length > 0 && (
        <div className="card setup-nudge">
          <div>
            <b>
              {needSetup.length === 1 ? `${needSetup[0].name} needs` : `${needSetup.length} team members need`} a salary or fee
            </b>
            <span className="muted">Pick employee or consultant and enter the monthly amount, so payroll can fill them in.</span>
          </div>
          <button
            className="btn btn-primary"
            onClick={() => setSetup({ title: 'Set up team members', fresh: false, rows: needSetup.map((p) => ({ key: p.id, payee: p })) })}
          >
            Set up
          </button>
        </div>
      )}

      {kinds.length > 1 && (
        <div className="pill-tabs pill-tabs-bare" role="tablist">
          <button className={kind === 'all' ? 'on' : ''} onClick={() => setKind('all')}>
            All {payees.length}
          </button>
          {kinds.map((k) => (
            <button key={k.key} className={kind === k.key ? 'on' : ''} onClick={() => setKind(k.key)}>
              {k.plural} {payees.filter((p) => p.kind === k.key).length}
            </button>
          ))}
        </div>
      )}

      {list.length === 0 ? (
        <Empty title="No one here yet.">
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            Add the first payee
          </button>
        </Empty>
      ) : (
        <div className="client-grid">
          {list.map((p, i) => (
            <article className={`card client payee${p.active ? '' : ' inactive'}`} key={p.id} style={{ '--i': i } as CSSProperties}>
              <div className="client-head">
                <span className={`feed-mark kind-${p.kind}`}>{p.name.slice(0, 2).toUpperCase()}</span>
                <div className="client-names">
                  <h2>{p.name}</h2>
                  <div className="muted">{[p.role, KINDS.find((k) => k.key === p.kind)?.plural.replace(/s$/, '')].filter(Boolean).join(' · ')}</div>
                </div>
                {!p.active && <span className="badge">Inactive</span>}
              </div>
              <dl className="kv">
                {p.monthlyAmount > 0 && (
                  <>
                    <dt>{p.kind === 'employee' ? 'Salary' : p.kind === 'consultant' ? 'Fee' : p.kind === 'landlord' ? 'Rent' : 'Monthly'}</dt>
                    <dd>{inr(p.monthlyAmount)}</dd>
                  </>
                )}
                {p.kind === 'employee' && (
                  <>
                    <dt>Prof. tax</dt>
                    <dd>{inr(p.profTax ?? DEFAULT_PROF_TAX)}</dd>
                  </>
                )}
                {(p.kind !== 'employee' || p.tdsRate > 0) && (
                  <>
                    <dt>TDS</dt>
                    <dd>{p.tdsRate ? `${p.tdsRate}%${p.tdsSection ? ` · ${p.tdsSection}` : ''}` : 'None'}</dd>
                  </>
                )}
                {isTeam(p) && p.monthlyAmount > 0 && (
                  <>
                    <dt>Paid out</dt>
                    <dd>{inr(takeHome(p))}</dd>
                  </>
                )}
                {(p.pan || p.gstin) && (
                  <>
                    <dt>{p.gstin ? 'GSTIN' : 'PAN'}</dt>
                    <dd className="mono">{p.gstin || p.pan}</dd>
                  </>
                )}
                <dt>Paid in {year}</dt>
                <dd>{inr(paidThisYear(p.id))}</dd>
              </dl>
              <div className="client-actions">
                <button className="btn btn-ghost" onClick={() => setEditing(p)}>
                  Edit
                </button>
                <button
                  className="btn btn-ghost danger"
                  onClick={() => {
                    if (!confirm(`Delete ${p.name}?`)) return;
                    if (!deletePayee(p.id)) alert(`${p.name} has payments, so they can't be deleted. Edit them and untick Active instead.`);
                  }}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {setup && (
        <Modal title={setup.title} onClose={() => setSetup(null)}>
          <TeamSetup
            rows={setup.rows}
            saveLabel={(n) => (setup.fresh ? `Save ${n} ${n === 1 ? 'person' : 'people'}` : 'Save')}
            onCancel={() => setSetup(null)}
            onSave={(list) => {
              list.forEach(savePayee);
              setSetup(null);
              if (setup.fresh) setKind('all');
            }}
          />
        </Modal>
      )}

      {editing && (
        <Modal title={editing === 'new' ? 'New payee' : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <PayeeForm
            initial={editing === 'new' ? undefined : editing}
            owner={owner}
            onCancel={() => setEditing(null)}
            onSave={(p) => {
              savePayee(p);
              setEditing(null);
            }}
          />
        </Modal>
      )}
    </>
  );
}
