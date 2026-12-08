import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { env, isAllowedCorsOrigin } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { constantTimeEqual, sha256 } from '../utils/crypto.js';
import { recordDeviceHeartbeat } from '../services/deviceService.js';
import { dispatchNotification } from '../services/notificationService.js';

let ioInstance: SocketIOServer | null = null;

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  ioInstance?.to(`user:${userId}`).emit(event, payload);
}

export function emitToDevice(deviceId: string, event: string, payload: unknown): void {
  ioInstance?.to(`device:${deviceId}`).emit(event, payload);
}

export function initRealtimeServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host']?.toString() || req.headers.host;
      const ok = isAllowedCorsOrigin(origin, host);
      callback(ok ? null : 'CORS origin not allowed', ok);
    },
    cors: {
      origin: true,
      credentials: true,
    },
    pingInterval: 15000,
    pingTimeout: 20000,
    maxHttpBufferSize: 5 * 1024 * 1024, // 5MB for desktop framebuffer / screenshots
  });

  io.use(async (socket, next) => {
    try {
      const { token, deviceId, deviceSecret } = socket.handshake.auth as {
        token?: string;
        deviceId?: string;
        deviceSecret?: string;
      };

      if (token) {
        const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as {
          sub: string;
          email: string;
          role: string;
          type?: string;
        };
        if (decoded.type !== 'access') {
          return next(new Error('Invalid access token type'));
        }
        socket.data.clientType = 'USER';
        socket.data.userId = decoded.sub;
        return next();
      }

      if (deviceId && deviceSecret) {
        const device = await prisma.device.findUnique({ where: { id: deviceId } });
        if (!device || device.status === 'REVOKED' || device.revokedAt) {
          return next(new Error('Device not found or revoked'));
        }
        if (!constantTimeEqual(sha256(deviceSecret), device.deviceSecretHash)) {
          return next(new Error('Invalid device credentials'));
        }
        socket.data.clientType = 'DEVICE';
        socket.data.deviceId = device.id;
        socket.data.userId = device.userId;
        socket.data.deviceName = device.name;
        return next();
      }

      return next(new Error('Authentication required'));
    } catch {
      return next(new Error('Socket authentication failed'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const { clientType, userId, deviceId, deviceName } = socket.data as {
      clientType: 'USER' | 'DEVICE';
      userId: string;
      deviceId?: string;
      deviceName?: string;
    };

    if (clientType === 'USER') {
      socket.on(REALTIME_EVENTS.SYNC_STATE, async () => {
        await sendSyncSnapshot(socket, userId);
      });

      // Mobile/Web -> Desktop remote control input (only when active consented session exists)
      socket.on(
        REALTIME_EVENTS.REMOTE_DESKTOP_INPUT,
        async (payload: { sessionId: string; deviceId: string; event: Record<string, unknown> }) => {
          if (!payload?.sessionId || !payload?.deviceId) return;
          const session = await prisma.remoteDesktopSession.findFirst({
            where: {
              id: payload.sessionId,
              userId,
              deviceId: payload.deviceId,
              status: 'ACTIVE',
              expiresAt: { gt: new Date() },
            },
          });
          if (!session) return;
          emitToDevice(payload.deviceId, REALTIME_EVENTS.REMOTE_DESKTOP_INPUT, {
            sessionId: payload.sessionId,
            event: payload.event,
          });
        },
      );

      void (async () => {
        try {
          await socket.join(`user:${userId}`);
          await sendSyncSnapshot(socket, userId);
        } catch {
          // Ignore sync failure during disconnect
        }
      })();
    }

    if (clientType === 'DEVICE' && deviceId) {
      socket.on(
        REALTIME_EVENTS.DEVICE_HEARTBEAT,
        async (metrics: {
          cpuPercent?: number;
          memoryPercent?: number;
          memoryUsedMb?: number;
          memoryTotalMb?: number;
          rustdeskId?: string;
          workspaceRoot?: string;
        }) => {
          try {
            await recordDeviceHeartbeat({
              deviceId,
              cpuPercent: metrics?.cpuPercent,
              memoryPercent: metrics?.memoryPercent,
              memoryUsedMb: metrics?.memoryUsedMb,
              memoryTotalMb: metrics?.memoryTotalMb,
              rustdeskId: metrics?.rustdeskId,
              workspaceRoot: metrics?.workspaceRoot,
            });
          } catch {
            // Ignore malformed heartbeat
          }
        },
      );

      // Desktop companion -> Mobile/Web remote desktop framebuffer stream
      socket.on(
        REALTIME_EVENTS.REMOTE_DESKTOP_FRAME,
        async (payload: { sessionId: string; imageBase64: string; width: number; height: number }) => {
          if (!payload?.sessionId || !payload?.imageBase64) return;
          const active = await prisma.remoteDesktopSession.findFirst({
            where: {
              id: payload.sessionId,
              deviceId,
              status: 'ACTIVE',
              expiresAt: { gt: new Date() },
            },
          });
          if (!active) return;
          emitToUser(userId, REALTIME_EVENTS.REMOTE_DESKTOP_FRAME, {
            sessionId: payload.sessionId,
            deviceId,
            imageBase64: payload.imageBase64,
            width: payload.width,
            height: payload.height,
            timestamp: Date.now(),
          });
        },
      );

      const sessionReady = (async () => {
        try {
          await socket.join(`device:${deviceId}`);
          await prisma.device.update({
            where: { id: deviceId },
            data: { status: 'ONLINE', lastHeartbeatAt: new Date() },
          });
          await prisma.deviceSession.create({
            data: {
              deviceId,
              socketId: socket.id,
              ipAddress: socket.handshake.address,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
              isActive: true,
            },
          });
          emitToUser(userId, REALTIME_EVENTS.AGENT_CONNECTED, {
            deviceId,
            deviceName,
            connectedAt: new Date().toISOString(),
          });
          emitToUser(userId, REALTIME_EVENTS.DEVICE_STATUS, {
            deviceId,
            name: deviceName,
            status: 'ONLINE',
          });
        } catch {
          // Ignore setup errors during shutdown
        }
      })();

      socket.on('disconnect', async () => {
        try {
          await sessionReady;
          await prisma.deviceSession.updateMany({
            where: { deviceId, socketId: socket.id, isActive: true },
            data: { isActive: false, disconnectedAt: new Date() },
          });

          const remainingActive = await prisma.deviceSession.count({
            where: { deviceId, isActive: true },
          });
          if (remainingActive === 0) {
            await prisma.device.update({
              where: { id: deviceId },
              data: { status: 'OFFLINE' },
            });

            emitToUser(userId, REALTIME_EVENTS.AGENT_DISCONNECTED, {
              deviceId,
              deviceName,
              disconnectedAt: new Date().toISOString(),
            });
            emitToUser(userId, REALTIME_EVENTS.DEVICE_STATUS, {
              deviceId,
              name: deviceName,
              status: 'OFFLINE',
            });

            const activeProjects = await prisma.project.count({
              where: { deviceId, status: 'RUNNING' },
            });
            if (activeProjects > 0) {
              await dispatchNotification({
                userId,
                type: 'DEVICE_DISCONNECTED',
                title: `Device Disconnected: ${deviceName ?? deviceId}`,
                body: `Desktop companion went offline while ${activeProjects} project(s) were running.`,
                linkUrl: '/devices',
                data: { deviceId },
              });
            }
          }
        } catch {
          // Ignore DB errors if server is shutting down
        }
      });
    }
  });

  ioInstance = io;
  return io;
}

async function sendSyncSnapshot(socket: Socket, userId: string): Promise<void> {
  const [devices, projects, pendingApprovals, unreadNotifications] = await Promise.all([
    prisma.device.findMany({
      where: { userId, status: { not: 'REVOKED' } },
      select: {
        id: true,
        name: true,
        status: true,
        cpuPercent: true,
        memoryPercent: true,
        lastHeartbeatAt: true,
      },
    }),
    prisma.project.findMany({
      where: { userId, status: { in: ['RUNNING', 'PAUSED', 'SCHEDULED'] } },
      select: {
        id: true,
        name: true,
        status: true,
        currentTask: true,
        deadlineAt: true,
        lastActivityAt: true,
      },
    }),
    prisma.permissionRequest.findMany({
      where: {
        project: { userId },
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        project: { select: { id: true, name: true, agentName: true } },
        device: { select: { id: true, name: true } },
      },
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);

  socket.emit(REALTIME_EVENTS.SYNC_STATE, {
    devices,
    activeProjects: projects,
    pendingApprovals,
    unreadNotifications,
    syncedAt: new Date().toISOString(),
  });
}
