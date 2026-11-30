import { useState, type CSSProperties } from 'react';
import { Modal } from '../components/Modal';
import { PayeeForm } from '../components/PayeeForm';
import { Empty, PageHeader } from '../components/ui';
import { inr, todayIso } from '../lib/format';
import { KINDS, PRIVATE_KINDS } from '../lib/payments';
import { useStore } from '../lib/store';
import type { Payee, PayeeKind } from '../lib/types';

/** The people and companies Latch pays: employees, consultants, vendors, landlord. */
export function Team() {
  const { payees, payments, savePayee, deletePayee, me } = useStore();
  const owner = me.role === 'owner';
  const [editing, setEditing] = useState<Payee | 'new' | null>(null);
  const [kind, setKind] = useState<PayeeKind | 'all'>('all');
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
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            New payee
          </button>
        }
      />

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
                    <dt>{p.kind === 'employee' ? 'Salary' : p.kind === 'landlord' ? 'Rent' : 'Monthly'}</dt>
                    <dd>{inr(p.monthlyAmount)}</dd>
                  </>
                )}
                <dt>TDS</dt>
                <dd>{p.tdsRate ? `${p.tdsRate}%${p.tdsSection ? ` · ${p.tdsSection}` : ''}` : 'None'}</dd>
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
