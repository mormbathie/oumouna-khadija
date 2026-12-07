import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { inboxApi, type LiveSnapshot } from '../services/api';

/** How often the screens check for changes made by other people. */
export const LIVE_REFRESH_MS = 5000;

type Listener = { areas?: string[]; run: () => void };
type LiveContextType = { unread: number; setUnread: (value: number) => void; messages: number; setMessages: (value: number) => void; subscribe: (listener: Listener) => () => void };

const LiveContext = createContext<LiveContextType>({ unread: 0, setUnread: () => undefined, messages: 0, setMessages: () => undefined, subscribe: () => () => undefined });

/** True while the person is typing or has a window open: the screen is refreshed once they are done. */
function busy() {
  const active = document.activeElement as HTMLElement | null;
  const typing = active && (active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT'
    || (active.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes((active as HTMLInputElement).type)));
  return Boolean(typing || document.querySelector('[role="dialog"], [aria-modal="true"], [data-live-pause]'));
}

function changedAreas(previous: LiveSnapshot | null, next: LiveSnapshot): string[] | 'all' | null {
  if (!previous) return null;
  if (previous.version === next.version) return null;
  // The server restarted (new deployment): everything may have changed.
  if (previous.version.split('.')[0] !== next.version.split('.')[0]) return 'all';
  return Object.keys(next.areas).filter(area => next.areas[area] !== previous.areas[area]);
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState(0);
  const listeners = useRef(new Set<Listener>());
  const last = useRef<LiveSnapshot | null>(null);
  const pending = useRef<Set<string> | 'all' | null>(null);

  const flush = useCallback(() => {
    const changes = pending.current;
    if (!changes || busy()) return;
    pending.current = null;
    listeners.current.forEach(listener => {
      if (changes === 'all' || !listener.areas || listener.areas.some(area => changes.has(area))) listener.run();
    });
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        try {
          const next = await inboxApi.changes();
          const changes = changedAreas(last.current, next);
          last.current = next;
          setUnread(next.unread);
          setMessages(next.messages || 0);
          if (changes === 'all') pending.current = 'all';
          else if (changes?.length && pending.current !== 'all') pending.current = new Set([...(pending.current || []), ...changes]);
        } catch { /* offline or signed out: try again later */ }
        flush();
      }
      timer = window.setTimeout(tick, LIVE_REFRESH_MS);
    };
    tick();
    // Coming back to the tab: check right away.
    const visible = () => { if (document.visibilityState === 'visible') { window.clearTimeout(timer); tick(); } };
    document.addEventListener('visibilitychange', visible);
    // A pending refresh runs as soon as the person leaves the field or closes the window.
    const idle = () => window.setTimeout(flush, 300);
    document.addEventListener('focusout', idle);
    document.addEventListener('click', idle);
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', visible); document.removeEventListener('focusout', idle); document.removeEventListener('click', idle); };
  }, [flush]);

  const subscribe = useCallback((listener: Listener) => { listeners.current.add(listener); return () => { listeners.current.delete(listener); }; }, []);
  return <LiveContext.Provider value={{ unread, setUnread, messages, setMessages, subscribe }}>{children}</LiveContext.Provider>;
}

export const useLive = () => useContext(LiveContext);

/**
 * Reloads the screen's figures when someone else changed something (checked every 5 seconds).
 * `areas` limits it to some parts of the API (e.g. ['finances', 'students']); by default any change counts.
 * The loader must not empty the screen while it reloads.
 */
export function useLiveReload(reload: () => unknown, areas?: string[]) {
  const { subscribe } = useLive();
  const latest = useRef(reload);
  latest.current = reload;
  const key = areas?.join(',');
  useEffect(() => subscribe({ areas: key ? key.split(',') : undefined, run: () => { try { void latest.current(); } catch { /* the next change retries */ } } }), [subscribe, key]);
}
