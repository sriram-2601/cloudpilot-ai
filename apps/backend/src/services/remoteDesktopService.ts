import crypto from 'node:crypto';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { generateSecureToken, sha256 } from '../utils/crypto.js';
import { recordAuditEvent } from './auditService.js';
import { emitToDevice, emitToUser } from '../socket/realtime.js';

export async function startRemoteDesktopSession(input: {
  userId: string;
  deviceId: string;
  explicitConsent: boolean;
  ipAddress?: string;
}) {
  if (!input.explicitConsent) {
    throw Object.assign(
      new Error('Explicit user consent is required to start a remote desktop session'),
      { status: 400 },
    );
  }

  const device = await prisma.device.findFirst({
    where: { id: input.deviceId, userId: input.userId, status: { not: 'REVOKED' } },
  });
  if (!device) {
    throw Object.assign(new Error('Device not found or revoked'), { status: 404 });
  }
  if (device.status !== 'ONLINE') {
    throw Object.assign(new Error('Device is offline; remote desktop requires an online companion'), {
      status: 409,
    });
  }

  const sessionToken = generateSecureToken(32);
  const tokenHash = sha256(sessionToken);
  const expiresAt = new Date(Date.now() + env.REMOTE_DESKTOP_SESSION_TIMEOUT_SECONDS * 1000);

  const session = await prisma.remoteDesktopSession.create({
    data: {
      userId: input.userId,
      deviceId: input.deviceId,
      provider: env.REMOTE_DESKTOP_PROVIDER,
      status: 'ACTIVE',
      tokenHash,
      expiresAt,
      consentedAt: new Date(),
    },
  });

  await recordAuditEvent({
    userId: input.userId,
    deviceId: input.deviceId,
    eventType: 'REMOTE_DESKTOP_STARTED',
    actorType: 'USER',
    actorId: input.userId,
    ipAddress: input.ipAddress,
    details: { sessionId: session.id, provider: env.REMOTE_DESKTOP_PROVIDER },
  });

  let connectionInfo: Record<string, unknown> = {
    provider: env.REMOTE_DESKTOP_PROVIDER,
    sessionId: session.id,
    sessionToken,
    expiresAt: session.expiresAt,
  };

  if (env.REMOTE_DESKTOP_PROVIDER === 'guacamole' && env.GUACAMOLE_JSON_SECRET) {
    const guacPayload = JSON.stringify({
      username: input.userId,
      expires: expiresAt.getTime(),
      connections: {
        [`cloudpilot-${device.id}`]: {
          protocol: 'rdp',
          parameters: {
            hostname: '127.0.0.1',
            port: '3389',
            security: 'nla',
          },
        },
      },
    });
    const key = Buffer.from(env.GUACAMOLE_JSON_SECRET.padEnd(16, '0').slice(0, 16), 'utf8');
    const signature = crypto.createHmac('sha256', key).update(guacPayload).digest('base64');
    connectionInfo.guacamoleUrl = env.GUACAMOLE_URL;
    connectionInfo.guacamoleAuth = Buffer.from(
      JSON.stringify({ signature, data: guacPayload }),
    ).toString('base64');
  } else if (env.REMOTE_DESKTOP_PROVIDER === 'rustdesk') {
    connectionInfo.rustdeskId = device.rustdeskId;
    connectionInfo.rustdeskIdServer = env.RUSTDESK_ID_SERVER;
    connectionInfo.rustdeskRelayServer = env.RUSTDESK_RELAY_SERVER;
  }

  emitToDevice(device.id, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_STARTED, {
    sessionId: session.id,
    userId: input.userId,
    expiresAt: session.expiresAt,
  });
  emitToUser(input.userId, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_STARTED, {
    sessionId: session.id,
    deviceId: device.id,
    expiresAt: session.expiresAt,
  });

  return { session, connectionInfo };
}

export async function stopRemoteDesktopSession(userId: string, sessionId: string) {
  const session = await prisma.remoteDesktopSession.findFirst({
    where: { id: sessionId, userId },
  });
  if (!session) {
    throw Object.assign(new Error('Remote desktop session not found'), { status: 404 });
  }

  const updated = await prisma.remoteDesktopSession.update({
    where: { id: sessionId },
    data: { status: 'ENDED', endedAt: new Date() },
  });

  emitToDevice(session.deviceId, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, { sessionId });
  emitToUser(userId, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, { sessionId });

  await recordAuditEvent({
    userId,
    deviceId: session.deviceId,
    eventType: 'REMOTE_DESKTOP_ENDED',
    actorType: 'USER',
    actorId: userId,
    details: { sessionId },
  });

  return updated;
}

export async function sweepExpiredRemoteSessions(): Promise<number> {
  const expired = await prisma.remoteDesktopSession.findMany({
    where: { status: 'ACTIVE', expiresAt: { lt: new Date() } },
  });
  for (const s of expired) {
    await prisma.remoteDesktopSession.update({
      where: { id: s.id },
      data: { status: 'EXPIRED', endedAt: new Date() },
    });
    emitToDevice(s.deviceId, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, {
      sessionId: s.id,
      reason: 'EXPIRED',
    });
    emitToUser(s.userId, REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, {
      sessionId: s.id,
      reason: 'EXPIRED',
    });
  }
  return expired.length;
}
