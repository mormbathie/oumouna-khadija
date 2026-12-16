import { PwaControls } from './components/PwaControls'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initializeLanguage } from './i18n'
import { installLatinNumericInputs } from './utils/latinNumericInputs'
import { PHONE_QUERY } from './utils/useIsPhone'

/**
 * Every launch of the app (installed app, or a phone browser) starts on the home page, whatever
 * page was open last time. A reload keeps the page (same tab session); the door QR code
 * (/teacher-badge), sign-in screens and the public verification links are left alone.
 */
function openOnHomePage() {
  try {
    if (sessionStorage.getItem('app_launched')) return;
    sessionStorage.setItem('app_launched', '1');
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    if (!standalone && !window.matchMedia(PHONE_QUERY).matches) return;
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    if (params.get('from') === 'notification') {
      params.delete('from');
      const query = params.toString();
      window.history.replaceState(null, '', path + (query ? `?${query}` : '') + window.location.hash);
      return;
    }
    const keep = path === '/' || ['/login', '/password', '/teacher-badge'].includes(path) || path.startsWith('/verifier');
    if (!keep) window.history.replaceState(null, '', '/');
  } catch { /* private mode without storage: keep the address */ }
}

initializeLanguage()
openOnHomePage()
installLatinNumericInputs()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <PwaControls />
  </StrictMode>,
)
