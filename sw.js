/* Klimaten Foto-Upload – service worker
 * • keeps the app available offline (app shell + logo + fonts cached)
 * • continues queued uploads in the background where the browser allows it (Android/Chrome Background Sync) */
importScripts('config.js', 'engine.js');

const CACHE = 'klimaten-foto-v2'; // bump when deploying new app files
const SHELL = ['./', 'index.html', 'app.js', 'engine.js', 'config.js', 'manifest.webmanifest', 'logo.png', 'favicon.png',
  'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'];
const RUNTIME_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (e) {
  e.waitUntil((async function () {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    const keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // App files: network first (so updates such as config.js apply at once), cache as offline fallback.
    const key = req.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : req;
    e.respondWith((async function () {
      const c = await caches.open(CACHE);
      try {
        const res = await Promise.race([
          fetch(req, { cache: 'no-store' }),
          new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 4000); }),
        ]);
        if (res && res.ok) { c.put(key, res.clone()); return res; }
        throw new Error('bad response');
      } catch (err) {
        const hit = await c.match(key, { ignoreSearch: true });
        return hit || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }

  if (RUNTIME_HOSTS.indexOf(url.hostname) !== -1) {
    e.respondWith((async function () {
      const c = await caches.open(CACHE);
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); c.put(req, res.clone()); return res; }
      catch (err) { return new Response('', { status: 504 }); }
    })());
  }
  // everything else (the Apps Script API) goes straight to the network
});

self.addEventListener('sync', function (e) {
  if (e.tag === 'klimaten-upload') e.waitUntil(self.KlimatenEngine.processAll());
});

self.addEventListener('message', function (e) {
  if (e.data === 'process') e.waitUntil(self.KlimatenEngine.processAll());
});
