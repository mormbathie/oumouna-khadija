// Only a public offline notice and the public scanned pages of the Medina Mushaf are stored here.
// API responses, accounts, school records, documents and payment requests are never cached or queued.
const CACHE_PREFIX = 'assakina-offline-';
const CACHE_NAME = CACHE_PREFIX + '__BUILD_VERSION__';
const OFFLINE_URL = '/offline.html';
// Mushaf pages (public images): kept across app updates, so a page read once opens instantly, even offline.
const MUSHAF_CACHE = 'assakina-mushaf-v1';
const MUSHAF_PAGE = /^https:\/\/quran\.ksu\.edu\.sa\/png_big\/\d{1,3}\.png$/;
const MUSHAF_LIMIT = 620;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.add(new Request(OFFLINE_URL, { cache: 'reload', credentials: 'omit' }))));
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
});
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
  if (request.method !== 'GET' || request.mode !== 'navigate' || url.origin !== self.location.origin) return;
  if (/^\/(api|auth|realms|admin|resources)(\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(OFFLINE_URL)) || Response.error();
  }));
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
    return self.clients.openWindow(link);
  })());
});
