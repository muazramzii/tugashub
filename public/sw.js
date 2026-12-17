// TugasHub service worker: makes the app installable, keeps its static files
// available offline, and shows push notifications. It never caches pages or API
// responses, because those are private to the signed-in user.
const VERSION = 'v5';
const STATIC_CACHE = `tugashub-static-${VERSION}`;
const PRECACHE = ['/offline.html', '/css/style.css', '/js/app.js', '/js/pwa.js', '/js/theme.js', '/js/tour.js', '/favicon.svg', '/icons/icon-192.png'];
const STATIC_PATH = /^\/(css|js|icons)\/|^\/favicon\.svg$/;
const FRESH_PATH = /^\/(css|js)\//;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tugashub-') && k !== STATIC_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages: always the network. If it is unreachable, show the offline page.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }

  // CSS and JS: network first. Pages are always fresh, so an old stylesheet or script
  // would not match them after a deploy; the cached copy is only for offline.
  // Icons: serve the cached copy right away and refresh it in the background.
  if (STATIC_PATH.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const refresh = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        if (FRESH_PATH.test(url.pathname)) return refresh;
        return cached || refresh;
      }),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'TugasHub';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (w.url.startsWith(self.location.origin) && 'focus' in w) {
          return w.focus().then((f) => ('navigate' in f ? f.navigate(target) : f));
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
