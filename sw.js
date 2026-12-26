const CACHE_NAME = 'flashcards-pwa-v7';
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

// Activate: purge older caches and take control immediately
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// Fetch: Stale-While-Revalidate for instant offline launch + background refresh when online
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const networkUpdate = fetch(event.request)
    .then(async response => {
      if (response && response.status === 200 && response.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  // Register background update synchronously during fetch dispatch (avoids InvalidStateError)
  event.waitUntil(networkUpdate);

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      if (cached) return cached;

      const resp = await networkUpdate;
      if (resp) return resp;

      if (event.request.mode === 'navigate') {
        const fallback = await cache.match('./index.html');
        if (fallback) return fallback;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    })
  );
});
