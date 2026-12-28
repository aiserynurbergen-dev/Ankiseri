const CACHE_NAME = 'flashcards-pwa-v10';
const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json'
];
const OPTIONAL_ASSETS = [
  './icon-192.svg',
  './icon-512.svg'
];

// Install: cache core shell atomically, and optional icons safely so a missing icon never breaks offline mode
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      await cache.addAll(CORE_ASSETS);
      await Promise.all(
        OPTIONAL_ASSETS.map(url => cache.add(url).catch(() => {}))
      );
      await self.skipWaiting();
    })
  );
});

// Activate: purge older app-shell caches (never touches IndexedDB or localStorage) and take control immediately
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// Helper: fetch with short timeout so flaky mobile connections fall back to cache quickly
async function fetchWithTimeout(request, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Fetch: Network-First (with fast timeout) for core app files so GitHub Pages updates appear immediately,
// while falling back seamlessly to offline cache when offline or on slow mobile networks.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isCore =
    event.request.mode === 'navigate' ||
    /\/(index\.html|style\.css|app\.js|manifest\.json)?$/i.test(url.pathname);

  if (isCore) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        try {
          const resp = await fetchWithTimeout(event.request, 3500);
          if (resp && resp.status === 200 && resp.type === 'basic') {
            await cache.put(event.request, resp.clone());
          }
          return resp;
        } catch (_) {
          const cached = await cache.match(event.request, { ignoreSearch: true });
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            const fallback = await cache.match('./index.html');
            if (fallback) return fallback;
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const networkUpdate = fetch(event.request)
        .then(async resp => {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            await cache.put(event.request, resp.clone());
          }
          return resp;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(networkUpdate);
        return cached;
      }
      const resp = await networkUpdate;
      return resp || new Response('Offline', { status: 503, statusText: 'Offline' });
    })
  );
});
