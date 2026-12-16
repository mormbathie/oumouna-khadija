// Stored here: the application itself (fast start, works without network), the public scanned pages of the
// Medina Mushaf, and a copy of the last data screens read by the signed-in account (shown only when the network
// is missing or very slow; erased at sign-out and at every sign-in). Nothing is ever sent or queued offline.
const CACHE_PREFIX = 'assakina-offline-';
const CACHE_NAME = CACHE_PREFIX + '__BUILD_VERSION__';
const OFFLINE_URL = '/offline.html';
const APP_SHELL = __APP_SHELL__;
const DATA_CACHE = 'oumouna-data-v1';
const DATA_LIMIT = 400;
// The network answers first; a stored copy is used when it fails, or when it is slower than this and a copy exists.
const PAGE_TIMEOUT_MS = 3500;
const DATA_TIMEOUT_MS = 5000;
// Never stored: sign-in, live change feed, notifications, files and exports.
const DATA_EXCLUDED = /^\/api\/(auth|changes|live|push|inbox\/stream|files|uploads|documents|reports|exports?)(\/|$)|\/(export|download|pdf|excel|xlsx|print|seal)(\/|$|\?)/i;
// Mushaf pages (public images): kept across app updates, so a page read once opens instantly, even offline.
const MUSHAF_CACHE = 'assakina-mushaf-v1';
const MUSHAF_PAGE = /^https:\/\/quran\.ksu\.edu\.sa\/png_big\/\d{1,3}\.png$/;
const MUSHAF_LIMIT = 620;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => Promise.all([OFFLINE_URL, ...APP_SHELL].map(url =>
    cache.add(new Request(url, { cache: 'reload', credentials: 'omit' })).catch(() => undefined)))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'CLEAR_DATA') event.waitUntil(caches.delete(DATA_CACHE));
});
const timeout = ms => new Promise(resolve => setTimeout(() => resolve(null), ms));
const fromCache = (response) => {
  const headers = new Headers(response.headers);
  headers.set('X-Offline-Copy', response.headers.get('date') || '1');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};
// Pages: the network first (fresh after an update), the stored application when it is missing or slow.
async function appPage(request) {
  const cache = await caches.open(CACHE_NAME);
  const network = fetch(request).then(response => {
    if (response.ok) void cache.put('/index.html', response.clone());
    return response;
  });
  const stored = await cache.match('/index.html');
  try {
    const first = stored ? await Promise.race([network, timeout(PAGE_TIMEOUT_MS)]) : await network;
    if (first) return first;
    return stored;
  } catch {
    return stored || (await cache.match(OFFLINE_URL)) || Response.error();
  }
}
// Script and style files carry their version in their name: once stored they never change.
async function appFile(request) {
  const cache = await caches.open(CACHE_NAME);
  const stored = await cache.match(request, { ignoreSearch: true });
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok) void cache.put(request, response.clone());
  return response;
}
// Data read by the account: the network first; the last copy when the network fails or is very slow.
async function data(request) {
  const cache = await caches.open(DATA_CACHE);
  const network = fetch(request).then(async response => {
    if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
      await cache.put(request.url, response.clone());
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - DATA_LIMIT))) await cache.delete(old);
    }
    return response;
  });
  const stored = await cache.match(request.url, { ignoreVary: true });
  try {
    const first = stored ? await Promise.race([network, timeout(DATA_TIMEOUT_MS)]) : await network;
    if (first) return first;
    return fromCache(stored);
  } catch (error) {
    if (stored) return fromCache(stored);
    throw error;
  }
}
async function mushafPage(request) {
  const cache = await caches.open(MUSHAF_CACHE);
  const cached = await cache.match(request.url);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') {
    await cache.put(request.url, response.clone());
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - MUSHAF_LIMIT))) await cache.delete(old);
  }
  return response;
}
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method === 'GET' && MUSHAF_PAGE.test(request.url)) { event.respondWith(mushafPage(request)); return; }
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (request.headers?.get?.('authorization') && !DATA_EXCLUDED.test(url.pathname + url.search)) event.respondWith(data(request));
    return;
  }
  if (/^\/(auth|realms|admin|resources)(\/|$)/.test(url.pathname)) return;
  if (request.mode === 'navigate') { event.respondWith(appPage(request)); return; }
  if (url.pathname.startsWith('/assets/')) event.respondWith(appFile(request));
});
// Notifications of the school (payments, absences, requests…), shown even when the application is closed.
// Only the title, the short text and the page to open are received; nothing is stored.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Nouvelle notification';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '', icon: '/pwa/icon-192.png', badge: '/pwa/icon-192.png', tag: data.tag ? data.tag + ':' + title : undefined,
    data: { link: typeof data.link === 'string' && data.link.startsWith('/') ? data.link : '/' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const link = event.notification.data?.link || '/';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (open) { await open.focus(); if ('navigate' in open) return open.navigate(link).catch(() => undefined); return undefined; }
    // Marked so the app does not send this launch back to the home page.
    return self.clients.openWindow(link + (link.includes('?') ? '&' : '?') + 'from=notification');
  })());
});
