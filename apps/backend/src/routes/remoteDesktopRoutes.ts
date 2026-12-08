import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth, validateBody } from '../middleware/auth.js';
import {
  startRemoteDesktopSession,
  stopRemoteDesktopSession,
} from '../services/remoteDesktopService.js';

export const remoteDesktopRouter = Router();

remoteDesktopRouter.get('/sessions', requireAuth, async (req, res, next) => {
  try {
    const sessions = await prisma.remoteDesktopSession.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        device: { select: { id: true, name: true, status: true, hostname: true } },
      },
    });
    res.json({ sessions });
  } catch (err) {
    next(err);
  }
});

remoteDesktopRouter.post(
  '/sessions',
  requireAuth,
  validateBody(
    z.object({
      deviceId: z.string().uuid(),
      explicitConsent: z.boolean(),
    }),
  ),
  async (req, res, next) => {
    try {
      const result = await startRemoteDesktopSession({
        userId: req.user!.id,
        deviceId: req.body.deviceId,
        explicitConsent: req.body.explicitConsent,
        ipAddress: req.ip,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

remoteDesktopRouter.post('/sessions/:id/stop', requireAuth, async (req, res, next) => {
  try {
    const session = await stopRemoteDesktopSession(req.user!.id, String(req.params.id));
    res.json({ session });
  } catch (err) {
    next(err);
  }
});
