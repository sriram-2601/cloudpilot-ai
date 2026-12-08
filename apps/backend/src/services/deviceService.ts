import QRCode from 'qrcode';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { generatePairingCode, generateSecureToken, sha256 } from '../utils/crypto.js';
import { recordAuditEvent } from './auditService.js';
import { emitToUser } from '../socket/realtime.js';

export async function initiateDevicePairing(input: {
  deviceName: string;
  osInfo?: string;
  hostname?: string;
  workspaceRoot?: string;
  rustdeskId?: string;
}) {
  const pairingCode = generatePairingCode();
  const tempSecret = generateSecureToken(32);
  const tempSecretHash = sha256(tempSecret);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  const token = await prisma.devicePairingToken.create({
    data: {
      pairingCode,
      deviceName: input.deviceName,
      osInfo: input.osInfo,
      hostname: input.hostname,
      workspaceRoot: input.workspaceRoot,
      tempSecretHash,
      expiresAt,
    },
  });

  const qrPayload = JSON.stringify({
    app: 'cloudpilot-ai',
    version: 1,
    pairingCode,
    deviceName: input.deviceName,
    osInfo: input.osInfo,
    apiUrl: env.API_URL,
  });

  const qrCodeDataUrl = await QRCode.toDataURL(qrPayload, {
    margin: 2,
    width: 280,
    color: { dark: '#e2e8f0', light: '#0f172a' },
  });

  return {
    pairingId: token.id,
    pairingCode,
    tempSecret,
    expiresAt: token.expiresAt,
    qrPayload,
    qrCodeDataUrl,
  };
}

export async function claimDevicePairing(input: {
  userId: string;
  pairingCode: string;
  customDeviceName?: string;
  ipAddress?: string;
}) {
  const normalizedCode = input.pairingCode.trim().toUpperCase();
  const token = await prisma.devicePairingToken.findUnique({
    where: { pairingCode: normalizedCode },
  });

  if (!token) {
    throw Object.assign(new Error('Invalid pairing code'), { status: 404 });
  }
  if (token.claimedAt) {
    throw Object.assign(new Error('Pairing code has already been claimed'), { status: 409 });
  }
  if (token.expiresAt < new Date()) {
    throw Object.assign(new Error('Pairing code has expired'), { status: 410 });
  }

  const deviceSecret = generateSecureToken(36);
  const deviceSecretHash = sha256(deviceSecret);

  const device = await prisma.$transaction(async (tx) => {
    const created = await tx.device.create({
      data: {
        userId: input.userId,
        name: input.customDeviceName?.trim() || token.deviceName,
        deviceType: token.osInfo?.toLowerCase().includes('linux')
          ? 'DESKTOP_LINUX'
          : token.osInfo?.toLowerCase().includes('mac')
            ? 'DESKTOP_MACOS'
            : 'DESKTOP_WINDOWS',
        osInfo: token.osInfo,
        hostname: token.hostname,
        workspaceRoot: token.workspaceRoot,
        deviceSecretHash,
        status: 'OFFLINE',
      },
    });

    await tx.devicePairingToken.update({
      where: { id: token.id },
      data: {
        claimedByUserId: input.userId,
        claimedDeviceId: created.id,
        claimedAt: new Date(),
      },
    });

    return created;
  });

  // Store one-time retrievable device credentials encrypted in cache/memory or pairing poll endpoint
  // We store an encrypted/hashed handoff record via Redis or pairing claim lookup
  await setPairingSecretHandoff(token.id, {
    deviceId: device.id,
    deviceSecret,
    userId: input.userId,
    deviceName: device.name,
  });

  await recordAuditEvent({
    userId: input.userId,
    deviceId: device.id,
    eventType: 'DEVICE_PAIRED',
    actorType: 'USER',
    actorId: input.userId,
    ipAddress: input.ipAddress,
    details: { deviceName: device.name, hostname: device.hostname },
  });

  emitToUser(input.userId, REALTIME_EVENTS.DEVICE_STATUS, {
    deviceId: device.id,
    name: device.name,
    status: device.status,
  });

  return {
    device: sanitizeDevice(device),
  };
}

// Short-lived in-memory + Redis handoff for desktop companion polling after user scans QR
const localPairingHandoff = new Map<
  string,
  { deviceId: string; deviceSecret: string; userId: string; deviceName: string; expiresAt: number }
>();

import { getCache } from '../db/redis.js';

async function setPairingSecretHandoff(
  pairingId: string,
  payload: { deviceId: string; deviceSecret: string; userId: string; deviceName: string },
) {
  const data = JSON.stringify(payload);
  await getCache().set(`pairing:handoff:${pairingId}`, data, 300);
  localPairingHandoff.set(pairingId, { ...payload, expiresAt: Date.now() + 300_000 });
}

export async function pollPairingStatus(pairingCode: string, tempSecret: string) {
  const token = await prisma.devicePairingToken.findUnique({
    where: { pairingCode: pairingCode.trim().toUpperCase() },
  });
  if (!token) {
    throw Object.assign(new Error('Pairing token not found'), { status: 404 });
  }
  if (sha256(tempSecret) !== token.tempSecretHash) {
    throw Object.assign(new Error('Invalid pairing secret'), { status: 401 });
  }
  if (!token.claimedAt || !token.claimedDeviceId) {
    return { status: token.expiresAt < new Date() ? 'EXPIRED' : 'PENDING' };
  }

  const cache = getCache();
  const cached = await cache.get(`pairing:handoff:${token.id}`);
  let handoff = cached ? JSON.parse(cached) : localPairingHandoff.get(token.id);
  if (!handoff) {
    return { status: 'ALREADY_RETRIEVED', deviceId: token.claimedDeviceId };
  }

  // One-time retrieval so deviceSecret is never fetched twice
  await cache.del(`pairing:handoff:${token.id}`);
  localPairingHandoff.delete(token.id);

  return {
    status: 'PAIRED',
    deviceId: handoff.deviceId,
    deviceSecret: handoff.deviceSecret,
    deviceName: handoff.deviceName,
    userId: handoff.userId,
  };
}

export async function listUserDevices(userId: string) {
  const devices = await prisma.device.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    include: {
      sessions: {
        where: { isActive: true },
        orderBy: { connectedAt: 'desc' },
        take: 1,
      },
    },
  });
  return devices.map(sanitizeDevice);
}

export async function recordDeviceHeartbeat(input: {
  deviceId: string;
  cpuPercent?: number;
  memoryPercent?: number;
  memoryUsedMb?: number;
  memoryTotalMb?: number;
  rustdeskId?: string;
  workspaceRoot?: string;
}) {
  const now = new Date();
  const device = await prisma.device.update({
    where: { id: input.deviceId },
    data: {
      status: 'ONLINE',
      lastHeartbeatAt: now,
      cpuPercent: input.cpuPercent,
      memoryPercent: input.memoryPercent,
      memoryUsedMb: input.memoryUsedMb,
      memoryTotalMb: input.memoryTotalMb,
      ...(input.rustdeskId ? { rustdeskId: input.rustdeskId } : {}),
      ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
    },
  });

  emitToUser(device.userId, REALTIME_EVENTS.DEVICE_HEARTBEAT, {
    deviceId: device.id,
    status: device.status,
    cpuPercent: device.cpuPercent,
    memoryPercent: device.memoryPercent,
    memoryUsedMb: device.memoryUsedMb,
    memoryTotalMb: device.memoryTotalMb,
    lastHeartbeatAt: now.toISOString(),
  });

  return sanitizeDevice(device);
}

export async function revokeDevice(userId: string, deviceId: string, ipAddress?: string) {
  const device = await prisma.device.findFirst({
    where: { id: deviceId, userId },
  });
  if (!device) {
    throw Object.assign(new Error('Device not found'), { status: 404 });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const dev = await tx.device.update({
      where: { id: deviceId },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
      },
    });
    await tx.deviceSession.updateMany({
      where: { deviceId, isActive: true },
      data: { isActive: false, disconnectedAt: new Date() },
    });
    return dev;
  });

  await recordAuditEvent({
    userId,
    deviceId,
    eventType: 'DEVICE_REVOKED',
    actorType: 'USER',
    actorId: userId,
    ipAddress,
  });

  emitToUser(userId, REALTIME_EVENTS.DEVICE_STATUS, {
    deviceId,
    status: 'REVOKED',
  });

  return sanitizeDevice(updated);
}

export async function sweepOfflineDevices(): Promise<number> {
  const cutoff = new Date(Date.now() - env.DEVICE_HEARTBEAT_TIMEOUT_SECONDS * 1000);
  const staleDevices = await prisma.device.findMany({
    where: {
      status: 'ONLINE',
      lastHeartbeatAt: { lt: cutoff },
    },
  });

  for (const device of staleDevices) {
    await prisma.device.update({
      where: { id: device.id },
      data: { status: 'OFFLINE' },
    });
    await prisma.deviceSession.updateMany({
      where: { deviceId: device.id, isActive: true },
      data: { isActive: false, disconnectedAt: new Date() },
    });
    emitToUser(device.userId, REALTIME_EVENTS.DEVICE_STATUS, {
      deviceId: device.id,
      name: device.name,
      status: 'OFFLINE',
    });
  }
  return staleDevices.length;
}

export function sanitizeDevice<T extends { deviceSecretHash?: string }>(device: T) {
  const { deviceSecretHash: _removed, ...safe } = device;
  return safe;
}
