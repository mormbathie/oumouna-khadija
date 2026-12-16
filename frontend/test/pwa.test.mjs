import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const workerSource = readFileSync(new URL('../pwa/service-worker.js', import.meta.url), 'utf8');
const SHELL = ['/assets/index-abc.js', '/assets/index-abc.css', '/index.html'];
const source = () => workerSource.replace('__BUILD_VERSION__', 'test-version').replace('__APP_SHELL__', JSON.stringify(SHELL));
const keyOf = key => typeof key === 'string' ? key : key.url;
function worker() {
  const events = {}, stores = new Map(), requests = [], fetched = [];
  let networkError = false, skipped = 0, claimed = 0;
  const cache = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      add: async request => { requests.push(request); store.set(request.url, new Response(request.url === '/offline.html' ? 'Public offline notice' : `Stored ${request.url}`)); },
      match: async key => store.get(keyOf(key))?.clone(), put: async (key, value) => { store.set(keyOf(key), value); },
      keys: async () => [...store.keys()], delete: async key => store.delete(keyOf(key)),
    };
  };
  vm.runInNewContext(source(), {
    self: { location: { origin: 'https://school.test' }, addEventListener: (name, fn) => events[name] = fn, skipWaiting: () => skipped++, clients: { claim: async () => claimed++ } },
    caches: { open: async name => cache(name), keys: async () => [...stores.keys()], delete: async name => stores.delete(name) },
    Request: class { constructor(url, options) { this.url = url; Object.assign(this, options); } },
    URL, Response, Headers, setTimeout,
    fetch: async request => {
      if (networkError) throw Error('Offline');
      const url = request.url || request; fetched.push(url);
      return url.includes('/api/') ? new Response(JSON.stringify({ fresh: url }), { headers: { 'content-type': 'application/json', date: 'Wed, 16 Dec 2026 10:00:00 GMT' } }) : new Response('Network page');
    },
  });
  return { events, stores, requests, fetched, fail: () => networkError = true, counts: () => ({ skipped, claimed }) };
}
const navigate = url => ({ url, mode: 'navigate', method: 'GET' });
const apiGet = (url, token = 'Bearer abc') => ({ url, mode: 'cors', method: 'GET', headers: new Headers(token ? { authorization: token } : {}) });
const wait = (w, name) => { let promise; w.events[name]({ waitUntil: value => promise = value }); return promise; };
const respond = (w, request) => { let response; w.events.fetch({ request, respondWith: value => response = value }); return response; };
test('the offline notice and the application shell are stored at install, without credentials', async () => {
  const w = worker(); await wait(w, 'install');
  assert.deepEqual(w.requests.map(r => r.url).sort(), ['/offline.html', ...SHELL].sort());
  assert.ok(w.requests.every(r => r.credentials === 'omit'));
  assert.equal(w.counts().skipped, 0, 'No forced activation during a payment form');
});
test('pages come from the network first, from the stored application offline, and the notice without it', async () => {
  const w = worker(); await wait(w, 'install');
  assert.equal(await (await respond(w, navigate('https://school.test/students?private=1'))).text(), 'Network page');
  w.fail();
  assert.equal(await (await respond(w, navigate('https://school.test/students'))).text(), 'Network page', 'the last page received is the stored application');
  const empty = worker(); empty.fail(); await wait(empty, 'install').catch(() => undefined);
  empty.stores.get('assakina-offline-test-version').delete('/index.html');
  assert.equal(await (await respond(empty, navigate('https://school.test/students'))).text(), 'Public offline notice');
});
test('versioned script files are stored once and served without the network', async () => {
  const w = worker();
  const file = { url: 'https://school.test/assets/QuranPage-x1.js', mode: 'cors', method: 'GET' };
  assert.equal(await (await respond(w, file)).text(), 'Network page');
  await new Promise(resolve => setTimeout(resolve, 10));
  w.fail();
  assert.equal(await (await respond(w, file)).text(), 'Network page');
});
test('data read with a session is kept for offline reading, marked as a copy, and erased on request', async () => {
  const w = worker();
  const first = await respond(w, apiGet('https://school.test/api/ape/summary'));
  assert.equal(first.headers.get('X-Offline-Copy'), null, 'fresh data is not marked');
  w.fail();
  const copy = await respond(w, apiGet('https://school.test/api/ape/summary', 'Bearer renewed-token'));
  assert.deepEqual(await copy.json(), { fresh: 'https://school.test/api/ape/summary' });
  assert.ok(copy.headers.get('X-Offline-Copy'));
  await wait({ events: { message: e => w.events.message({ data: { type: 'CLEAR_DATA' }, ...e }) } }, 'message');
  assert.equal(w.stores.has('oumouna-data-v1'), false, 'sign-out erases the copy');
  await assert.rejects(respond(w, apiGet('https://school.test/api/ape/summary')));
});
test('sign-in, live feed, files, exports, requests without a session, external requests and writes are never intercepted', () => {
  const w = worker();
  for (const request of [apiGet('https://school.test/api/auth/me'), apiGet('https://school.test/api/changes'), apiGet('https://school.test/api/documents/file'),
    apiGet('https://school.test/api/ape/export'), apiGet('https://school.test/api/students', null), navigate('https://school.test/auth/login'),
    navigate('https://auth.school.test/realms/school'), { ...apiGet('https://school.test/api/finances/payments'), method: 'POST' }]) {
    w.events.fetch({ request, respondWith: () => assert.fail(`Must stay on the network: ${request.url}`) });
  }
  assert.equal(w.stores.size, 0);
});
test('Medina Mushaf pages (public images) are cached once and then served offline, and kept across updates', async () => {
  const w = worker();
  const page = { url: 'https://quran.ksu.edu.sa/png_big/262.png', mode: 'no-cors', method: 'GET' };
  let response; w.events.fetch({ request: page, respondWith: value => response = value }); await response;
  assert.deepEqual([...w.stores.get('assakina-mushaf-v1').keys()], ['https://quran.ksu.edu.sa/png_big/262.png']);
  w.fail(); w.events.fetch({ request: page, respondWith: value => response = value });
  assert.equal(await (await response).text(), 'Network page', 'served from the cache without the network');
  for (const other of ['https://quran.ksu.edu.sa/other/1.png', 'https://cdn.islamic.network/quran/audio/128/ar.husary/1.mp3']) {
    w.events.fetch({ request: { url: other, mode: 'no-cors', method: 'GET' }, respondWith: () => assert.fail('Other external requests stay on the network') });
  }
  await wait(w, 'install'); await wait(w, 'activate');
  assert.ok(w.stores.has('assakina-mushaf-v1'), 'an app update keeps the downloaded pages');
});
test('updates clean only app-owned caches and activate only when explicitly requested', async () => {
  const w = worker(); w.stores.set('assakina-offline-old', new Map()); w.stores.set('other-app', new Map()); await wait(w, 'install'); await wait(w, 'activate');
  assert.equal(w.stores.has('assakina-offline-old'), false); assert.equal(w.stores.has('other-app'), true);
  w.events.message({ data: { type: 'UNRELATED' } }); assert.equal(w.counts().skipped, 0);
  w.events.message({ data: { type: 'SKIP_WAITING' } }); assert.equal(w.counts().skipped, 1); assert.equal(w.counts().claimed, 1);
});
test('manifest contains a stable identity and real correctly-sized icons', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url)));
  assert.equal(manifest.id, '/'); assert.equal(manifest.scope, '/'); assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    const data = readFileSync(new URL('../public' + icon.src, import.meta.url));
    assert.equal(data.subarray(1, 4).toString(), 'PNG'); assert.equal(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`, icon.sizes);
  }
  assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable'));
});

test('a pushed notification is shown and opens its page inside the application', async () => {
  const events = {}, shown = [], opened = [];
  vm.runInNewContext(source(), {
    self: { location: { origin: 'https://school.test' }, addEventListener: (name, fn) => events[name] = fn, registration: { showNotification: async (title, options) => shown.push({ title, options }) },
      clients: { matchAll: async () => [], openWindow: async url => opened.push(url) } },
    caches: {}, Request: class {}, URL, Response, fetch: async () => new Response(''),
  });
  let pending;
  events.push({ data: { json: () => ({ title: 'Paiement reçu : 10 000 F', body: 'Awa — Mensualité', link: '/parent-portal', tag: 'finances' }) }, waitUntil: value => pending = value });
  await pending;
  assert.equal(shown[0].title, 'Paiement reçu : 10 000 F');
  assert.equal(shown[0].options.data.link, '/parent-portal');
  events.push({ data: { json: () => ({ title: 'x', link: 'https://evil.test' }) }, waitUntil: value => pending = value });
  await pending;
  assert.equal(shown[1].options.data.link, '/', 'only pages of the application are opened');
  events.notificationclick({ notification: { close: () => {}, data: { link: '/parent-portal' } }, waitUntil: value => pending = value });
  await pending;
  assert.deepEqual(opened, ['/parent-portal?from=notification'], 'marked so the app keeps this page instead of the home page');
});
