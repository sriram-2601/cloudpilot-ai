import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import {
  apiRateLimiter,
  requireAuth,
  requireDeviceAuth,
  validateBody,
} from '../middleware/auth.js';
import {
  claimDevicePairing,
  initiateDevicePairing,
  listUserDevices,
  pollPairingStatus,
  recordDeviceHeartbeat,
  revokeDevice,
} from '../services/deviceService.js';

export const deviceRouter = Router();

// Called by Desktop Companion on startup when unpaired
deviceRouter.post(
  '/pairing/initiate',
  apiRateLimiter,
  validateBody(
    z.object({
      deviceName: z.string().min(1).max(120),
      osInfo: z.string().max(200).nullish(),
      hostname: z.string().max(200).nullish(),
      workspaceRoot: z.string().max(500).nullish(),
      rustdeskId: z.string().max(64).nullish(),
    }),
  ),
  async (req, res, next) => {
    try {
      const result = await initiateDevicePairing(req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Polled by Desktop Companion until mobile/web user claims the pairing code
deviceRouter.post(
  '/pairing/poll',
  apiRateLimiter,
  validateBody(
    z.object({
      pairingCode: z.string().min(4).max(20),
      tempSecret: z.string().min(16),
    }),
  ),
  async (req, res, next) => {
    try {
      const result = await pollPairingStatus(req.body.pairingCode, req.body.tempSecret);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Called by authenticated mobile/web user after scanning QR or entering pairing code
deviceRouter.post(
  '/pairing/claim',
  requireAuth,
  validateBody(
    z.object({
      pairingCode: z.string().min(4).max(20),
      customDeviceName: z.string().min(1).max(120).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const result = await claimDevicePairing({
        userId: req.user!.id,
        pairingCode: req.body.pairingCode,
        customDeviceName: req.body.customDeviceName,
        ipAddress: req.ip,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

deviceRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const devices = await listUserDevices(req.user!.id);
    res.json({ devices });
  } catch (err) {
    next(err);
  }
});

deviceRouter.post(
  '/heartbeat',
  requireDeviceAuth,
  validateBody(
    z.object({
      cpuPercent: z.number().min(0).max(100).optional(),
      memoryPercent: z.number().min(0).max(100).optional(),
      memoryUsedMb: z.number().min(0).optional(),
      memoryTotalMb: z.number().min(0).optional(),
      rustdeskId: z.string().max(64).optional(),
      workspaceRoot: z.string().max(500).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const device = await recordDeviceHeartbeat({
        deviceId: req.device!.id,
        ...req.body,
      });
      res.json({ device });
    } catch (err) {
      next(err);
    }
  },
);

deviceRouter.get('/active-project', requireDeviceAuth, async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { deviceId: req.device!.id, status: 'RUNNING' },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        executionMode: true,
        workspaceDir: true,
        permissionPolicy: true,
      },
    });
    res.json({ project });
  } catch (err) {
    next(err);
  }
});

deviceRouter.post('/:id/revoke', requireAuth, async (req, res, next) => {
  try {
    const device = await revokeDevice(req.user!.id, String(req.params.id), req.ip);
    res.json({ device });
  } catch (err) {
    next(err);
  }
});
