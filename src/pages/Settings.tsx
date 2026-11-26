import { useState } from 'react';
import { Field, PageHeader } from '../components/ui';
import { STATES, formatInvoiceNumber, fyCode, isValidGstin, nextSeq, stateFromGstin } from '../lib/gst';
import { todayIso } from '../lib/format';
import { useStore } from '../lib/store';
import { signOut } from './SignIn';
import type { BankDetails, Company } from '../lib/types';

export function Settings() {
  const { company, invoices, saveCompany, me } = useStore();
  const [c, setC] = useState<Company>(company);
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<Company>) => {
    setSaved(false);
    setC((prev) => ({ ...prev, ...patch }));
  };
  const setBank = (patch: Partial<BankDetails>) => set({ bank: { ...c.bank, ...patch } });
  const gstinBad = !isValidGstin(c.gstin);
  const today = todayIso();
  const thisFy = fyCode(today);
  const startSeq = c.startFy === thisFy ? c.startSeq : 1;

  return (
    <>
      <PageHeader
        intro="Settings"
        title="The details on every paper."
        subtitle="Company, bank and numbering details printed on each invoice."
        actions={
          <>
            {saved && <span className="saved">Saved</span>}
            <button
              className="btn btn-primary"
              disabled={gstinBad}
              onClick={() => {
                saveCompany(c);
                setSaved(true);
              }}
            >
              Save settings
            </button>
          </>
        }
      />

      <div className="settings">
        <section className="card">
          <h2 className="card-title">Company</h2>
          <div className="grid-2">
            <Field label="Company name" wide>
              <input className="input" value={c.name} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Address" wide>
              <textarea className="input" rows={2} value={c.address} onChange={(e) => set({ address: e.target.value })} />
            </Field>
            <Field label="Email">
              <input className="input" value={c.email} onChange={(e) => set({ email: e.target.value })} />
            </Field>
            <Field label="Website">
              <input className="input" value={c.website} onChange={(e) => set({ website: e.target.value })} />
            </Field>
            <Field label="GSTIN" hint={gstinBad ? <span className="error">Enter a valid 15-character GSTIN</span> : undefined}>
              <input
                className={`input mono${gstinBad ? ' invalid' : ''}`}
                value={c.gstin}
                maxLength={15}
                onChange={(e) => {
                  const gstin = e.target.value.toUpperCase();
                  const s = stateFromGstin(gstin);
                  set({ gstin, ...(s ? { stateCode: s } : {}) });
                }}
              />
            </Field>
            <Field label="Registered state">
              <select className="input" value={c.stateCode} onChange={(e) => set({ stateCode: e.target.value })}>
                {Object.entries(STATES).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Signatory line">
              <input className="input" value={c.signatory} onChange={(e) => set({ signatory: e.target.value })} />
            </Field>
            <Field label="Footer note">
              <input className="input" value={c.footerNote} onChange={(e) => set({ footerNote: e.target.value })} />
            </Field>
            <Field label="CIN (optional)" hint="Corporate Identification Number, printed under the GSTIN.">
              <input className="input mono" value={c.cin ?? ''} maxLength={21} onChange={(e) => set({ cin: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Phone (optional)">
              <input className="input" value={c.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} />
            </Field>
            <div className="field field-wide">
              <span className="field-label">Signature</span>
              <div className="sig-row">
                <div className="sig-box">{c.signature ? <img src={c.signature} alt="Signature" /> : <span className="muted">No signature yet</span>}</div>
                <label className="btn">
                  {c.signature ? 'Replace' : 'Upload'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      try {
                        set({ signature: await signatureFromFile(f) });
                      } catch (err) {
                        alert(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  />
                </label>
                {c.signature && (
                  <button className="btn btn-ghost danger" onClick={() => set({ signature: '' })}>
                    Remove
                  </button>
                )}
              </div>
              <span className="field-hint">Printed above "{c.signatory}" on every invoice. A dark signature on white paper works best; the white is removed. Click Save after changing.</span>
            </div>
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Bank details</h2>
          <div className="grid-2">
            <Field label="Name of the bank">
              <input className="input" value={c.bank.bankName} onChange={(e) => setBank({ bankName: e.target.value })} />
            </Field>
            <Field label="Name of the account">
              <input className="input" value={c.bank.accountName} onChange={(e) => setBank({ accountName: e.target.value })} />
            </Field>
            <Field label="Branch address" wide>
              <input className="input" value={c.bank.branch} onChange={(e) => setBank({ branch: e.target.value })} />
            </Field>
            <Field label="Account number">
              <input className="input mono" value={c.bank.accountNumber} onChange={(e) => setBank({ accountNumber: e.target.value })} />
            </Field>
            <Field label="Account type">
              <input className="input" value={c.bank.accountType} onChange={(e) => setBank({ accountType: e.target.value })} />
            </Field>
            <Field label="IFSC code">
              <input className="input mono" value={c.bank.ifsc} onChange={(e) => setBank({ ifsc: e.target.value })} />
            </Field>
            <Field label="Swift code">
              <input className="input mono" value={c.bank.swift} onChange={(e) => setBank({ swift: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Numbering &amp; defaults</h2>
          <div className="grid-2">
            <Field label="Number prefix" hint={`Next number will be ${formatInvoiceNumber(c, today, nextSeq(invoices, today, c))}`}>
              <input className="input mono" value={c.numberPrefix} onChange={(e) => set({ numberPrefix: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Digits in running number">
              <input
                className="input"
                type="number"
                min={3}
                max={8}
                value={c.numberDigits}
                onChange={(e) => set({ numberDigits: Number(e.target.value) })}
              />
            </Field>
            <Field label="Start numbering from" hint="This financial year only. Enter the number after the last invoice in your Excel register.">
              <input
                className="input"
                type="number"
                min={1}
                value={startSeq}
                onChange={(e) => set({ startSeq: Math.max(1, Math.floor(Number(e.target.value)) || 1), startFy: thisFy })}
              />
            </Field>
            <Field label="Default GST rate (%)">
              <input className="input" type="number" value={c.defaultTaxRate} onChange={(e) => set({ defaultTaxRate: Number(e.target.value) })} />
            </Field>
            <Field label="Default TDS rate (%)">
              <input className="input" type="number" value={c.defaultTdsRate} onChange={(e) => set({ defaultTdsRate: Number(e.target.value) })} />
            </Field>
            <Field label="Default HSN / SAC">
              <input className="input mono" value={c.defaultHsn} onChange={(e) => set({ defaultHsn: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="card card-muted">
          <h2 className="card-title">Your sign-in</h2>
          <p className="muted">
            Signed in as <strong>{me.name}</strong> ({me.email}). Everything is saved in Cloudflare and shared with the
            other approved people. Nothing is kept in this browser.
          </p>
          <div className="row-actions">
            <a className="btn" href="/api/setup/start">
              Change PIN
            </a>
            <button className="btn danger" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </section>
      </div>
    </>
  );
}

/** Shrinks an uploaded signature, turns the paper transparent and returns a PNG data URL. */
async function signatureFromFile(file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024) throw new Error('That image is larger than 5 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not open that image.'));
      i.src = url;
    });
    const scale = Math.min(1, 600 / img.width, 240 / img.height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const lum = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
      const ink = Math.max(0, Math.min(255, ((235 - lum) * 255) / 170));
      px[i + 3] = Math.round((ink * px[i + 3]) / 255);
      px[i] = 17;
      px[i + 1] = 19;
      px[i + 2] = 17;
    }
    ctx.putImageData(data, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
