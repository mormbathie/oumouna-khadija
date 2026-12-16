import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { OFFLINE_COPY_EVENT } from '../utils/offlineData';

const when = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay ? `à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
    : `le ${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};

/** Without network: the screens show the last copy kept on the phone, and saying so avoids any confusion. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [copyAt, setCopyAt] = useState<{ at: string; seen: number } | null>(null);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    const copy = (event: Event) => setCopyAt({ at: String((event as CustomEvent).detail || ''), seen: Date.now() });
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    window.addEventListener(OFFLINE_COPY_EVENT, copy);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); window.removeEventListener(OFFLINE_COPY_EVENT, copy); };
  }, []);
  // A stored copy shown because the network was slow: the notice goes away once fresh data came back.
  useEffect(() => {
    if (!copyAt) return;
    const timer = window.setTimeout(() => setCopyAt(null), 20_000);
    return () => window.clearTimeout(timer);
  }, [copyAt]);
  if (!offline && !copyAt) return null;
  const at = copyAt?.at ? when(copyAt.at) : '';
  return <div role="status" className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
    <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
    <span>{offline ? 'Pas de connexion Internet.' : 'Connexion lente.'} Vous voyez les dernières données enregistrées sur cet appareil{at ? ` (${at})` : ''}. Encaisser ou modifier demande Internet.</span>
  </div>;
}
