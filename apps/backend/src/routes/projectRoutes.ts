import { Router } from 'express';
import { z } from 'zod';
import { CreateProjectSchema, LOG_LEVELS, REALTIME_EVENTS, TASK_STATUSES } from '@cloudpilot/shared';
import { prisma } from '../db/prisma.js';
import { requireAuth, requireDeviceAuth, validateBody } from '../middleware/auth.js';
import {
  completeProject,
  controlProjectLifecycle,
  createProject,
  reportProjectProgress,
} from '../services/projectService.js';
import { emitToDevice, emitToUser } from '../socket/realtime.js';
import { redactSecrets } from '../utils/crypto.js';

export const projectRouter = Router();

projectRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const projects = await prisma.project.findMany({
      where: { userId: req.user!.id },
      orderBy: { updatedAt: 'desc' },
      include: {
        device: { select: { id: true, name: true, status: true, hostname: true, cpuPercent: true, memoryPercent: true } },
        _count: {
          select: {
            tasks: true,
            permissionRequests: true,
          },
        },
        tasks: {
          select: { status: true },
        },
        permissionRequests: {
          where: { status: 'PENDING' },
          select: { id: true },
        },
      },
    });
    res.json({ projects });
  } catch (err) {
    next(err);
  }
});

projectRouter.post('/', requireAuth, validateBody(CreateProjectSchema), async (req, res, next) => {
  try {
    const project = await createProject(req.user!.id, req.body);
    res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
});

projectRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: String(req.params.id), userId: req.user!.id },
      include: {
        device: {
          select: {
            id: true,
            name: true,
            status: true,
            hostname: true,
            osInfo: true,
            cpuPercent: true,
            memoryPercent: true,
            memoryUsedMb: true,
            memoryTotalMb: true,
            lastHeartbeatAt: true,
          },
        },
        agents: true,
        tasks: { orderBy: { orderIndex: 'asc' } },
        executionJobs: { orderBy: { createdAt: 'desc' }, take: 5 },
        permissionRequests: {
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: { decision: true },
        },
        screenshots: { orderBy: { createdAt: 'desc' }, take: 12 },
        activityLogs: { orderBy: { createdAt: 'desc' }, take: 100 },
      },
    });
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    res.json({ project });
  } catch (err) {
    next(err);
  }
});

for (const action of ['start', 'pause', 'resume', 'stop', 'cancel', 'restart'] as const) {
  projectRouter.post(`/:id/${action}`, requireAuth, async (req, res, next) => {
    try {
      const project = await controlProjectLifecycle(req.user!.id, String(req.params.id), action);
      res.json({ project });
    } catch (err) {
      next(err);
    }
  });
}

// Send ad-hoc instructions from mobile phone to running agent
projectRouter.post(
  '/:id/instructions',
  requireAuth,
  validateBody(z.object({ instruction: z.string().min(1).max(4000) })),
  async (req, res, next) => {
    try {
      const project = await prisma.project.findFirst({
        where: { id: String(req.params.id), userId: req.user!.id },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const log = await prisma.activityLog.create({
        data: {
          projectId: project.id,
          level: 'INFO',
          message: `Mobile instruction sent: ${redactSecrets(req.body.instruction)}`,
          metadata: { type: 'MOBILE_INSTRUCTION', instruction: req.body.instruction },
        },
      });

      emitToUser(req.user!.id, REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED, {
        projectId: project.id,
        instruction: req.body.instruction,
      });
      emitToDevice(project.deviceId, REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED, {
        projectId: project.id,
        instruction: req.body.instruction,
      });

      res.status(201).json({ log });
    } catch (err) {
      next(err);
    }
  },
);

projectRouter.get('/:id/logs', requireAuth, async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: String(req.params.id), userId: req.user!.id },
      select: { id: true },
    });
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const level = typeof req.query.level === 'string' ? req.query.level.toUpperCase() : undefined;
    const validLevel = LOG_LEVELS.includes(level as (typeof LOG_LEVELS)[number]) ? level : undefined;

    const logs = await prisma.activityLog.findMany({
      where: {
        projectId: project.id,
        ...(validLevel ? { level: validLevel as (typeof LOG_LEVELS)[number] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// Device/MCP progress reporting
projectRouter.post(
  '/:id/progress',
  requireDeviceAuth,
  validateBody(
    z.object({
      currentTask: z.string().max(300).optional(),
      taskTitle: z.string().max(300).optional(),
      taskStatus: z.enum(TASK_STATUSES).optional(),
      logLevel: z.enum(LOG_LEVELS).optional(),
      message: z.string().min(1).max(4000),
      commandDesc: z.string().max(2000).optional(),
      executionResult: z.string().max(4000).optional(),
      errorInfo: z.string().max(4000).optional(),
      cpuPercent: z.number().min(0).max(100).optional(),
      memoryMb: z.number().min(0).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const project = await prisma.project.findFirst({
        where: { id: String(req.params.id), deviceId: req.device!.id },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found on this device' });
        return;
      }
      const result = await reportProjectProgress({
        projectId: project.id,
        ...req.body,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Device/MCP completion reporting
projectRouter.post(
  '/:id/complete',
  requireDeviceAuth,
  validateBody(
    z.object({
      summary: z.string().min(1).max(4000),
      status: z.enum(['COMPLETED', 'FAILED']).default('COMPLETED'),
    }),
  ),
  async (req, res, next) => {
    try {
      const project = await prisma.project.findFirst({
        where: { id: String(req.params.id), deviceId: req.device!.id },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found on this device' });
        return;
      }
      const updated = await completeProject(project.id, req.body.summary, req.body.status);
      res.json({ project: updated });
    } catch (err) {
      next(err);
    }
  },
);

// Device screenshot upload (base64 data URL)
projectRouter.post(
  '/:id/screenshots',
  requireDeviceAuth,
  validateBody(
    z.object({
      imageUrl: z.string().min(20).max(4_000_000),
      caption: z.string().max(300).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const project = await prisma.project.findFirst({
        where: { id: String(req.params.id), deviceId: req.device!.id },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found on this device' });
        return;
      }
      const screenshot = await prisma.screenshot.create({
        data: {
          projectId: project.id,
          deviceId: req.device!.id,
          imageUrl: req.body.imageUrl,
          caption: req.body.caption,
        },
      });
      emitToUser(project.userId, REALTIME_EVENTS.PROJECT_SCREENSHOT, screenshot);
      res.status(201).json({ screenshot });
    } catch (err) {
      next(err);
    }
  },
);

// Device fetches project status & latest pending mobile instructions
projectRouter.get('/:id/device-status', requireDeviceAuth, async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: String(req.params.id), deviceId: req.device!.id },
    });
    if (!project) {
      res.status(404).json({ error: 'Project not found on this device' });
      return;
    }

    const tasks = await prisma.task.findMany({
      where: { projectId: project.id },
      orderBy: { orderIndex: 'asc' },
    });

    const recentInstructions = await prisma.activityLog.findMany({
      where: {
        projectId: project.id,
        message: { startsWith: 'Mobile instruction sent:' },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    res.json({
      project: {
        id: project.id,
        name: project.name,
        status: project.status,
        executionMode: project.executionMode,
        workspaceDir: project.workspaceDir,
        instructions: project.instructions,
        currentTask: project.currentTask,
        deadlineAt: project.deadlineAt,
        maxDurationMinutes: project.maxDurationMinutes,
      },
      tasks,
      recentMobileInstructions: recentInstructions.map((l) => ({
        id: l.id,
        createdAt: l.createdAt,
        instruction:
          (l.metadata as { instruction?: string } | null)?.instruction ?? l.message,
      })),
    });
  } catch (err) {
    next(err);
  }
});
