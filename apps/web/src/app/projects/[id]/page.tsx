'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  CheckCircle2,
  Clock,
  Cpu,
  Pause,
  Play,
  RotateCcw,
  Send,
  Square,
  XCircle,
} from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, Input, RiskBadge, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface ProjectDetail {
  id: string;
  name: string;
  description: string;
  agentName: string;
  workspaceDir: string;
  instructions: string;
  maxDurationMinutes: number;
  deadlineAt?: string;
  startedAt?: string;
  lastActivityAt?: string;
  executionMode: string;
  status: string;
  currentTask?: string;
  device: {
    id: string;
    name: string;
    status: string;
    cpuPercent?: number;
    memoryPercent?: number;
    lastHeartbeatAt?: string;
  };
  tasks: Array<{ id: string; title: string; status: string; errorMessage?: string }>;
  executionJobs: Array<{ cpuPercent?: number; memoryMb?: number }>;
  permissionRequests: Array<{
    id: string;
    actionType: string;
    requestedCommand: string;
    riskLevel: string;
    status: string;
  }>;
  screenshots: Array<{ id: string; imageUrl: string; caption?: string; createdAt: string }>;
  activityLogs: Array<{
    id: string;
    level: string;
    message: string;
    commandDesc?: string;
    executionResult?: string;
    errorInfo?: string;
    createdAt: string;
  }>;
}

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { socket } = useCloudPilot();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [instruction, setInstruction] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ project: ProjectDetail }>(`/api/projects/${id}`);
    setProject(res.project);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void load();
    const events = [
      REALTIME_EVENTS.PROJECT_STARTED,
      REALTIME_EVENTS.PROJECT_PAUSED,
      REALTIME_EVENTS.PROJECT_RESUMED,
      REALTIME_EVENTS.PROJECT_STOPPED,
      REALTIME_EVENTS.PROJECT_COMPLETED,
      REALTIME_EVENTS.PROJECT_LOG,
      REALTIME_EVENTS.PROJECT_TASK_UPDATED,
      REALTIME_EVENTS.PROJECT_METRICS,
      REALTIME_EVENTS.PROJECT_SCREENSHOT,
      REALTIME_EVENTS.PERMISSION_REQUESTED,
      REALTIME_EVENTS.PERMISSION_APPROVED,
      REALTIME_EVENTS.PERMISSION_REJECTED,
      REALTIME_EVENTS.DEVICE_HEARTBEAT,
    ];
    events.forEach((e) => socket.on(e, refresh));
    return () => {
      events.forEach((e) => socket.off(e, refresh));
    };
  }, [socket, load]);

  const lifecycle = async (action: 'start' | 'pause' | 'resume' | 'stop' | 'cancel' | 'restart') => {
    setBusyAction(action);
    try {
      await apiFetch(`/api/projects/${id}/${action}`, { method: 'POST' });
      await load();
    } finally {
      setBusyAction(null);
    }
  };

  const sendInstruction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instruction.trim()) return;
    await apiFetch(`/api/projects/${id}/instructions`, {
      method: 'POST',
      body: JSON.stringify({ instruction }),
    });
    setInstruction('');
    await load();
  };

  if (!project) {
    return (
      <AppShell title="Project Details">
        <div className="text-xs text-slate-400">Loading project…</div>
      </AppShell>
    );
  }

  const completedTasks = project.tasks.filter((t) => t.status === 'COMPLETED').length;
  const pendingTasks = project.tasks.filter(
    (t) => t.status === 'PENDING' || t.status === 'IN_PROGRESS',
  ).length;
  const failedTasks = project.tasks.filter((t) => t.status === 'FAILED').length;

  const elapsedSec = project.startedAt
    ? Math.max(0, Math.floor((nowMs - new Date(project.startedAt).getTime()) / 1000))
    : 0;
  const remainingSec = project.deadlineAt
    ? Math.max(0, Math.floor((new Date(project.deadlineAt).getTime() - nowMs) / 1000))
    : 0;

  const fmtDuration = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}h ${m}m ${sec}s`;
  };

  const pendingApprovals = project.permissionRequests.filter((r) => r.status === 'PENDING');

  return (
    <AppShell
      title={project.name}
      subtitle={`${project.agentName} on ${project.device.name} • ${project.workspaceDir}`}
      actions={<StatusBadge status={project.status} />}
    >
      <div className="space-y-6">
        {/* Remote Lifecycle Controls */}
        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            {(project.status === 'DRAFT' || project.status === 'SCHEDULED') && (
              <Button size="sm" onClick={() => lifecycle('start')} disabled={!!busyAction}>
                <Play className="h-3.5 w-3.5" /> Start
              </Button>
            )}
            {project.status === 'RUNNING' && (
              <Button
                size="sm"
                variant="warning"
                onClick={() => lifecycle('pause')}
                disabled={!!busyAction}
              >
                <Pause className="h-3.5 w-3.5" /> Pause
              </Button>
            )}
            {project.status === 'PAUSED' && (
              <Button
                size="sm"
                variant="success"
                onClick={() => lifecycle('resume')}
                disabled={!!busyAction}
              >
                <Play className="h-3.5 w-3.5" /> Resume
              </Button>
            )}
            {(project.status === 'RUNNING' || project.status === 'PAUSED') && (
              <>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => lifecycle('stop')}
                  disabled={!!busyAction}
                >
                  <Square className="h-3.5 w-3.5" /> Stop
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => lifecycle('cancel')}
                  disabled={!!busyAction}
                >
                  <XCircle className="h-3.5 w-3.5" /> Cancel
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => lifecycle('restart')}
              disabled={!!busyAction}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restart
            </Button>
          </div>
        </Card>

        {/* Live Telemetry Grid */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card className="p-4">
            <div className="text-[11px] text-slate-400">Current Task</div>
            <div className="mt-1 truncate text-sm font-semibold text-white">
              {project.currentTask || 'Waiting for agent'}
            </div>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Clock className="h-3.5 w-3.5 text-blue-400" /> Elapsed / Remaining
            </div>
            <div className="mono mt-1 text-xs font-semibold text-white">
              {fmtDuration(elapsedSec)} / {fmtDuration(remainingSec)}
            </div>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Cpu className="h-3.5 w-3.5 text-violet-400" /> CPU &amp; Memory
            </div>
            <div className="mt-1 text-sm font-semibold text-white">
              {project.device.cpuPercent != null ? `${project.device.cpuPercent.toFixed(0)}%` : '—'} CPU •{' '}
              {project.device.memoryPercent != null ? `${project.device.memoryPercent.toFixed(0)}%` : '—'} RAM
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-[11px] text-slate-400">Tasks (Done / Pend / Fail)</div>
            <div className="mt-1 text-sm font-semibold text-white">
              <span className="text-emerald-400">{completedTasks}</span> /{' '}
              <span className="text-amber-400">{pendingTasks}</span> /{' '}
              <span className="text-rose-400">{failedTasks}</span>
            </div>
          </Card>
        </div>

        {/* Pending Approvals Banner */}
        {pendingApprovals.length > 0 && (
          <Card className="border-amber-500/40 bg-amber-500/5 p-4">
            <h3 className="text-sm font-bold text-amber-300">
              {pendingApprovals.length} Approval Request(s) Waiting for Your Phone
            </h3>
            <div className="mt-3 space-y-2">
              {pendingApprovals.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <RiskBadge risk={req.riskLevel} />
                      <span className="text-xs font-semibold text-white">{req.actionType}</span>
                    </div>
                    <div className="mono mt-1 truncate text-xs text-blue-300">
                      {req.requestedCommand}
                    </div>
                  </div>
                  <Link href={`/approvals/${req.id}`}>
                    <Button size="sm">Decide Now</Button>
                  </Link>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Send Additional Instructions from Phone */}
        <Card className="p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Send Additional Instruction to {project.agentName}
          </h3>
          <form onSubmit={sendInstruction} className="flex gap-2">
            <Input
              placeholder="e.g., Also add unit tests for the billing webhook before committing…"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
            <Button type="submit">
              <Send className="h-4 w-4" />
              Send
            </Button>
          </form>
        </Card>

        {/* Task History & Activity Logs */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-bold text-white">Task History</h3>
            {project.tasks.length === 0 ? (
              <p className="text-xs text-slate-400">No tasks reported yet.</p>
            ) : (
              <div className="space-y-2">
                {project.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2
                        className={`h-4 w-4 shrink-0 ${
                          t.status === 'COMPLETED'
                            ? 'text-emerald-400'
                            : t.status === 'FAILED'
                              ? 'text-rose-400'
                              : 'text-slate-500'
                        }`}
                      />
                      <span className="truncate text-xs text-slate-200">{t.title}</span>
                    </div>
                    <StatusBadge status={t.status} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="mb-3 text-sm font-bold text-white">Activity &amp; Execution Log</h3>
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {project.activityLogs.length === 0 ? (
                <p className="text-xs text-slate-400">No logs recorded yet.</p>
              ) : (
                project.activityLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/70 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span className="font-bold text-blue-400">{log.level}</span>
                      <span>{new Date(log.createdAt).toLocaleTimeString()}</span>
                    </div>
                    <div className="mt-1 text-slate-200">{log.message}</div>
                    {log.commandDesc && (
                      <div className="mono mt-1 text-[11px] text-blue-300">$ {log.commandDesc}</div>
                    )}
                    {log.errorInfo && (
                      <div className="mt-1 text-[11px] text-rose-300">{log.errorInfo}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Screenshot History */}
        {project.screenshots.length > 0 && (
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-bold text-white">Screenshot History</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {project.screenshots.map((s) => (
                <div key={s.id} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                  <img src={s.imageUrl} alt={s.caption || 'Agent capture'} className="w-full object-cover" />
                  {s.caption && <p className="p-2 text-xs text-slate-300">{s.caption}</p>}
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
