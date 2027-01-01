const cacheName = 'sxgames-number-steps-v4';
const urls = ['NumberSteps.html', 'number-steps-online.js?v=4', 'supabase-client.js', 'supabase/functions/number-steps-api/generator-core.js']
  .map(path => new URL(path, self.registration.scope).href);
const ownedPages = new Set(urls);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName)
    .then(cache => cache.addAll(urls.map(url => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('sxgames-number-steps-') && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (!url.pathname.endsWith('/number-steps-online.js')) url.search = '';
  url.hash = '';
  if (!ownedPages.has(url.href)) return;
  if (!event.request.url.startsWith(self.registration.scope)) return;
  // The Supabase SDK is shared by SXGames. Only handle it for Number Steps pages.
  if (url.href === urls[2] && !event.request.referrer.startsWith(urls[0])) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(url.href, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(url.href);
      if (cached) return cached;
      throw error;
    }
  })());
});
