import { prisma } from '../db/prisma.js';

export interface AuditInput {
  userId?: string | null;
  deviceId?: string | null;
  projectId?: string | null;
  eventType: string;
  actorType: 'USER' | 'DEVICE' | 'AGENT' | 'SYSTEM';
  actorId: string;
  ipAddress?: string | null;
  details?: Record<string, unknown>;
}

export async function recordAuditEvent(input: AuditInput): Promise<void> {
  try {
    await prisma.auditEvent.create({
      data: {
        userId: input.userId ?? null,
        deviceId: input.deviceId ?? null,
        projectId: input.projectId ?? null,
        eventType: input.eventType,
        actorType: input.actorType,
        actorId: input.actorId,
        ipAddress: input.ipAddress ?? null,
        details: (input.details ?? {}) as object,
      },
    });
  } catch (err) {
    console.error('[Audit] Failed to record audit event:', err);
  }
}
