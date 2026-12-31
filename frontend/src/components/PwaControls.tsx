import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { t } from '../i18n';
import { useIsPhone } from '../utils/useIsPhone';

const DISMISS_KEY = 'pwa_install_dismissed_at';
const DISMISS_DAYS = 14;
// Android in the browser: the installation is proposed straight away, again the next day after « Plus tard ».
const ANDROID_LATER_KEY = 'pwa_android_later_at';
const ANDROID_LATER_HOURS = 24;
const androidLaterRecently = () => { try { const at = Number(localStorage.getItem(ANDROID_LATER_KEY)); return at > 0 && Date.now() - at < ANDROID_LATER_HOURS * 3600000; } catch { return false; } };
const dismissedRecently = () => { try { const at = Number(localStorage.getItem(DISMISS_KEY)); return at > 0 && Date.now() - at < DISMISS_DAYS * 86400000; } catch { return false; } };
/** Current address: the banner lives outside the router, so it follows the history changes itself. */
function usePathname() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    const { pushState, replaceState } = window.history;
    window.history.pushState = function (...args) { const result = pushState.apply(this, args); update(); return result; };
    window.history.replaceState = function (...args) { const result = replaceState.apply(this, args); update(); return result; };
    window.addEventListener('popstate', update);
    return () => { window.history.pushState = pushState; window.history.replaceState = replaceState; window.removeEventListener('popstate', update); };
  }, []);
  return path;
}

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
export function PwaControls() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
  const [offline, setOffline] = useState(!navigator.onLine);
  const [waiting, setWaiting] = useState<ServiceWorkerRegistration | null>(null);
  const [help, setHelp] = useState(false);
  // Closed: not shown again for 14 days.
  const [dismissed, setDismissed] = useState(dismissedRecently);
  const dismiss = () => { setDismissed(true); try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* optional */ } };
  const phone = useIsPhone();
  const pathname = usePathname();
  const [installing, setInstalling] = useState(false);
  const reloadRequested = useRef(false);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(navigator.userAgent);
  const [androidLater, setAndroidLater] = useState(androidLaterRecently);
  // Browsers without the install event (Firefox…): the steps are shown instead. Chrome, Samsung Internet
  // and Edge send the event only when the app is not installed yet: no event there = already installed.
  const [androidManual, setAndroidManual] = useState(false);
  const [androidSteps, setAndroidSteps] = useState(false);
  useEffect(() => {
    if (!android || installed || 'onbeforeinstallprompt' in window) return;
    const timer = window.setTimeout(() => setAndroidManual(true), 1500);
    return () => window.clearTimeout(timer);
  }, [android, installed]);
  const later = () => { setAndroidLater(true); setAndroidSteps(false); try { localStorage.setItem(ANDROID_LATER_KEY, String(Date.now())); } catch { /* optional */ } };
  useEffect(() => {
    const install = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const complete = () => { setInstalled(true); setPrompt(null); };
    const online = () => setOffline(!navigator.onLine);
    window.addEventListener('beforeinstallprompt', install);
    window.addEventListener('appinstalled', complete);
    window.addEventListener('online', online); window.addEventListener('offline', online);
    return () => {
      window.removeEventListener('beforeinstallprompt', install); window.removeEventListener('appinstalled', complete);
      window.removeEventListener('online', online); window.removeEventListener('offline', online);
    };
  }, []);
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
    let active = true;
    let registration: ServiceWorkerRegistration | undefined;
    const changes = new Set<ServiceWorker>();
    const checkWaiting = () => { if (active && registration?.waiting && navigator.serviceWorker.controller) setWaiting(registration); };
    const watch = () => {
      const worker = registration?.installing;
      if (worker) { changes.add(worker); worker.addEventListener('statechange', checkWaiting); }
    };
    const focus = () => { if (navigator.onLine && document.visibilityState === 'visible') void registration?.update().catch(() => {}); };
    const controller = () => { if (reloadRequested.current) window.location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', controller);
    window.addEventListener('focus', focus);
    void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then(value => {
      if (!active) return;
      registration = value; checkWaiting(); value.addEventListener('updatefound', watch); watch();
    }).catch(() => { /* Installation remains optional if a browser blocks workers. */ });
    return () => {
      active = false; registration?.removeEventListener('updatefound', watch);
      changes.forEach(worker => worker.removeEventListener('statechange', checkWaiting));
      navigator.serviceWorker.removeEventListener('controllerchange', controller); window.removeEventListener('focus', focus);
    };
  }, []);
  const install = async () => {
    if (!prompt) { setHelp(true); return; }
    setInstalling(true);
    try { await prompt.prompt(); const result = await prompt.userChoice; if (result.outcome === 'accepted') setInstalled(true); }
    catch { setHelp(true); }
    finally { setPrompt(null); setInstalling(false); }
  };
  // Always reloads: the new version activates first if it is still waiting; if another tab already
  // activated it, or the browser never confirms the switch, the page is reloaded anyway.
  const update = () => {
    reloadRequested.current = true;
    const worker = waiting?.waiting;
    if (!worker) { window.location.reload(); return; }
    worker.postMessage({ type: 'SKIP_WAITING' });
    window.setTimeout(() => window.location.reload(), 3000);
  };
  const androidSheet = android && !installed && !androidLater && Boolean(prompt || androidManual) && !pathname.startsWith('/verifier');
  const installAndroid = async () => {
    if (!prompt) { setAndroidSteps(true); return; }
    await install();
  };
  // On a phone the invitation only appears on the home page, so that it never hides a page's content
  // (on Android the installation window below takes its place).
  const canInstall = !android && !installed && !dismissed && (prompt || ios) && (!phone || pathname === '/');
  const sheet = androidSheet && <div role="dialog" aria-modal="true" aria-label={t('Installer l’application')} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
    <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
      <div className="flex items-center gap-3">
        <img src="/oumouna-khadija-logo.png" alt="" className="h-14 w-14 rounded-xl object-contain" />
        <div><p className="text-base font-bold text-slate-900">{t('Installez l’application Oumouna Khadija')}</p><p className="text-sm text-slate-600">{t('Plus rapide, en plein écran, ouverte d’un geste depuis l’écran d’accueil de votre téléphone.')}</p></div>
      </div>
      {androidSteps && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{t('Touchez le menu ⋮ de votre navigateur, puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».')}</p>}
      <div className="mt-5 flex gap-3">
        <button onClick={later} className="flex-1 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700">{t('Plus tard')}</button>
        {!androidSteps && <button disabled={installing || offline} onClick={() => void installAndroid()} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"><Download className="h-5 w-5" />{t('Installer')}</button>}
      </div>
    </div>
  </div>;
  if (!offline && !waiting && !canInstall && !help) return sheet || null;
  // A receipt check opened by a stranger scanning the QR code: no invitation to install the school's app.
  if (!waiting && window.location.pathname.startsWith('/verifier')) return null;
  return <>{sheet}<section aria-label={t('Application mobile')} className="fixed z-40 bottom-24 lg:bottom-6 right-20 left-3 sm:left-auto sm:w-96 lg:right-24 space-y-2" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
    {offline && <div role="status" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-lg"><WifiOff className="h-5 w-5 shrink-0" /><span>{t('Hors connexion : les paiements et pointages nécessitent Internet. Aucune opération ne sera enregistrée hors connexion.')}</span></div>}
    {waiting && <div role="status" className="rounded-xl border border-amber-300 bg-white p-3 shadow-lg"><p className="text-sm text-slate-700">{t('Une nouvelle version est disponible. Terminez vos opérations avant de la charger.')}</p><button onClick={update} className="mt-2 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-sm text-white"><RefreshCw className="h-4 w-4" />{t('Mettre à jour')}</button></div>}
    {canInstall && <div className="pwa-install flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white p-3 shadow-lg"><button disabled={installing || offline} onClick={() => void install()} className="flex items-center gap-2 text-sm font-semibold text-amber-800 disabled:opacity-50"><Download className="h-5 w-5" />{t('Installer l’application')}</button><button aria-label={t('Close')} onClick={dismiss} className="p-2 text-slate-500"><X className="h-4 w-4" /></button></div>}
    {help && <div role="dialog" aria-label={t('Installer l’application')} className="rounded-xl border bg-white p-4 text-sm shadow-lg"><p>{t(ios ? 'Sur iPhone ou iPad, ouvrez ce site dans Safari, touchez Partager, puis Sur l’écran d’accueil.' : 'Ouvrez le menu de votre navigateur, puis choisissez Installer l’application ou Ajouter à l’écran d’accueil si cette option est proposée.')}</p><button onClick={() => setHelp(false)} className="mt-3 font-semibold text-amber-700">{t('Close')}</button></div>}
  </section></>;
}
