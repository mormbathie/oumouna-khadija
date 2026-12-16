import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageCircleMore, X } from 'lucide-react';
import { useLive } from '../live/LiveContext';
import { registerBackCloser } from '../live/backButton';
import { ChatPanel } from '../pages/MessagesPage';
import { useIsPhone } from '../utils/useIsPhone';

/** The chat bubble at the bottom right of every page: write and answer without leaving the page. */
export function ChatWidget({ menuOpen = false }: { menuOpen?: boolean }) {
  const { messages } = useLive();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  // On a phone the bubble only appears on the home page, never over the list of modules.
  const hiddenOnPhone = phone && (pathname !== '/' || menuOpen);
  useEffect(() => (open ? registerBackCloser('chat-widget', () => setOpen(false)) : undefined), [open]);
  useEffect(() => { if (pathname === '/messages' || hiddenOnPhone) setOpen(false); }, [pathname, hiddenOnPhone]);
  // The full messaging page is already open.
  if (pathname === '/messages' || hiddenOnPhone) return null;
  const label = messages ? `Messagerie : ${messages} conversation(s) non lue(s)` : 'Messagerie';
  return <>
    {open && <div data-back-layer="chat-widget" role="region" aria-label="Messagerie" className="fixed inset-x-2 bottom-[5.5rem] top-16 z-40 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl shadow-black/25 sm:inset-x-auto sm:right-5 sm:top-auto sm:h-[min(600px,calc(100dvh-8rem))] sm:w-[380px] lg:bottom-24">
      <ChatPanel widget onClose={() => setOpen(false)} />
    </div>}
    <button type="button" onClick={() => setOpen(value => !value)} aria-label={open ? 'Fermer la messagerie' : label} title={open ? 'Fermer la messagerie' : label} aria-expanded={open}
      className={`fixed bottom-[5.5rem] right-4 z-50 h-14 w-14 ${open ? 'hidden sm:flex' : 'flex'} items-center justify-center rounded-full bg-amber-700 text-white shadow-lg shadow-amber-900/30 transition hover:scale-105 hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 lg:bottom-6 lg:right-6`}>
      {open ? <X className="h-6 w-6" /> : <MessageCircleMore className="h-7 w-7" />}
      {!open && messages > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1 text-xs font-bold text-white ring-2 ring-white">{messages > 99 ? '99+' : messages}</span>}
    </button>
  </>;
}
