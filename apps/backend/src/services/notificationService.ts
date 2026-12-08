import webpush from 'web-push';
import admin from 'firebase-admin';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { emitToUser } from '../socket/realtime.js';

let webPushConfigured = false;
if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    webPushConfigured = true;
  } catch (err) {
    console.warn('[Push] Invalid VAPID configuration:', err);
  }
}

let fcmConfigured = false;
if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
  try {
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
      });
    }
    fcmConfigured = true;
  } catch (err) {
    console.warn('[FCM] Invalid Firebase Admin configuration:', err);
  }
}

export function getPushCapabilities() {
  return {
    webPushEnabled: webPushConfigured,
    fcmEnabled: fcmConfigured,
    vapidPublicKey: env.VAPID_PUBLIC_KEY || null,
  };
}

export async function savePushSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh?: string;
  auth?: string;
  fcmToken?: string;
  deviceLabel?: string;
}) {
  return prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: {
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      fcmToken: input.fcmToken,
      deviceLabel: input.deviceLabel,
    },
    update: {
      userId: input.userId,
      p256dh: input.p256dh,
      auth: input.auth,
      fcmToken: input.fcmToken,
      deviceLabel: input.deviceLabel,
    },
  });
}

export async function dispatchNotification(input: {
  userId: string;
  type:
    | 'PERMISSION_REQUEST'
    | 'PROJECT_FAILED'
    | 'PROJECT_COMPLETED'
    | 'DEVICE_DISCONNECTED'
    | 'DEADLINE_ALERT'
    | 'INFO';
  title: string;
  body: string;
  linkUrl?: string;
  data?: Record<string, unknown>;
}) {
  const notification = await prisma.notification.create({
    data: {
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      linkUrl: input.linkUrl,
      data: (input.data ?? {}) as object,
    },
  });

  // 1. Real-time WebSocket delivery
  emitToUser(input.userId, REALTIME_EVENTS.NOTIFICATION_NEW, notification);

  // 2. Web Push + FCM delivery for background / closed-tab mobile wakeups
  const subs = await prisma.pushSubscription.findMany({
    where: { userId: input.userId },
  });

  const payload = JSON.stringify({
    title: input.title,
    body: input.body,
    linkUrl: input.linkUrl ?? '/notifications',
    type: input.type,
    notificationId: notification.id,
    data: input.data ?? {},
  });

  for (const sub of subs) {
    if (webPushConfigured && sub.p256dh && sub.auth && !sub.endpoint.startsWith('fcm://')) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 300, urgency: input.type === 'PERMISSION_REQUEST' ? 'high' : 'normal' },
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
        }
      }
    }

    if (fcmConfigured && sub.fcmToken) {
      try {
        await admin.messaging().send({
          token: sub.fcmToken,
          notification: { title: input.title, body: input.body },
          data: {
            linkUrl: input.linkUrl ?? '/notifications',
            type: input.type,
            notificationId: notification.id,
          },
          android: { priority: 'high' },
          webpush: {
            fcmOptions: { link: input.linkUrl ?? '/notifications' },
          },
        });
      } catch {
        // Non-fatal; notification remains persisted in DB & sent via WS
      }
    }
  }

  return notification;
}
