import { EventEmitter } from 'node:events';
import {
  REALTIME_EVENTS,
  isCommandDeniedByBaselinePolicy,
  type ApprovalDecisionType,
  type RiskLevel,
} from '@cloudpilot/shared';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import {
  computeCommandHash,
  redactSecrets,
  signApprovalDecision,
} from '../utils/crypto.js';
import { recordAuditEvent } from './auditService.js';
import { dispatchNotification } from './notificationService.js';
import { emitToDevice, emitToUser } from '../socket/realtime.js';

const approvalBus = new EventEmitter();
approvalBus.setMaxListeners(500);

export interface CreateApprovalInput {
  projectId: string;
  deviceId: string;
  agentId: string;
  actionType: string;
  requestedCommand: string;
  reason: string;
  riskLevel: RiskLevel;
  requestedScope: string;
  expiresInSeconds?: number;
  supportingInfo?: Record<string, unknown>;
  nonce: string;
}

export async function createPermissionRequest(input: CreateApprovalInput, authenticatedDeviceId?: string) {
  if (authenticatedDeviceId && authenticatedDeviceId !== input.deviceId) {
    throw Object.assign(new Error('Device ID mismatch against authenticated device'), { status: 403 });
  }

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { device: true },
  });
  if (!project) {
    throw Object.assign(new Error('Project not found'), { status: 404 });
  }
  if (project.deviceId !== input.deviceId) {
    throw Object.assign(new Error('Project is not assigned to this device'), { status: 403 });
  }
  if (project.device.status === 'REVOKED' || project.device.revokedAt) {
    throw Object.assign(new Error('Target device has been revoked'), { status: 403 });
  }
  if (
    project.status === 'STOPPED' ||
    project.status === 'CANCELLED' ||
    project.status === 'DEADLINE_EXPIRED'
  ) {
    throw Object.assign(
      new Error(`Cannot request approval while project is in status ${project.status}`),
      { status: 409 },
    );
  }
  if (project.deadlineAt && project.deadlineAt < new Date()) {
    throw Object.assign(new Error('Project execution deadline has expired'), { status: 409 });
  }

  // Baseline denylist enforcement (never allow dangerous commands even via mobile approval)
  const baselineCheck = isCommandDeniedByBaselinePolicy(input.requestedCommand);
  if (baselineCheck.denied) {
    await recordAuditEvent({
      userId: project.userId,
      deviceId: project.deviceId,
      projectId: project.id,
      eventType: 'APPROVAL_DENIED_BY_POLICY',
      actorType: 'SYSTEM',
      actorId: 'policy-engine',
      details: { reason: baselineCheck.reason, command: redactSecrets(input.requestedCommand) },
    });
    throw Object.assign(new Error(baselineCheck.reason ?? 'Command violates baseline security policy'), {
      status: 403,
    });
  }

  // Project-level denylist check
  const policy = (project.permissionPolicy ?? {}) as {
    deniedCommands?: string[];
    allowedCommands?: string[];
    autoApproveReadOnly?: boolean;
  };
  if (Array.isArray(policy.deniedCommands)) {
    for (const pattern of policy.deniedCommands) {
      if (pattern && input.requestedCommand.toLowerCase().includes(pattern.toLowerCase())) {
        throw Object.assign(new Error(`Command denied by project policy: ${pattern}`), {
          status: 403,
        });
      }
    }
  }

  const sanitizedCommand = redactSecrets(input.requestedCommand);
  const commandHash = computeCommandHash(
    input.projectId,
    input.deviceId,
    sanitizedCommand,
    input.requestedScope,
    input.nonce,
  );

  const timeoutSec = Math.min(
    input.expiresInSeconds ?? env.DEFAULT_APPROVAL_TIMEOUT_SECONDS,
    env.MAX_APPROVAL_TIMEOUT_SECONDS,
  );
  const expiresAt = new Date(Date.now() + timeoutSec * 1000);

  // Replay check via unique nonce
  const existingNonce = await prisma.permissionRequest.findUnique({
    where: { nonce: input.nonce },
  });
  if (existingNonce) {
    throw Object.assign(new Error('Duplicate request nonce detected (replay rejected)'), {
      status: 409,
    });
  }

  const request = await prisma.permissionRequest.create({
    data: {
      projectId: input.projectId,
      deviceId: input.deviceId,
      agentId: input.agentId,
      actionType: input.actionType,
      requestedCommand: sanitizedCommand,
      commandHash,
      reason: redactSecrets(input.reason),
      riskLevel: input.riskLevel,
      requestedScope: input.requestedScope,
      supportingInfo: (input.supportingInfo ?? {}) as object,
      nonce: input.nonce,
      status: 'PENDING',
      expiresAt,
    },
    include: {
      project: { select: { id: true, name: true, agentName: true, executionMode: true } },
      device: { select: { id: true, name: true, hostname: true, osInfo: true } },
    },
  });

  await prisma.activityLog.create({
    data: {
      projectId: project.id,
      level: 'APPROVAL',
      message: `Permission requested: ${input.actionType} (${input.riskLevel})`,
      commandDesc: sanitizedCommand,
      metadata: { permissionRequestId: request.id, riskLevel: input.riskLevel },
    },
  });

  await recordAuditEvent({
    userId: project.userId,
    deviceId: project.deviceId,
    projectId: project.id,
    eventType: 'PERMISSION_REQUESTED',
    actorType: 'AGENT',
    actorId: input.agentId,
    details: { permissionRequestId: request.id, riskLevel: input.riskLevel, actionType: input.actionType },
  });

  // Notify mobile clients & WebSocket subscribers
  emitToUser(project.userId, REALTIME_EVENTS.PERMISSION_REQUESTED, request);
  await dispatchNotification({
    userId: project.userId,
    type: 'PERMISSION_REQUEST',
    title: `Approval Required — ${project.name}`,
    body: `${input.riskLevel} risk: ${input.actionType} (${sanitizedCommand.slice(0, 80)})`,
    linkUrl: `/approvals/${request.id}`,
    data: { permissionRequestId: request.id, projectId: project.id, riskLevel: input.riskLevel },
  });

  return request;
}

export async function submitApprovalDecision(input: {
  requestId: string;
  userId: string;
  decision: ApprovalDecisionType;
  commandHash: string;
  approvedScope?: string;
  customInstruction?: string;
  mobileDeviceId?: string;
  ipAddress?: string;
}) {
  if (input.decision === 'CUSTOM_INSTRUCTION' && !input.customInstruction?.trim()) {
    throw Object.assign(new Error('Custom instruction text is required'), { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const req = await tx.permissionRequest.findUnique({
      where: { id: input.requestId },
      include: { project: true, device: true },
    });

    if (!req) {
      throw Object.assign(new Error('Permission request not found'), { status: 404 });
    }
    if (req.project.userId !== input.userId) {
      throw Object.assign(new Error('Unauthorized to decide this permission request'), {
        status: 403,
      });
    }
    if (req.commandHash !== input.commandHash) {
      await recordAuditEvent({
        userId: input.userId,
        deviceId: req.deviceId,
        projectId: req.projectId,
        eventType: 'APPROVAL_COMMAND_HASH_MISMATCH',
        actorType: 'USER',
        actorId: input.userId,
        ipAddress: input.ipAddress,
        details: { requestId: req.id },
      });
      throw Object.assign(
        new Error('Command hash mismatch: cannot apply approval to a different command'),
        { status: 409 },
      );
    }
    if (req.expiresAt < new Date()) {
      await tx.permissionRequest.updateMany({
        where: { id: req.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      throw Object.assign(new Error('Permission request has expired'), { status: 410 });
    }

    const nextStatus =
      input.decision === 'APPROVE_ONCE'
        ? 'APPROVED_ONCE'
        : input.decision === 'APPROVE_WITH_SCOPE'
          ? 'APPROVED_WITH_SCOPE'
          : input.decision === 'REJECT'
            ? 'REJECTED'
            : 'CUSTOM_INSTRUCTION';

    // Atomic compare-and-swap on status='PENDING' to prevent duplicate/concurrent decisions
    const updatedCount = await tx.permissionRequest.updateMany({
      where: { id: req.id, status: 'PENDING' },
      data: { status: nextStatus, decidedAt: new Date() },
    });

    if (updatedCount.count === 0) {
      throw Object.assign(
        new Error(`Permission request already resolved (${req.status})`),
        { status: 409 },
      );
    }

    const signatureHash = signApprovalDecision({
      permissionRequestId: req.id,
      decision: input.decision,
      commandHash: req.commandHash,
      decidedByUserId: input.userId,
    });

    const decisionRecord = await tx.approvalDecision.create({
      data: {
        permissionRequestId: req.id,
        decidedByUserId: input.userId,
        decision: input.decision,
        approvedScope:
          input.decision === 'APPROVE_WITH_SCOPE'
            ? input.approvedScope?.trim() || req.requestedScope
            : null,
        customInstruction:
          input.decision === 'CUSTOM_INSTRUCTION' ? input.customInstruction?.trim() : null,
        mobileDeviceId: input.mobileDeviceId,
        signatureHash,
      },
    });

    const updatedRequest = await tx.permissionRequest.findUniqueOrThrow({
      where: { id: req.id },
      include: {
        decision: true,
        project: { select: { id: true, name: true, userId: true } },
        device: { select: { id: true, name: true } },
      },
    });

    await tx.activityLog.create({
      data: {
        projectId: req.projectId,
        level: 'APPROVAL',
        message: `Mobile decision: ${input.decision}`,
        commandDesc: req.requestedCommand,
        executionResult:
          input.decision === 'CUSTOM_INSTRUCTION'
            ? `Custom instruction: ${input.customInstruction}`
            : nextStatus,
      },
    });

    return updatedRequest;
  });

  await recordAuditEvent({
    userId: input.userId,
    deviceId: result.deviceId,
    projectId: result.projectId,
    eventType: `PERMISSION_${result.status}`,
    actorType: 'USER',
    actorId: input.userId,
    ipAddress: input.ipAddress,
    details: {
      permissionRequestId: result.id,
      decision: input.decision,
      signatureHash: result.decision?.signatureHash,
    },
  });

  // Broadcast immediately to all mobile clients (synchronize status across devices) & desktop companion
  const eventName =
    input.decision === 'REJECT'
      ? REALTIME_EVENTS.PERMISSION_REJECTED
      : input.decision === 'CUSTOM_INSTRUCTION'
        ? REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED
        : REALTIME_EVENTS.PERMISSION_APPROVED;

  emitToUser(input.userId, eventName, result);
  emitToDevice(result.deviceId, eventName, result);
  approvalBus.emit(`decision:${result.id}`, result);

  return result;
}

export async function waitForApprovalDecision(
  requestId: string,
  timeoutMs = 30_000,
): Promise<{
  status: string;
  decision?: {
    decision: ApprovalDecisionType;
    approvedScope: string | null;
    customInstruction: string | null;
    signatureHash: string;
    decidedByUserId: string;
    createdAt: Date;
  } | null;
  commandHash: string;
  expiresAt: Date;
}> {
  const current = await prisma.permissionRequest.findUnique({
    where: { id: requestId },
    include: { decision: true },
  });
  if (!current) {
    throw Object.assign(new Error('Permission request not found'), { status: 404 });
  }

  if (current.status !== 'PENDING') {
    return current;
  }
  if (current.expiresAt < new Date()) {
    await expireSingleRequest(current.id);
    const expired = await prisma.permissionRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { decision: true },
    });
    return expired;
  }

  const remainingMs = Math.max(100, Math.min(timeoutMs, current.expiresAt.getTime() - Date.now()));

  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poller);
      approvalBus.off(`decision:${requestId}`, onEvent);
    };

    const finish = (val: Awaited<ReturnType<typeof waitForApprovalDecision>>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const onEvent = (resolvedRequest: Awaited<ReturnType<typeof waitForApprovalDecision>>) => {
      finish(resolvedRequest);
    };

    approvalBus.once(`decision:${requestId}`, onEvent);

    // Poll DB periodically in case decision arrived from another worker/process via Redis
    const poller = setInterval(async () => {
      const latest = await prisma.permissionRequest.findUnique({
        where: { id: requestId },
        include: { decision: true },
      });
      if (!latest) return;
      if (latest.status !== 'PENDING') {
        finish(latest);
      } else if (latest.expiresAt < new Date()) {
        await expireSingleRequest(requestId);
        const exp = await prisma.permissionRequest.findUnique({
          where: { id: requestId },
          include: { decision: true },
        });
        if (exp) finish(exp);
      }
    }, 1000);

    const timer = setTimeout(async () => {
      const latest = await prisma.permissionRequest.findUnique({
        where: { id: requestId },
        include: { decision: true },
      });
      if (latest && latest.status === 'PENDING' && latest.expiresAt < new Date()) {
        await expireSingleRequest(requestId);
        const exp = await prisma.permissionRequest.findUnique({
          where: { id: requestId },
          include: { decision: true },
        });
        if (exp) return finish(exp);
      }
      if (latest) finish(latest);
    }, remainingMs);
  });
}

export async function consumeApprovedRequest(requestId: string, deviceId: string, commandHash: string) {
  const result = await prisma.$transaction(async (tx) => {
    const req = await tx.permissionRequest.findUnique({
      where: { id: requestId },
      include: { decision: true },
    });
    if (!req) {
      throw Object.assign(new Error('Permission request not found'), { status: 404 });
    }
    if (req.deviceId !== deviceId) {
      throw Object.assign(new Error('Device not authorized for this approval'), { status: 403 });
    }
    if (req.commandHash !== commandHash) {
      throw Object.assign(new Error('Command hash does not match approved request'), { status: 403 });
    }
    if (req.status === 'CONSUMED') {
      throw Object.assign(new Error('Approval already consumed (replay prevented)'), { status: 409 });
    }
    if (req.status !== 'APPROVED_ONCE' && req.status !== 'APPROVED_WITH_SCOPE') {
      throw Object.assign(new Error(`Approval is not valid for execution (${req.status})`), {
        status: 403,
      });
    }

    const updated = await tx.permissionRequest.updateMany({
      where: {
        id: requestId,
        status: { in: ['APPROVED_ONCE', 'APPROVED_WITH_SCOPE'] },
      },
      data: {
        status: 'CONSUMED',
        consumedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw Object.assign(new Error('Approval could not be consumed atomically'), { status: 409 });
    }

    return tx.permissionRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { decision: true },
    });
  });

  await recordAuditEvent({
    deviceId,
    projectId: result.projectId,
    eventType: 'PERMISSION_CONSUMED',
    actorType: 'DEVICE',
    actorId: deviceId,
    details: { permissionRequestId: result.id },
  });

  return result;
}

async function expireSingleRequest(requestId: string) {
  const updated = await prisma.permissionRequest.updateMany({
    where: { id: requestId, status: 'PENDING' },
    data: { status: 'EXPIRED' },
  });
  if (updated.count > 0) {
    const req = await prisma.permissionRequest.findUnique({
      where: { id: requestId },
      include: { project: { select: { userId: true, name: true } } },
    });
    if (req) {
      emitToUser(req.project.userId, REALTIME_EVENTS.PERMISSION_EXPIRED, req);
      emitToDevice(req.deviceId, REALTIME_EVENTS.PERMISSION_EXPIRED, req);
      approvalBus.emit(`decision:${req.id}`, req);
      await recordAuditEvent({
        userId: req.project.userId,
        deviceId: req.deviceId,
        projectId: req.projectId,
        eventType: 'PERMISSION_EXPIRED',
        actorType: 'SYSTEM',
        actorId: 'expiry-sweep',
        details: { permissionRequestId: req.id },
      });
    }
  }
}

export async function sweepExpiredApprovals(): Promise<number> {
  const expired = await prisma.permissionRequest.findMany({
    where: {
      status: 'PENDING',
      expiresAt: { lt: new Date() },
    },
    select: { id: true },
  });
  for (const item of expired) {
    await expireSingleRequest(item.id);
  }
  return expired.length;
}
