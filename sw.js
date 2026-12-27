'use strict';

// Bump for every release that changes the application shell.
const VERSION = '4.0.1';
if (typeof importScripts === 'function') importScripts('./reminders.js', './push.js');
const SCOPE = self.registration.scope;
const PREFIX = 'dayfold:' + encodeURIComponent(SCOPE) + ':';
const CACHE = PREFIX + VERSION;
const INDEX = new URL('index.html', SCOPE).href;
const ASSETS = new Set(
  [
    'index.html',
    'controls.js','controls.css','history.js','language.js',
    'scheduling.css','connections.css','membership.css',
    'scheduling.js','connections.js','calendar-auth.js','calendar-auth.html','membership.js','vault.js','live.js','vendor/pack.js','vendor/realtime.js',
    'styles.css',
    'studio.css',
    'boards.css',
    'rhythm.css',
    'assistant.css',
    'studio.js',
    'boards.js',
    'rhythm.js',
    'assistant.js',
    'inter.woff2',
    'model.js',
    'store.js',
    'config.js',
    'sync.js',
    'cloud.js',
    'preferences.js',
    'reminders.js',
    'calendar.js',
    'push.js',
    'vendor/auth.js',
    'icons.js',
    'seed.js',
    'app.js',
    'landscape.svg',
    'mark.svg',
    'icon-192.png',
    'icon-512.png',
    'manifest.webmanifest',
  ].map((file) => new URL(file, SCOPE).href),
);

self.addEventListener('install', (event) => {
  // addAll is atomic. Leave the last working version in control if any file fails.
  const requests = Array.from(
    ASSETS,
    (url) =>
      new Request(url, {
        cache: 'reload',
        mode: 'same-origin',
        redirect: 'error',
      }),
  );
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

// Let existing tabs finish with their own version before removing its cache.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const obsolete = keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE);
      await Promise.all(obsolete.map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

async function serve(url, request) {
  // Fall back to the network after eviction or a storage error. Only installation
  // can populate the cache, so a failed update cannot patch individual files.
  const response = await caches.match(url, { cacheName: CACHE }).catch(() => undefined);
  return response || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = request.mode === 'navigate' && request.url === SCOPE ? INDEX : request.url;
  if (ASSETS.has(url)) event.respondWith(serve(url, request));
});
