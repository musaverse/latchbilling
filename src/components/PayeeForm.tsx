import { useState } from 'react';
import { Field } from './ui';
import { DEFAULT_PROF_TAX, KINDS, PRIVATE_KINDS } from '../lib/payments';
import { isValidGstin } from '../lib/gst';
import { safeUrl } from '../lib/importTeam';
import { todayIso, uid } from '../lib/format';
import type { Payee, PayeeKind, PayeeProfile } from '../lib/types';

/** Personal details from the team joining sheet; `link` ones are uploaded files. */
const PROFILE_FIELDS: { key: keyof PayeeProfile; label: string; type?: 'date' | 'link'; wide?: boolean }[] = [
  { key: 'dob', label: 'Date of birth', type: 'date' },
  { key: 'gender', label: 'Gender' },
  { key: 'bloodGroup', label: 'Blood group' },
  { key: 'qualification', label: 'Highest qualification' },
  { key: 'permanentAddress', label: 'Permanent address', wide: true },
  { key: 'currentAddress', label: 'Current address', wide: true },
  { key: 'emergencyName', label: 'Emergency contact' },
  { key: 'emergencyPhone', label: 'Emergency number' },
  { key: 'aadhaar', label: 'Aadhaar number' },
  { key: 'passport', label: 'Passport number' },
  { key: 'photoUrl', label: 'Photo', type: 'link' },
  { key: 'aadhaarUrl', label: 'Aadhaar file', type: 'link' },
  { key: 'panUrl', label: 'PAN card file', type: 'link' },
  { key: 'passportUrl', label: 'Passport file', type: 'link' },
  { key: 'linkedin', label: 'LinkedIn', type: 'link', wide: true },
];

interface Props {
  initial?: Payee;
  owner: boolean;
  onSave: (p: Payee) => void;
  onCancel: () => void;
}

export function PayeeForm({ initial, owner, onSave, onCancel }: Props) {
  const kinds = KINDS.filter((k) => owner || !PRIVATE_KINDS.includes(k.key));
  const [p, setP] = useState<Payee>(
    initial ?? {
      id: uid(),
      kind: kinds[0].key,
      name: '',
      role: '',
      pan: '',
      gstin: '',
      email: '',
      phone: '',
      monthlyAmount: 0,
      tdsRate: kinds[0].tds[0],
      tdsSection: kinds[0].tds[1],
      bankName: '',
      accountNumber: '',
      ifsc: '',
      since: todayIso(),
      active: true,
      ...(kinds[0].key === 'employee' && { profTax: DEFAULT_PROF_TAX }),
    },
  );
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Payee>) => setP((x) => ({ ...x, ...patch }));
  const setKind = (kind: PayeeKind) => {
    const k = KINDS.find((x) => x.key === kind)!;
    set({ kind, tdsRate: k.tds[0], tdsSection: k.tds[1], ...(kind === 'employee' && p.profTax == null && { profTax: DEFAULT_PROF_TAX }) });
  };
  const setProfile = (key: keyof PayeeProfile, value: string) => setP((x) => ({ ...x, profile: { ...x.profile, [key]: value } }));
  const isTeam = p.kind === 'employee' || p.kind === 'consultant';
  const hasProfile = Object.values(p.profile ?? {}).some(Boolean);

  const panBad = p.pan.trim() !== '' && !/^[A-Z]{5}\d{4}[A-Z]$/.test(p.pan.trim().toUpperCase());
  const gstinBad = p.gstin.trim() !== '' && !isValidGstin(p.gstin);
  const valid = p.name.trim() && !panBad && !gstinBad;
  const amountLabel = p.kind === 'employee' ? 'Monthly salary (₹)' : p.kind === 'consultant' ? 'Monthly fee (₹)' : p.kind === 'landlord' ? 'Monthly rent (₹)' : 'Usual amount (₹)';

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (valid) onSave({ ...p, name: p.name.trim(), pan: p.pan.trim().toUpperCase(), gstin: p.gstin.trim().toUpperCase(), ifsc: p.ifsc.trim().toUpperCase() });
      }}
    >
      <div className="grid-2">
        <Field label="Type">
          <select className="input" value={p.kind} onChange={(e) => setKind(e.target.value as PayeeKind)} autoFocus>
            {kinds.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Name">
          <input className={`input${tried && !p.name.trim() ? ' invalid' : ''}`} value={p.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={p.kind === 'employee' || p.kind === 'consultant' ? 'Role' : 'Supplies'} hint="e.g. Designer, Printing, Office rent">
          <input className="input" value={p.role} onChange={(e) => set({ role: e.target.value })} />
        </Field>
        <Field label={amountLabel} hint="Used to fill in payroll each month; 0 if it varies">
          <input className="input num" type="number" min={0} value={p.monthlyAmount || ''} onChange={(e) => set({ monthlyAmount: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        {p.kind === 'employee' && (
          <Field label="Professional tax (₹ / month)" hint="Kept back from each salary and paid to the state">
            <input className="input num" type="number" min={0} max={2500} value={p.profTax ?? DEFAULT_PROF_TAX} onChange={(e) => set({ profTax: Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
        )}
        <Field label="TDS rate (%)" hint={p.kind === 'employee' ? 'Usually 0: salaries are paid in full less professional tax' : 'Usually 10% for professional fees and rent, 1–2% for contractors'}>
          <input className="input num" type="number" min={0} max={40} step="0.5" value={p.tdsRate} onChange={(e) => set({ tdsRate: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label="TDS section" hint="192 salary · 194J professional · 194C contract · 194-I rent">
          <input className="input mono" value={p.tdsSection} onChange={(e) => set({ tdsSection: e.target.value })} />
        </Field>
        <Field label="PAN" hint={panBad ? <span className="error">PAN looks like ABCDE1234F</span> : undefined}>
          <input className={`input mono${tried && panBad ? ' invalid' : ''}`} maxLength={10} value={p.pan} onChange={(e) => set({ pan: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="GSTIN" hint={gstinBad ? <span className="error">Enter a valid 15-character GSTIN</span> : 'For vendors who charge GST'}>
          <input className={`input mono${tried && gstinBad ? ' invalid' : ''}`} maxLength={15} value={p.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={p.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label="Phone">
          <input className="input" value={p.phone} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
        <Field label="Bank name">
          <input className="input" value={p.bankName} onChange={(e) => set({ bankName: e.target.value })} />
        </Field>
        <Field label="Account number">
          <input className="input mono" value={p.accountNumber} onChange={(e) => set({ accountNumber: e.target.value })} />
        </Field>
        <Field label="IFSC">
          <input className="input mono" maxLength={11} value={p.ifsc} onChange={(e) => set({ ifsc: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={p.kind === 'employee' ? 'Joined on' : 'Since'}>
          <input className="input" type="date" value={p.since} onChange={(e) => set({ since: e.target.value })} />
        </Field>
        <label className="field field-wide check-line">
          <input type="checkbox" checked={p.active} onChange={(e) => set({ active: e.target.checked })} /> Active (include in payroll and suggestions)
        </label>
      </div>
      {isTeam && (
        <details className="form-more" open={hasProfile}>
          <summary>Personal details{p.profile?.submittedAt ? ` · from the team sheet, ${p.profile.submittedAt}` : ''}</summary>
          <div className="grid-2">
            {PROFILE_FIELDS.map((f) => {
              const v = p.profile?.[f.key] ?? '';
              const link = f.type === 'link' ? safeUrl(v) : '';
              return (
                <Field
                  key={f.key}
                  label={f.label}
                  wide={f.wide}
                  hint={
                    link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer">
                        Open
                      </a>
                    ) : undefined
                  }
                >
                  <input
                    className={`input${f.key === 'aadhaar' || f.key === 'passport' ? ' mono' : ''}`}
                    type={f.type === 'date' ? 'date' : f.type === 'link' ? 'url' : 'text'}
                    value={v}
                    placeholder={f.type === 'link' ? 'https://' : undefined}
                    onChange={(e) => setProfile(f.key, e.target.value)}
                  />
                </Field>
              );
            })}
          </div>
        </details>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Save
        </button>
      </div>
    </form>
  );
}
