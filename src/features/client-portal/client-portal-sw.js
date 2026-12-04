// Never cache a customer response. While offline, show a generic connection message.
const portal = new URL(self.registration.scope);
const unavailable = '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ARHITTEK Заказчик</title><h1>Нет подключения</h1><p>Проверьте интернет и откройте кабинет ещё раз.</p></html>';

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const target = new URL(event.request.url);
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate' ||
      target.origin !== portal.origin || target.pathname !== portal.pathname) return;
  event.respondWith(fetch(event.request).catch(() => new Response(unavailable, {
    status: 503,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'",
      'Content-Type': 'text/html; charset=utf-8'
    }
  })));
});
