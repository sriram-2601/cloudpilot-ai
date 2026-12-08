import { z } from 'zod';

export const EXECUTION_MODES = ['MANUAL_APPROVAL', 'SAFE_AUTO', 'RESTRICTED'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const APPROVAL_DECISIONS = [
  'APPROVE_ONCE',
  'APPROVE_WITH_SCOPE',
  'REJECT',
  'CUSTOM_INSTRUCTION',
] as const;
export type ApprovalDecisionType = (typeof APPROVAL_DECISIONS)[number];

export const APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED_ONCE',
  'APPROVED_WITH_SCOPE',
  'REJECTED',
  'CUSTOM_INSTRUCTION',
  'EXPIRED',
  'CANCELLED',
  'CONSUMED',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const PROJECT_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'RUNNING',
  'PAUSED',
  'STOPPED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'DEADLINE_EXPIRED',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const DEVICE_STATUSES = ['PENDING_PAIRING', 'ONLINE', 'OFFLINE', 'REVOKED'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export const LOG_LEVELS = ['INFO', 'WARNING', 'ERROR', 'APPROVAL', 'EXECUTION'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const REALTIME_EVENTS = {
  AGENT_CONNECTED: 'agent:connected',
  AGENT_DISCONNECTED: 'agent:disconnected',
  DEVICE_STATUS: 'device:status',
  DEVICE_HEARTBEAT: 'device:heartbeat',
  PROJECT_STARTED: 'project:started',
  PROJECT_PAUSED: 'project:paused',
  PROJECT_RESUMED: 'project:resumed',
  PROJECT_STOPPED: 'project:stopped',
  PROJECT_COMPLETED: 'project:completed',
  PROJECT_DEADLINE_APPROACHING: 'project:deadline_approaching',
  PROJECT_METRICS: 'project:metrics',
  PROJECT_LOG: 'project:log',
  PROJECT_TASK_UPDATED: 'project:task_updated',
  PROJECT_SCREENSHOT: 'project:screenshot',
  PERMISSION_REQUESTED: 'permission:requested',
  PERMISSION_APPROVED: 'permission:approved',
  PERMISSION_REJECTED: 'permission:rejected',
  PERMISSION_EXPIRED: 'permission:expired',
  CUSTOM_INSTRUCTION_RECEIVED: 'permission:custom_instruction',
  TASK_COMPLETED: 'task:completed',
  ERROR_OCCURRED: 'error:occurred',
  NOTIFICATION_NEW: 'notification:new',
  REMOTE_DESKTOP_SESSION_STARTED: 'remote_desktop:session_started',
  REMOTE_DESKTOP_SESSION_ENDED: 'remote_desktop:session_ended',
  REMOTE_DESKTOP_FRAME: 'remote_desktop:frame',
  REMOTE_DESKTOP_INPUT: 'remote_desktop:input',
  SYNC_STATE: 'sync:state',
} as const;

export const RegisterSchema = z.object({
  email: z.string().email().max(255),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  name: z.string().min(2).max(100),
});

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totpCode: z.string().length(6).optional(),
});

export const CreateProjectSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(2000).default(''),
  agentName: z.string().min(1).max(80).default('Antigravity'),
  deviceId: z.string().uuid(),
  workspaceDir: z.string().min(1).max(500),
  instructions: z.string().min(5).max(20000),
  maxDurationMinutes: z.number().int().min(5).max(1440).default(180),
  deadlineAt: z.string().datetime().optional(),
  scheduledStartAt: z.string().datetime().optional(),
  maxResourceBudgetUsd: z.number().min(0).max(10000).default(25),
  executionMode: z.enum(EXECUTION_MODES).default('MANUAL_APPROVAL'),
  permissionPolicy: z
    .object({
      autoApproveReadOnly: z.boolean().default(false),
      requireMobileForHighRisk: z.boolean().default(true),
      allowedCommands: z.array(z.string()).default([]),
      deniedCommands: z.array(z.string()).default([]),
      cleanupOnDeadline: z.boolean().default(true),
    })
    .default({}),
});

export const RequestApprovalSchema = z.object({
  projectId: z.string().uuid(),
  deviceId: z.string().uuid(),
  agentId: z.string().min(1).max(120),
  actionType: z.string().min(1).max(80),
  requestedCommand: z.string().min(1).max(4000),
  reason: z.string().min(2).max(2000),
  riskLevel: z.enum(RISK_LEVELS),
  requestedScope: z.string().min(1).max(1000),
  expiresInSeconds: z.number().int().min(30).max(1800).default(300),
  supportingInfo: z.record(z.unknown()).optional(),
  nonce: z.string().min(16).max(128),
});

export const DecideApprovalSchema = z.object({
  decision: z.enum(APPROVAL_DECISIONS),
  approvedScope: z.string().max(1000).optional(),
  customInstruction: z.string().max(4000).optional(),
  commandHash: z.string().min(32).max(128),
  mobileDeviceId: z.string().max(128).optional(),
});

export const DANGEROUS_COMMAND_PATTERNS: RegExp[] = [
  /\brm\s+-rf\s+\/(\s|$)/i,
  /\bformat\s+[a-z]:/i,
  /\bdel\s+\/s\s+\/q\s+[a-z]:\\/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /:\(\)\{\s*:\|:&\s*\};:/,
  /\breg\s+delete\s+HKLM/i,
  /\bpowershell\b.*-EncodedCommand/i,
  /\bInvoke-Expression\b/i,
  /\bcurl\b.*\|\s*(sh|bash|powershell|pwsh)/i,
  /\bwget\b.*\|\s*(sh|bash|powershell|pwsh)/i,
];

export function isCommandDeniedByBaselinePolicy(command: string): { denied: boolean; reason?: string } {
  for (const pattern of DANGEROUS_COMMAND_PATTERNS) {
    if (pattern.test(command)) {
      return {
        denied: true,
        reason: `Command matches baseline denylist pattern: ${pattern.source}`,
      };
    }
  }
  return { denied: false };
}
