import { REALTIME_EVENTS, type ExecutionMode, type LogLevel, type TaskStatus } from '@cloudpilot/shared';
import { prisma } from '../db/prisma.js';
import { redactSecrets } from '../utils/crypto.js';
import { recordAuditEvent } from './auditService.js';
import { dispatchNotification } from './notificationService.js';
import { emitToDevice, emitToUser } from '../socket/realtime.js';

export async function createProject(
  userId: string,
  input: {
    name: string;
    description?: string;
    agentName?: string;
    deviceId: string;
    workspaceDir: string;
    instructions: string;
    maxDurationMinutes: number;
    deadlineAt?: string;
    scheduledStartAt?: string;
    maxResourceBudgetUsd: number;
    executionMode: ExecutionMode;
    permissionPolicy?: Record<string, unknown>;
  },
) {
  const device = await prisma.device.findFirst({
    where: { id: input.deviceId, userId, status: { not: 'REVOKED' } },
  });
  if (!device) {
    throw Object.assign(new Error('Target device not found or revoked'), { status: 404 });
  }

  const scheduledStart = input.scheduledStartAt ? new Date(input.scheduledStartAt) : null;
  const baseStart = scheduledStart ?? new Date();
  const computedDeadline = input.deadlineAt
    ? new Date(input.deadlineAt)
    : new Date(baseStart.getTime() + input.maxDurationMinutes * 60 * 1000);

  const initialStatus = scheduledStart && scheduledStart > new Date() ? 'SCHEDULED' : 'DRAFT';

  const project = await prisma.project.create({
    data: {
      userId,
      deviceId: input.deviceId,
      name: input.name,
      description: input.description ?? '',
      agentName: input.agentName ?? 'Antigravity',
      workspaceDir: input.workspaceDir,
      instructions: input.instructions,
      maxDurationMinutes: input.maxDurationMinutes,
      deadlineAt: computedDeadline,
      scheduledStartAt: scheduledStart,
      maxResourceBudgetUsd: input.maxResourceBudgetUsd,
      executionMode: input.executionMode,
      permissionPolicy: (input.permissionPolicy ?? {}) as object,
      status: initialStatus,
    },
    include: {
      device: { select: { id: true, name: true, status: true, hostname: true } },
    },
  });

  if (initialStatus === 'SCHEDULED' && scheduledStart) {
    await prisma.executionJob.create({
      data: {
        projectId: project.id,
        status: 'QUEUED',
        scheduledFor: scheduledStart,
        deadlineAt: computedDeadline,
      },
    });
  }

  await recordAuditEvent({
    userId,
    deviceId: input.deviceId,
    projectId: project.id,
    eventType: 'PROJECT_CREATED',
    actorType: 'USER',
    actorId: userId,
    details: { name: project.name, executionMode: project.executionMode },
  });

  return project;
}

export async function controlProjectLifecycle(
  userId: string,
  projectId: string,
  action: 'start' | 'pause' | 'resume' | 'stop' | 'cancel' | 'restart',
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    include: { device: true },
  });
  if (!project) {
    throw Object.assign(new Error('Project not found'), { status: 404 });
  }

  const now = new Date();
  let nextStatus = project.status;
  const updateData: Record<string, unknown> = { lastActivityAt: now };

  if (action === 'start' || action === 'restart') {
    nextStatus = 'RUNNING';
    updateData.status = 'RUNNING';
    updateData.startedAt = now;
    updateData.pausedAt = null;
    updateData.stoppedAt = null;
    updateData.completedAt = null;
    updateData.deadlineAt = new Date(now.getTime() + project.maxDurationMinutes * 60 * 1000);
    if (action === 'restart') {
      updateData.totalPausedSeconds = 0;
    }
    await prisma.executionJob.create({
      data: {
        projectId: project.id,
        status: 'RUNNING',
        scheduledFor: now,
        startedAt: now,
        deadlineAt: updateData.deadlineAt as Date,
        lastActivityAt: now,
      },
    });
  } else if (action === 'pause') {
    if (project.status !== 'RUNNING') {
      throw Object.assign(new Error('Only running projects can be paused'), { status: 409 });
    }
    nextStatus = 'PAUSED';
    updateData.status = 'PAUSED';
    updateData.pausedAt = now;
    await prisma.executionJob.updateMany({
      where: { projectId: project.id, status: 'RUNNING' },
      data: { status: 'PAUSED' },
    });
  } else if (action === 'resume') {
    if (project.status !== 'PAUSED') {
      throw Object.assign(new Error('Only paused projects can be resumed'), { status: 409 });
    }
    nextStatus = 'RUNNING';
    const pausedSec = project.pausedAt
      ? Math.max(0, Math.floor((now.getTime() - project.pausedAt.getTime()) / 1000))
      : 0;
    updateData.status = 'RUNNING';
    updateData.pausedAt = null;
    updateData.totalPausedSeconds = project.totalPausedSeconds + pausedSec;
    if (project.deadlineAt) {
      updateData.deadlineAt = new Date(project.deadlineAt.getTime() + pausedSec * 1000);
    }
    await prisma.executionJob.updateMany({
      where: { projectId: project.id, status: 'PAUSED' },
      data: { status: 'RUNNING', deadlineAt: updateData.deadlineAt as Date | undefined },
    });
  } else if (action === 'stop' || action === 'cancel') {
    nextStatus = action === 'stop' ? 'STOPPED' : 'CANCELLED';
    updateData.status = nextStatus;
    updateData.stoppedAt = now;
    await prisma.executionJob.updateMany({
      where: { projectId: project.id, status: { in: ['QUEUED', 'RUNNING', 'PAUSED'] } },
      data: { status: action === 'stop' ? 'COMPLETED' : 'CANCELLED', endedAt: now, exitReason: action },
    });
    // Cancel pending approvals when project stops/cancels
    await prisma.permissionRequest.updateMany({
      where: { projectId: project.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  }

  const updated = await prisma.project.update({
    where: { id: project.id },
    data: updateData,
    include: {
      device: { select: { id: true, name: true, status: true, hostname: true } },
    },
  });

  await prisma.activityLog.create({
    data: {
      projectId: project.id,
      level: 'EXECUTION',
      message: `Project ${action}ed -> ${nextStatus}`,
    },
  });

  await recordAuditEvent({
    userId,
    deviceId: project.deviceId,
    projectId: project.id,
    eventType: `PROJECT_${action.toUpperCase()}`,
    actorType: 'USER',
    actorId: userId,
  });

  const eventMap = {
    start: REALTIME_EVENTS.PROJECT_STARTED,
    restart: REALTIME_EVENTS.PROJECT_STARTED,
    pause: REALTIME_EVENTS.PROJECT_PAUSED,
    resume: REALTIME_EVENTS.PROJECT_RESUMED,
    stop: REALTIME_EVENTS.PROJECT_STOPPED,
    cancel: REALTIME_EVENTS.PROJECT_STOPPED,
  };
  emitToUser(userId, eventMap[action], updated);
  emitToDevice(project.deviceId, eventMap[action], { projectId: project.id, action, project: updated });

  return updated;
}

export async function reportProjectProgress(input: {
  projectId: string;
  currentTask?: string;
  taskTitle?: string;
  taskStatus?: TaskStatus;
  logLevel?: LogLevel;
  message: string;
  commandDesc?: string;
  executionResult?: string;
  errorInfo?: string;
  cpuPercent?: number;
  memoryMb?: number;
}) {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) {
    throw Object.assign(new Error('Project not found'), { status: 404 });
  }

  const now = new Date();
  await prisma.project.update({
    where: { id: project.id },
    data: {
      currentTask: input.currentTask ?? project.currentTask,
      lastActivityAt: now,
    },
  });

  let updatedTask = null;
  if (input.taskTitle) {
    const existingTask = await prisma.task.findFirst({
      where: { projectId: project.id, title: input.taskTitle },
    });
    if (existingTask) {
      updatedTask = await prisma.task.update({
        where: { id: existingTask.id },
        data: {
          status: input.taskStatus ?? existingTask.status,
          completedAt: input.taskStatus === 'COMPLETED' ? now : existingTask.completedAt,
          errorMessage: input.errorInfo ? redactSecrets(input.errorInfo) : existingTask.errorMessage,
        },
      });
    } else {
      const count = await prisma.task.count({ where: { projectId: project.id } });
      updatedTask = await prisma.task.create({
        data: {
          projectId: project.id,
          title: input.taskTitle,
          status: input.taskStatus ?? 'IN_PROGRESS',
          orderIndex: count,
          startedAt: now,
          completedAt: input.taskStatus === 'COMPLETED' ? now : null,
        },
      });
    }
    emitToUser(project.userId, REALTIME_EVENTS.PROJECT_TASK_UPDATED, updatedTask);
    if (input.taskStatus === 'COMPLETED') {
      emitToUser(project.userId, REALTIME_EVENTS.TASK_COMPLETED, updatedTask);
    }
  }

  const log = await prisma.activityLog.create({
    data: {
      projectId: project.id,
      level: input.logLevel ?? 'INFO',
      message: redactSecrets(input.message),
      commandDesc: input.commandDesc ? redactSecrets(input.commandDesc) : null,
      executionResult: input.executionResult ? redactSecrets(input.executionResult) : null,
      errorInfo: input.errorInfo ? redactSecrets(input.errorInfo) : null,
    },
  });

  emitToUser(project.userId, REALTIME_EVENTS.PROJECT_LOG, log);

  if (typeof input.cpuPercent === 'number' || typeof input.memoryMb === 'number') {
    await prisma.executionJob.updateMany({
      where: { projectId: project.id, status: 'RUNNING' },
      data: {
        cpuPercent: input.cpuPercent,
        memoryMb: input.memoryMb,
        lastActivityAt: now,
      },
    });
    emitToUser(project.userId, REALTIME_EVENTS.PROJECT_METRICS, {
      projectId: project.id,
      cpuPercent: input.cpuPercent,
      memoryMb: input.memoryMb,
      timestamp: now.toISOString(),
    });
  }

  return { log, task: updatedTask };
}

export async function completeProject(projectId: string, summary: string, status: 'COMPLETED' | 'FAILED') {
  const now = new Date();
  const project = await prisma.project.update({
    where: { id: projectId },
    data: {
      status,
      completedAt: status === 'COMPLETED' ? now : null,
      stoppedAt: status === 'FAILED' ? now : null,
      lastActivityAt: now,
    },
  });

  await prisma.executionJob.updateMany({
    where: { projectId, status: { in: ['RUNNING', 'PAUSED', 'QUEUED'] } },
    data: { status: status === 'COMPLETED' ? 'COMPLETED' : 'FAILED', endedAt: now, exitReason: summary },
  });

  await prisma.activityLog.create({
    data: {
      projectId,
      level: status === 'COMPLETED' ? 'EXECUTION' : 'ERROR',
      message: redactSecrets(summary),
    },
  });

  const eventName =
    status === 'COMPLETED' ? REALTIME_EVENTS.PROJECT_COMPLETED : REALTIME_EVENTS.ERROR_OCCURRED;
  emitToUser(project.userId, eventName, { project, summary });

  await dispatchNotification({
    userId: project.userId,
    type: status === 'COMPLETED' ? 'PROJECT_COMPLETED' : 'PROJECT_FAILED',
    title: status === 'COMPLETED' ? `Project Completed: ${project.name}` : `Project Failed: ${project.name}`,
    body: redactSecrets(summary).slice(0, 180),
    linkUrl: `/projects/${project.id}`,
    data: { projectId: project.id, status },
  });

  return project;
}

/**
 * Genuine background scheduler tick:
 * 1. Starts queued SCHEDULED projects whose scheduledFor <= now.
 * 2. Warns when a running job is within 10 minutes of its deadline.
 * 3. Safely stops operations when deadline expires and triggers cleanup.
 */
export async function runSchedulerTick(): Promise<void> {
  const now = new Date();

  // 1. Start due scheduled jobs
  const dueJobs = await prisma.executionJob.findMany({
    where: { status: 'QUEUED', scheduledFor: { lte: now } },
    include: { project: true },
  });

  for (const job of dueJobs) {
    if (job.project.status === 'SCHEDULED') {
      await prisma.$transaction([
        prisma.executionJob.update({
          where: { id: job.id },
          data: { status: 'RUNNING', startedAt: now, lastActivityAt: now },
        }),
        prisma.project.update({
          where: { id: job.projectId },
          data: { status: 'RUNNING', startedAt: now, lastActivityAt: now },
        }),
      ]);
      emitToUser(job.project.userId, REALTIME_EVENTS.PROJECT_STARTED, { projectId: job.projectId });
      emitToDevice(job.project.deviceId, REALTIME_EVENTS.PROJECT_STARTED, {
        projectId: job.projectId,
        action: 'start',
      });
    }
  }

  // 2. Warn when deadline is within 10 minutes
  const warningWindow = new Date(now.getTime() + 10 * 60 * 1000);
  const approachingJobs = await prisma.executionJob.findMany({
    where: {
      status: 'RUNNING',
      deadlineWarned: false,
      deadlineAt: { gt: now, lte: warningWindow },
    },
    include: { project: true },
  });

  for (const job of approachingJobs) {
    await prisma.executionJob.update({
      where: { id: job.id },
      data: { deadlineWarned: true },
    });
    emitToUser(job.project.userId, REALTIME_EVENTS.PROJECT_DEADLINE_APPROACHING, {
      projectId: job.projectId,
      deadlineAt: job.deadlineAt,
    });
    await dispatchNotification({
      userId: job.project.userId,
      type: 'DEADLINE_ALERT',
      title: `Deadline Approaching: ${job.project.name}`,
      body: 'Less than 10 minutes remaining before automatic deadline stop.',
      linkUrl: `/projects/${job.projectId}`,
      data: { projectId: job.projectId },
    });
  }

  // 3. Enforce expired deadlines
  const expiredJobs = await prisma.executionJob.findMany({
    where: {
      status: { in: ['RUNNING', 'PAUSED'] },
      deadlineAt: { lte: now },
    },
    include: { project: true },
  });

  for (const job of expiredJobs) {
    await prisma.$transaction([
      prisma.executionJob.update({
        where: { id: job.id },
        data: { status: 'EXPIRED', endedAt: now, exitReason: 'DEADLINE_EXPIRED' },
      }),
      prisma.project.update({
        where: { id: job.projectId },
        data: { status: 'DEADLINE_EXPIRED', stoppedAt: now },
      }),
      prisma.permissionRequest.updateMany({
        where: { projectId: job.projectId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      }),
      prisma.activityLog.create({
        data: {
          projectId: job.projectId,
          level: 'WARNING',
          message: 'Project execution deadline expired. Agent operations safely stopped and cleanup triggered.',
        },
      }),
    ]);

    emitToUser(job.project.userId, REALTIME_EVENTS.PROJECT_STOPPED, {
      projectId: job.projectId,
      reason: 'DEADLINE_EXPIRED',
    });
    emitToDevice(job.project.deviceId, REALTIME_EVENTS.PROJECT_STOPPED, {
      projectId: job.projectId,
      action: 'cleanup_and_stop',
      reason: 'DEADLINE_EXPIRED',
    });
    await dispatchNotification({
      userId: job.project.userId,
      type: 'DEADLINE_ALERT',
      title: `Deadline Expired: ${job.project.name}`,
      body: 'Execution reached its configured deadline and was safely stopped.',
      linkUrl: `/projects/${job.projectId}`,
      data: { projectId: job.projectId },
    });
  }
}
