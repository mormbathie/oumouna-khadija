import api from '../services/api';

/** Where this device stands for notifications shown when the application is closed. */
export type PushState = 'unsupported' | 'install-first' | 'denied' | 'on' | 'off';

const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function keyBytes(base64: string) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

/** The service worker, if the application registered one (production only). */
async function worker() {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>(resolve => setTimeout(() => resolve(null), 4000))]);
}

export async function pushState(): Promise<PushState> {
  // On iPhone, notifications only work once the application is added to the home screen.
  if (ios() && !installed()) return 'install-first';
  if (!('PushManager' in window) || !('Notification' in window) || !window.isSecureContext) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const registration = await worker();
  if (!registration) return 'unsupported';
  return (await registration.pushManager.getSubscription()) && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush(): Promise<PushState> {
  const registration = await worker();
  if (!registration) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const { publicKey } = (await api.get('/inbox/push/key')).data as { publicKey: string };
  let subscription = await registration.pushManager.getSubscription();
  // Keys changed on the server: start again with the new ones.
  const current = subscription?.options?.applicationServerKey;
  if (subscription && current && btoa(String.fromCharCode(...new Uint8Array(current))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) {
    await subscription.unsubscribe(); subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api.post('/inbox/push/subscribe', { subscription: subscription.toJSON() });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const registration = await worker();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await api.post('/inbox/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }
  return 'off';
}

/** Signing out: this device stops receiving the account's notifications. */
export function forgetDevice(token: string | null, apiBase: string) {
  void (async () => {
    const registration = await worker();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    if (token) await fetch(`${apiBase}/inbox/push/unsubscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ endpoint: subscription.endpoint }) }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  })().catch(() => undefined);
}
