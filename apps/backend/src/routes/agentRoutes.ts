import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth, requireDeviceAuth, validateBody } from '../middleware/auth.js';

export const agentRouter = Router();

agentRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const agents = await prisma.agent.findMany({
      where: { project: { userId: req.user!.id } },
      orderBy: { updatedAt: 'desc' },
      include: {
        project: { select: { id: true, name: true, status: true } },
        device: { select: { id: true, name: true, status: true } },
      },
    });
    res.json({ agents });
  } catch (err) {
    next(err);
  }
});

agentRouter.post(
  '/register',
  requireDeviceAuth,
  validateBody(
    z.object({
      projectId: z.string().uuid(),
      agentKey: z.string().min(3).max(120),
      name: z.string().min(1).max(100),
      adapterType: z.string().default('antigravity-mcp'),
      metadata: z.record(z.unknown()).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const project = await prisma.project.findFirst({
        where: { id: req.body.projectId, deviceId: req.device!.id },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found on this device' });
        return;
      }

      const agent = await prisma.agent.upsert({
        where: { agentKey: req.body.agentKey },
        create: {
          projectId: project.id,
          deviceId: req.device!.id,
          agentKey: req.body.agentKey,
          name: req.body.name,
          adapterType: req.body.adapterType,
          status: 'CONNECTED',
          lastHeartbeatAt: new Date(),
          metadata: (req.body.metadata ?? {}) as object,
        },
        update: {
          projectId: project.id,
          deviceId: req.device!.id,
          name: req.body.name,
          status: 'CONNECTED',
          lastHeartbeatAt: new Date(),
          metadata: (req.body.metadata ?? {}) as object,
        },
      });
      res.status(201).json({ agent });
    } catch (err) {
      next(err);
    }
  },
);
