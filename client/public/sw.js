// Krikbuzz service worker: offline app shell + last-known scorecard (bonus: PWA).
const SHELL = 'kb-shell-v2';
const DATA = 'kb-data-v1';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA].includes(k)).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Scorecard + match list: network first, fall back to the last cached copy offline.
  if (/^\/api\/matches(\/[^/]+)?$/.test(url.pathname) || /^\/api\/matches\/[^/]+\/(leaderboard|chat)$/.test(url.pathname)) {
    e.respondWith(
      fetch(e.request)
        .then((res) => { const copy = res.clone(); caches.open(DATA).then((c) => c.put(e.request, copy)); return res; })
        .catch(() => caches.match(e.request).then((r) => r || new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'content-type': 'application/json' } }))),
    );
    return;
  }
  if (url.pathname.startsWith('/api')) return;
  // App shell + built assets: cache first, then network (and cache it).
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('/'))),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('/'))));
});

// Web Push: wicket alerts even when the app is closed.
self.addEventListener('push', (e) => {
  let data = { title: 'Krikbuzz Live', body: 'Something happened!' };
  try { data = e.data.json(); } catch { /* plain text */ }
  e.waitUntil(self.registration.showNotification(data.title, { body: data.body, tag: data.tag, icon: '/icon.svg', badge: '/icon.svg' }));
});
