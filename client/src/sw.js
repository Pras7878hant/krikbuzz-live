import {
  createHandlerBoundToURL,
  precacheAndRoute
} from 'workbox-precaching';
import {
  NavigationRoute,
  registerRoute
} from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';

self.skipWaiting();
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  ({ request, url }) => (
    request.method === 'GET'
    && url.origin === self.location.origin
    && /^\/api\/matches(?:\/|$)/.test(url.pathname)
  ),
  new NetworkFirst({
    cacheName: 'krikbuzz-match-api-v1',
    networkTimeoutSeconds: 4
  })
);

registerRoute(new NavigationRoute(
  createHandlerBoundToURL('/index.html'),
  { denylist: [/^\/api\//, /^\/ws(?:\/|$)/] }
));

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    payload = { body: event.data?.text() || 'A wicket has fallen.' };
  }
  event.waitUntil(self.registration.showNotification(payload.title || 'Krikbuzz Live', {
    body: payload.body || 'A wicket has fallen.',
    icon: '/icon.svg',
    badge: '/icon.svg',
    data: { url: payload.url || '/' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const targetUrl = new URL(event.notification.data?.url || '/', self.location.origin).href;
    const windows = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.focus();
      return;
    }
    await self.clients.openWindow(targetUrl);
  })());
});
