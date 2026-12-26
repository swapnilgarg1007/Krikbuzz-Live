import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are bundled with the app (no Google Fonts request), so they also work offline.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { hashFor } from './hooks/useRoute';

const hash = hashFor(location.pathname, location.hash);
if (hash) history.replaceState(null, '', `/${location.search}${hash}`);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// PWA: offline scorecard + wicket notifications.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
// Permission for wicket alerts is asked for by the Alerts button (push.ts), never out of the blue.

// On phones, keep a focused text box visible above the on-screen keyboard.
document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLElement;
  if (window.innerWidth >= 1024 || !el.matches('input, textarea')) return;
  setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
});
