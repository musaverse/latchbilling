import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Gate } from './pages/SignIn';
import './styles.css';
import { DEMO } from './lib/store';

if (DEMO) {
  // The demo runs inside a claude.ai page, where browser pop-ups are blocked:
  // show messages as a small note and let confirmations go ahead.
  const note = (text: string) => {
    const el = document.createElement('div');
    el.className = 'demo-note';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  };
  window.alert = (m?: unknown) => note(String(m ?? ''));
  window.confirm = () => true;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gate>
      <App />
    </Gate>
  </StrictMode>,
);
