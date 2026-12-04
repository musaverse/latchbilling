import { useState } from 'react';
import { inr } from '../lib/format';
import { DEFAULT_PROF_TAX, KINDS, takeHome } from '../lib/payments';
import type { Payee } from '../lib/types';

/** Employee: salary less ₹200 professional tax. Consultant: fee less 10% TDS (194J). */
export function asKind(p: Payee, kind: 'employee' | 'consultant'): Payee {
  if (p.kind === kind) return p;
  const k = KINDS.find((x) => x.key === kind)!;
  return { ...p, kind, tdsRate: k.tds[0], tdsSection: k.tds[1], profTax: kind === 'employee' ? (p.profTax ?? DEFAULT_PROF_TAX) : p.profTax };
}

export interface SetupRow {
  key: string;
  payee: Payee;
  note?: string;
  warnings?: string[];
}

/**
 * The two things to set for each team member: employee or consultant, and the
 * monthly salary or fee. Everything else comes from the team sheet.
 */
export function TeamSetup({ rows, saveLabel, onSave, onCancel }: { rows: SetupRow[]; saveLabel: (n: number) => string; onSave: (list: Payee[]) => void; onCancel: () => void }) {
  const [list, setList] = useState(rows);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const set = (key: string, f: (p: Payee) => Payee) => setList((l) => l.map((r) => (r.key === key ? { ...r, payee: f(r.payee) } : r)));
  const chosen = list.filter((r) => !skip.has(r.key));

  return (
    <div className="form">
      <ul className="setup-list">
        {list.map((r) => {
          const p = r.payee;
          const off = skip.has(r.key);
          return (
            <li key={r.key} className={off ? 'off' : ''}>
              <label className="setup-who">
                <input
                  type="checkbox"
                  checked={!off}
                  onChange={(e) =>
                    setSkip((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.delete(r.key);
                      else n.add(r.key);
                      return n;
                    })
                  }
                />
                <span>
                  <b>{p.name}</b>
                  <small>{[p.role, r.note].filter(Boolean).join(' · ')}</small>
                  {r.warnings?.map((w) => (
                    <small key={w} className="warn">
                      {w}
                    </small>
                  ))}
                </span>
              </label>
              <div className="setup-controls">
                <div className="seg" role="radiogroup" aria-label={`${p.name}: employee or consultant`}>
                  {(['employee', 'consultant'] as const).map((k) => (
                    <button type="button" key={k} role="radio" aria-checked={p.kind === k} className={p.kind === k ? 'on' : ''} disabled={off} onClick={() => set(r.key, (x) => asKind(x, k))}>
                      {k === 'employee' ? 'Employee' : 'Consultant'}
                    </button>
                  ))}
                </div>
                <label className="setup-amount">
                  <span>{p.kind === 'employee' ? 'Salary / month' : 'Fee / month'}</span>
                  <input
                    className="input num"
                    type="number"
                    min={0}
                    inputMode="numeric"
                    placeholder="₹"
                    disabled={off}
                    value={p.monthlyAmount || ''}
                    onChange={(e) => set(r.key, (x) => ({ ...x, monthlyAmount: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </label>
                <small className="setup-net">
                  {p.monthlyAmount > 0
                    ? `Pays ${inr(takeHome(p))} · ${p.kind === 'employee' ? `less ${inr(p.profTax ?? DEFAULT_PROF_TAX)} prof. tax` : `less ${p.tdsRate}% TDS`}`
                    : p.kind === 'employee'
                      ? `Less ${inr(p.profTax ?? DEFAULT_PROF_TAX)} prof. tax`
                      : `Less ${p.tdsRate}% TDS`}
                </small>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={chosen.length === 0} onClick={() => onSave(chosen.map((r) => r.payee))}>
          {saveLabel(chosen.length)}
        </button>
      </div>
    </div>
  );
}
