import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LatchSymbol, Lines } from './components/Brand';
import { CommandBar } from './components/CommandBar';
import { Intro } from './components/Intro';
import { go, useRoute, type Route } from './lib/router';
import { DEMO, useStore } from './lib/store';
import { Clients } from './pages/Clients';
import { Composer } from './pages/Composer';
import { Dashboard } from './pages/Dashboard';
import { Invoices } from './pages/Invoices';
import { InvoiceView } from './pages/InvoiceView';
import { Settings } from './pages/Settings';
import { Import } from './pages/Import';
import { Payments } from './pages/Payments';
import { Team } from './pages/Team';
import { signOut } from './pages/SignIn';

const NAV: { href: string; label: string; match: Route['page'][]; icon: string; gap?: boolean }[] = [
  { href: '#/', label: 'Overview', match: ['dashboard'], icon: 'M3 15h5l2.5-5 3 8 2.5-5H21' },
  { href: '#/invoices', label: 'Invoices', match: ['invoices', 'invoice', 'import'], icon: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5' },
  { href: '#/invoices/new', label: 'New invoice', match: ['invoice-new', 'invoice-edit'], icon: 'M12 5v14M5 12h14' },
  { href: '#/clients', label: 'Clients', match: ['clients'], icon: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1a4 4 0 0 0-3-3.87M15 4.13a3.5 3.5 0 0 1 0 6.75' },
  { href: '#/payments', label: 'Payments', match: ['payments'], icon: 'M3 7h18v11H3zM3 11h18M7 15h3', gap: true },
  { href: '#/team', label: 'Team & payees', match: ['team'], icon: 'M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1M17 11h5M19.5 8.5v5' },
  { href: '#/settings', label: 'Settings', match: ['settings'], icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6', gap: true },
];

const TITLES: Record<Route['page'], string> = {
  dashboard: 'Overview',
  invoices: 'Invoices',
  invoice: 'Invoice',
  'invoice-new': 'New invoice',
  'invoice-edit': 'Edit invoice',
  clients: 'Clients',
  settings: 'Settings',
  import: 'Import past invoices',
  payments: 'Payments',
  team: 'Team & payees',
};

/** Phone tabs. The raised centre button starts a new invoice. */
const TABS: { href: string; label: string; match: Route['page'][]; icon: string }[] = [
  NAV[0],
  NAV[1],
  NAV[4],
  NAV[3],
];

/** Screens that take over the phone: they get a back button and their own bottom action bar instead of tabs. */
const DETAIL: Route['page'][] = ['invoice', 'invoice-new', 'invoice-edit'];

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case 'invoices':
      return <Invoices />;
    case 'invoice-new':
      return <Composer key={`new-${route.from ?? ''}-${route.client ?? ''}`} from={route.from} clientId={route.client} />;
    case 'invoice':
      return <InvoiceView id={route.id} />;
    case 'invoice-edit':
      return <Composer key={`edit-${route.id}`} id={route.id} />;
    case 'clients':
      return <Clients />;
    case 'settings':
      return <Settings />;
    case 'import':
      return <Import />;
    case 'payments':
      return <Payments />;
    case 'team':
      return <Team />;
    default:
      return <Dashboard />;
  }
}

export function App() {
  const route = useRoute();
  const { company, me } = useStore();
  const [askOpen, setAskOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ top: number; height: number; left: number; width: number } | null>(null);

  // The active marker slides between items rather than jumping.
  useLayoutEffect(() => {
    const measure = () => {
      const el = navRef.current?.querySelector<HTMLElement>('a.active');
      setPill(el ? { top: el.offsetTop, height: el.offsetHeight, left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [route.page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAskOpen((o) => !o);
      } else if (!typing && e.key === '/') {
        e.preventDefault();
        setAskOpen(true);
      } else if (!typing && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'n' && !document.querySelector('.modal, .cmd')) {
        go('/invoices/new');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const routeKey = route.page + ('id' in route ? route.id : '');
  const detail = DETAIL.includes(route.page);
  const back = () => (history.length > 1 ? history.back() : go(route.page === 'invoice' ? '/invoices' : '/'));

  return (
    <div className={`shell${detail ? ' shell-detail' : ''}`}>
      <Intro />
      <header className="topbar no-print">
        {detail ? (
          <button className="topbar-btn" onClick={back} aria-label="Back">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        ) : (
          <a href="#/" className="topbar-mark" aria-label="Overview">
            <LatchSymbol size={26} color="#B1F7BB" />
          </a>
        )}
        <span className="topbar-title" key={route.page}>
          {TITLES[route.page]}
        </span>
        <a className="topbar-btn topbar-settings" href="#/settings" aria-label="Settings">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6" />
          </svg>
        </a>
        <button className="topbar-btn" onClick={() => setAskOpen(true)} aria-label="Ask Latch">
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
        </button>
      </header>
      <aside className="sidebar no-print">
        <a className="brand" href="#/">
          <LatchSymbol size={30} color="#B1F7BB" className="brand-symbol" />
          <span>
            <strong>Latch Billing</strong>
            <small>{company.name.replace(' Private Limited', '')}</small>
          </span>
        </a>

        <button className="ask" onClick={() => setAskOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <span>Ask Latch…</span>
          <kbd>⌘K</kbd>
        </button>

        <nav ref={navRef}>
          {pill && <span className="nav-pill" style={{ transform: `translate(${pill.left}px, ${pill.top}px)`, height: pill.height, width: pill.width }} />}
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={`${n.match.includes(route.page) ? 'active' : ''}${n.gap ? ' nav-gap' : ''}`}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={n.icon} />
              </svg>
              {n.label}
            </a>
          ))}
        </nav>

        <div className="sidebar-foot">
          <Lines width={240} height={90} count={4} stroke={5} colors={['#B1F7BB', '#4b5a4a']} at={0.05} className="sidebar-lines" />
          <span className="mono">{company.gstin}</span>
          <span className="sidebar-me">
            {me.name} ·{' '}
            <button className="sidebar-out" onClick={() => void signOut()}>
              Sign out
            </button>
          </span>
        </div>
      </aside>

      <main className="main">
        {DEMO && (
          <p className="demo-ribbon no-print">
            <b>Demo</b> Sample data only. Try anything: nothing is saved and your real data is never touched. Refresh to start over.
          </p>
        )}
        <Leftover />
        <div className="page" key={routeKey}>
          <Page route={route} />
        </div>
      </main>

      {!detail && (
        <nav className="tabbar no-print" aria-label="Sections">
          {TABS.slice(0, 2).map((t) => (
            <a key={t.href} href={t.href} className={t.match.includes(route.page) ? 'on' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={t.icon} />
              </svg>
              <span>{t.label}</span>
            </a>
          ))}
          <a href="#/invoices/new" className="tab-new" aria-label="New invoice">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </a>
          {TABS.slice(2).map((t) => (
            <a key={t.href} href={t.href} className={t.match.includes(route.page) ? 'on' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={t.icon} />
              </svg>
              <span>{t.label}</span>
            </a>
          ))}
        </nav>
      )}

      <CommandBar open={askOpen} onClose={() => setAskOpen(false)} />
    </div>
  );
}

/** Offers to move invoices this browser saved before the database existed. */
function Leftover() {
  const { leftover, moveLeftover, discardLeftover } = useStore();
  const [busy, setBusy] = useState(false);
  if (!leftover) return null;
  const parts = [
    leftover.invoices && `${leftover.invoices} invoice${leftover.invoices === 1 ? '' : 's'}`,
    leftover.clients && `${leftover.clients} client${leftover.clients === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return (
    <div className="leftover no-print" role="status">
      <p>
        This browser still has {parts.length ? parts.join(' and ') : 'bank details'} saved from before the database. Move them to Cloudflare so everyone can see them?
      </p>
      <div className="row-actions">
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              alert(await moveLeftover());
            } catch (e) {
              alert(`Not moved: ${e instanceof Error ? e.message : String(e)}`);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Moving…' : 'Move to Cloudflare'}
        </button>
        <button
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => {
            if (confirm('Delete the copy saved in this browser? Data already in Cloudflare is not affected.')) discardLeftover();
          }}
        >
          Delete from this browser
        </button>
      </div>
    </div>
  );
}
