// Offline support. App files are network-first (so updates show up straight away), photos are cache-first.
// Bump CACHE on every release.
var CACHE = 'dinner-v27';
var SHELL = ['./', 'index.html', 'shim.js', 'config.js', 'seed.json', 'library.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return; // API calls and fonts go straight to the network
  var appFile = req.mode === 'navigate' || /\/$|\.(html|js|json|webmanifest)$/.test(u.pathname);
  if (appFile) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(function (r) {
      if (r && r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return r;
    }).catch(function () { return caches.match(req).then(function (hit) { return hit || caches.match('index.html'); }); }));
    return;
  }
  e.respondWith(caches.match(req).then(function (hit) {
    return hit || fetch(req).then(function (r) { if (r && r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); } return r; });
  }));
});

// A push from the server when Claude has finished inventing (shown unless the app is open in front of you).
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'Dinnerboxd', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    if (list.some(function (c) { return c.focused; })) return;
    return self.registration.showNotification(d.title || 'Dinnerboxd', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'dinners-ready', data: { url: d.url || './#shop' } });
  }));
});
// Tapping the notification opens the app (on the shopping list when dinners are ready).
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || './#shop', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    if (list.length) return list[0].focus().then(function (c) { return c && c.navigate ? c.navigate(url) : c; }).catch(function () {});
    return self.clients.openWindow(url);
  }));
});
