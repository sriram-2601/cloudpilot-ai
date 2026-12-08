// CloudPilot AI Service Worker — Installable PWA & Background Push Notifications
const CACHE_NAME = 'cloudpilot-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(['/manifest.json', '/icon-192.png', '/icon-512.png', '/icon.svg']),
      )
      .catch(() => {}),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Pass-through network handler required by some mobile browsers for PWA installability
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request)),
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'CloudPilot AI',
    body: 'New update from your AI agent',
    linkUrl: '/approvals',
    type: 'INFO',
    data: {},
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  const reqId = payload.data && payload.data.permissionRequestId;
  const tag = reqId
    ? `approval-${reqId}`
    : payload.notificationId || payload.type || 'cloudpilot-alert';

  const options = {
    body: payload.body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag,
    renotify: true,
    vibrate: [200, 100, 200],
    requireInteraction: payload.type === 'PERMISSION_REQUEST',
    data: {
      linkUrl: payload.linkUrl || '/notifications',
      ...payload.data,
    },
    actions:
      payload.type === 'PERMISSION_REQUEST'
        ? [{ action: 'open', title: 'Review & Decide' }]
        : [{ action: 'open', title: 'Open CloudPilot' }],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = (event.notification.data && event.notification.data.linkUrl) || '/dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetPath);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetPath);
      }
    }),
  );
});
