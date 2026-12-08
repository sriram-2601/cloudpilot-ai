import { apiFetch } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(): Promise<{ subscribed: boolean; reason?: string }> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('PushManager' in window)) {
    return { subscribed: false, reason: 'Web Push is not supported on this browser' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { subscribed: false, reason: 'Notification permission was denied' };
  }

  const reg = await registerServiceWorker();
  if (!reg) {
    return { subscribed: false, reason: 'Service worker registration failed' };
  }

  const caps = await apiFetch<{ webPushEnabled: boolean; vapidPublicKey: string | null }>(
    '/api/notifications/capabilities',
  );
  if (!caps.webPushEnabled || !caps.vapidPublicKey) {
    return {
      subscribed: false,
      reason: 'Server VAPID keys are not configured yet (set VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY)',
    };
  }

  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(caps.vapidPublicKey) as BufferSource,
    }));

  const json = sub.toJSON();
  await apiFetch('/api/notifications/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: sub.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      deviceLabel: navigator.userAgent.slice(0, 100),
    }),
  });

  return { subscribed: true };
}
