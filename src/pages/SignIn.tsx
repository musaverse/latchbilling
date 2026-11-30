import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Climb, LatchSymbol } from '../components/Brand';
import { api, ApiError, SIGNED_OUT_EVENT } from '../lib/api';
import { DEMO, StoreProvider, type Me } from '../lib/store';

const EMAIL_KEY = 'latchbilling.email';

export async function signOut(): Promise<void> {
  if (DEMO) return alert('This is a demo: there is nothing to sign out of.');
  try {
    await api('/api/logout', 'POST', {});
  } finally {
    location.hash = '/';
    location.reload();
  }
}

function rememberedEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Decides between the sign-in screen, PIN setup and the app. */
export function Gate({ children }: { children: ReactNode }) {
  if (DEMO) return <StoreProvider me={{ email: 'demo@latchinfinity.com', name: 'Demo', role: 'owner' }}>{children}</StoreProvider>;
  return <RealGate>{children}</RealGate>;
}

function RealGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'out' | 'setup' | { me: Me }>(() => (location.hash.startsWith('#/setup') ? 'setup' : 'checking'));

  useEffect(() => {
    if (state !== 'checking') return;
    api<Me>('/api/me')
      .then((me) => setState({ me }))
      .catch(() => setState('out'));
  }, [state]);

  useEffect(() => {
    const onHash = () => setState((s) => (s === 'setup' && !location.hash.startsWith('#/setup') ? 'checking' : s));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const out = () => setState('out');
    window.addEventListener(SIGNED_OUT_EVENT, out);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, out);
  }, []);

  if (state === 'checking') return <div className="boot" />;
  if (state === 'setup') return <SetPin onDone={(me) => ((location.hash = '/'), setState({ me }))} />;
  if (state === 'out') return <SignIn onDone={(me) => setState({ me })} />;
  return <StoreProvider me={state.me}>{children}</StoreProvider>;
}

function AuthFrame({ intro, title, children }: { intro: string; title: string; children: ReactNode }) {
  return (
    <div className="auth">
      <Climb width={900} height={260} bands={7} at={0.55} className="auth-climb" />
      <div className="auth-card">
        <div className="auth-brand">
          <LatchSymbol size={34} color="#B1F7BB" />
          <span>
            <strong>Latch Billing</strong>
            <small>Latch Infinity</small>
          </span>
        </div>
        <p className="intro-text auth-intro">{intro}</p>
        <h1 className="display auth-title">{title}</h1>
        {children}
      </div>
    </div>
  );
}

function PinInput({ value, onChange, autoFocus, label, autoComplete }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; label: string; autoComplete: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="input input-lg auth-pin"
        type="password"
        inputMode="numeric"
        pattern="\d{6}"
        maxLength={6}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder="••••••"
        required
      />
    </label>
  );
}

function SignIn({ onDone }: { onDone: (me: Me) => void }) {
  const [email, setEmail] = useState(rememberedEmail);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinRef = useRef<HTMLDivElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pin.length !== 6) return setError('Enter your 6-digit PIN.');
    setBusy(true);
    setError(null);
    try {
      await api('/api/login', 'POST', { email: email.trim(), pin });
      try {
        localStorage.setItem(EMAIL_KEY, email.trim());
      } catch {
        /* ignore */
      }
      onDone(await api<Me>('/api/me'));
    } catch (err) {
      setPin('');
      setError(err instanceof ApiError ? err.message : 'Could not sign in.');
      pinRef.current?.querySelector('input')?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame intro="Sign in" title="Welcome back.">
      <form className="auth-form" onSubmit={submit}>
        <label className="field">
          <span className="field-label">Email</span>
          <input
            className="input input-lg"
            type="email"
            autoComplete="username"
            autoFocus={!email}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@latchinfinity.com"
            required
          />
        </label>
        <div ref={pinRef}>
          <PinInput label="6-digit PIN" value={pin} onChange={setPin} autoFocus={!!email} autoComplete="current-password" />
        </div>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-mint btn-lg auth-submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-foot">
        First time, or forgot your PIN? <a href="/api/setup/start">Set a PIN with an email code</a>
      </p>
    </AuthFrame>
  );
}

function SetPin({ onDone }: { onDone: (me: Me) => void }) {
  const [who, setWho] = useState<{ email: string; name: string; hasPin: boolean } | 'loading' | 'denied'>('loading');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ email: string; name: string; hasPin: boolean }>('/api/setup/me')
      .then(setWho)
      .catch(() => setWho('denied'));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pin.length !== 6) return setError('The PIN must be 6 digits.');
    if (pin !== again) return setError('The two PINs do not match.');
    setBusy(true);
    setError(null);
    try {
      await api('/api/setup/pin', 'POST', { pin });
      if (typeof who === 'object') {
        try {
          localStorage.setItem(EMAIL_KEY, who.email);
        } catch {
          /* ignore */
        }
      }
      onDone(await api<Me>('/api/me'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the PIN.');
    } finally {
      setBusy(false);
    }
  };

  if (who === 'loading') return <div className="boot" />;
  if (who === 'denied') {
    return (
      <AuthFrame intro="Set your PIN" title="Confirm your email first.">
        <p className="auth-text">To set or change a PIN, confirm your email with a one-time code.</p>
        <a className="btn btn-mint btn-lg auth-submit" href="/api/setup/start">
          Send me an email code
        </a>
        <p className="auth-foot">
          <a href="#/">Back to sign in</a>
        </p>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame intro={who.hasPin ? 'Change your PIN' : 'Set your PIN'} title={`Hi ${who.name}.`}>
      <p className="auth-text">
        Email confirmed: <strong>{who.email}</strong>. Choose a 6-digit PIN you will use to sign in. Avoid easy ones like 123456 or your birthday.
      </p>
      <form className="auth-form" onSubmit={submit}>
        <PinInput label="New PIN" value={pin} onChange={setPin} autoFocus autoComplete="new-password" />
        <PinInput label="Type it again" value={again} onChange={setAgain} autoComplete="new-password" />
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-mint btn-lg auth-submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save PIN and sign in'}
        </button>
      </form>
      {who.hasPin && <p className="auth-foot">Saving a new PIN signs you out on every other device.</p>}
    </AuthFrame>
  );
}
