// Copy of the last data screens kept by the service worker for offline reading (pwa/service-worker.js).
export const OFFLINE_DATA_CACHE = 'oumouna-data-v1';

/** Erased at sign-out and at every sign-in: one account never sees another account's copy. */
export function clearOfflineData() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_DATA' });
    if ('caches' in window) void caches.delete(OFFLINE_DATA_CACHE);
  } catch { /* no storage: nothing to erase */ }
}

/** A response served from the stored copy (network missing or too slow). */
export const OFFLINE_COPY_EVENT = 'offline-copy';
export function reportOfflineCopy(at: string) {
  window.dispatchEvent(new CustomEvent(OFFLINE_COPY_EVENT, { detail: at }));
}
