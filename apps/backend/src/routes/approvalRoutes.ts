import { Router } from 'express';
import { z } from 'zod';
import { DecideApprovalSchema, RequestApprovalSchema } from '@cloudpilot/shared';
import { prisma } from '../db/prisma.js';
import { requireAuth, requireDeviceAuth, validateBody } from '../middleware/auth.js';
import {
  consumeApprovedRequest,
  createPermissionRequest,
  submitApprovalDecision,
  waitForApprovalDecision,
} from '../services/approvalService.js';

export const approvalRouter = Router();

// Called by Desktop Companion / Antigravity MCP server (Device Auth)
approvalRouter.post(
  '/',
  requireDeviceAuth,
  validateBody(RequestApprovalSchema),
  async (req, res, next) => {
    try {
      const request = await createPermissionRequest(req.body, req.device!.id);
      res.status(201).json({ permissionRequest: request });
    } catch (err) {
      next(err);
    }
  },
);

// Long-polling wait endpoint for MCP request_mobile_approval tool (Device Auth)
approvalRouter.get('/:id/wait', requireDeviceAuth, async (req, res, next) => {
  try {
    const existing = await prisma.permissionRequest.findUnique({
      where: { id: String(req.params.id) },
      select: { deviceId: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Permission request not found' });
      return;
    }
    if (existing.deviceId !== req.device!.id) {
      res.status(403).json({ error: 'Device not authorized for this request' });
      return;
    }

    const timeoutMs = Math.min(30_000, Math.max(1000, Number(req.query.timeoutMs ?? 25_000)));
    const resolved = await waitForApprovalDecision(String(req.params.id), timeoutMs);
    res.json({ permissionRequest: resolved });
  } catch (err) {
    next(err);
  }
});

// Atomic consumption before local command execution (prevents replay/reuse)
approvalRouter.post(
  '/:id/consume',
  requireDeviceAuth,
  validateBody(z.object({ commandHash: z.string().min(32).max(128) })),
  async (req, res, next) => {
    try {
      const consumed = await consumeApprovedRequest(
        String(req.params.id),
        req.device!.id,
        req.body.commandHash,
      );
      res.json({ permissionRequest: consumed });
    } catch (err) {
      next(err);
    }
  },
);

// Mobile/Web user lists approval requests
approvalRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const requests = await prisma.permissionRequest.findMany({
      where: {
        project: { userId: req.user!.id },
        ...(status ? { status: status as never } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        project: { select: { id: true, name: true, agentName: true, workspaceDir: true, executionMode: true } },
        device: { select: { id: true, name: true, hostname: true, osInfo: true, status: true } },
        decision: true,
      },
    });
    res.json({ approvals: requests });
  } catch (err) {
    next(err);
  }
});

// Mobile/Web user views full approval detail
approvalRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const request = await prisma.permissionRequest.findFirst({
      where: {
        id: String(req.params.id),
        project: { userId: req.user!.id },
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            description: true,
            agentName: true,
            workspaceDir: true,
            executionMode: true,
            status: true,
            currentTask: true,
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            hostname: true,
            osInfo: true,
            status: true,
            cpuPercent: true,
            memoryPercent: true,
          },
        },
        decision: true,
      },
    });
    if (!request) {
      res.status(404).json({ error: 'Permission request not found' });
      return;
    }
    res.json({ approval: request });
  } catch (err) {
    next(err);
  }
});

// Mobile/Web user submits one of the 4 decisions
approvalRouter.post(
  '/:id/decide',
  requireAuth,
  validateBody(DecideApprovalSchema),
  async (req, res, next) => {
    try {
      const updated = await submitApprovalDecision({
        requestId: String(req.params.id),
        userId: req.user!.id,
        decision: req.body.decision,
        commandHash: req.body.commandHash,
        approvedScope: req.body.approvedScope,
        customInstruction: req.body.customInstruction,
        mobileDeviceId: req.body.mobileDeviceId,
        ipAddress: req.ip,
      });
      res.json({ approval: updated });
    } catch (err) {
      next(err);
    }
  },
);
