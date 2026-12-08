import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth, validateBody } from '../middleware/auth.js';
import { getPushCapabilities, savePushSubscription } from '../services/notificationService.js';

export const notificationRouter = Router();

notificationRouter.get('/capabilities', requireAuth, (_req, res) => {
  res.json(getPushCapabilities());
});

notificationRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ notifications });
  } catch (err) {
    next(err);
  }
});

notificationRouter.post(
  '/subscribe',
  requireAuth,
  validateBody(
    z.object({
      endpoint: z.string().min(5),
      p256dh: z.string().optional(),
      auth: z.string().optional(),
      fcmToken: z.string().optional(),
      deviceLabel: z.string().max(120).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const subscription = await savePushSubscription({
        userId: req.user!.id,
        ...req.body,
      });
      res.status(201).json({ subscription });
    } catch (err) {
      next(err);
    }
  },
);

notificationRouter.post('/:id/read', requireAuth, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: String(req.params.id), userId: req.user!.id },
      data: { readAt: new Date() },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

notificationRouter.post('/read-all', requireAuth, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.user!.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
