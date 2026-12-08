'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Activity,
  Bot,
  CheckCircle2,
  FolderKanban,
  Laptop,
  Plus,
  QrCode,
  ShieldAlert,
} from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, RiskBadge, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DeviceItem {
  id: string;
  name: string;
  status: string;
  osInfo?: string;
  hostname?: string;
  cpuPercent?: number;
  memoryPercent?: number;
  lastHeartbeatAt?: string;
}

interface ProjectItem {
  id: string;
  name: string;
  status: string;
  agentName: string;
  currentTask?: string;
  executionMode: string;
  device: { name: string; status: string };
}

interface ApprovalItem {
  id: string;
  actionType: string;
  requestedCommand: string;
  riskLevel: string;
  status: string;
  expiresAt: string;
  project: { id: string; name: string; agentName: string };
  device: { id: string; name: string };
}

export default function DashboardPage() {
  const { socket } = useCloudPilot();
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string; status: string }>>([]);

  const loadData = useCallback(async () => {
    try {
      const [dRes, pRes, aRes, agRes] = await Promise.all([
        apiFetch<{ devices: DeviceItem[] }>('/api/devices'),
        apiFetch<{ projects: ProjectItem[] }>('/api/projects'),
        apiFetch<{ approvals: ApprovalItem[] }>('/api/approvals?status=PENDING'),
        apiFetch<{ agents: Array<{ id: string; name: string; status: string }> }>('/api/agents'),
      ]);
      setDevices(dRes.devices);
      setProjects(pRes.projects);
      setApprovals(aRes.approvals);
      setAgents(agRes.agents);
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void loadData();
    const events = [
      REALTIME_EVENTS.DEVICE_STATUS,
      REALTIME_EVENTS.DEVICE_HEARTBEAT,
      REALTIME_EVENTS.PROJECT_STARTED,
      REALTIME_EVENTS.PROJECT_PAUSED,
      REALTIME_EVENTS.PROJECT_STOPPED,
      REALTIME_EVENTS.PROJECT_COMPLETED,
      REALTIME_EVENTS.PERMISSION_REQUESTED,
      REALTIME_EVENTS.PERMISSION_APPROVED,
      REALTIME_EVENTS.PERMISSION_REJECTED,
      REALTIME_EVENTS.PERMISSION_EXPIRED,
    ];
    events.forEach((ev) => socket.on(ev, refresh));
    return () => {
      events.forEach((ev) => socket.off(ev, refresh));
    };
  }, [socket, loadData]);

  const runningProjects = projects.filter((p) => p.status === 'RUNNING' || p.status === 'PAUSED');
  const completedProjects = projects.filter((p) => p.status === 'COMPLETED');
  const onlineDevices = devices.filter((d) => d.status === 'ONLINE');

  const stats = [
    {
      label: 'Pending Approvals',
      value: approvals.length,
      icon: ShieldAlert,
      accent: approvals.length > 0 ? 'text-rose-400' : 'text-slate-400',
      href: '/approvals',
    },
    {
      label: 'Running Projects',
      value: runningProjects.length,
      icon: FolderKanban,
      accent: 'text-blue-400',
      href: '/projects',
    },
    {
      label: 'Connected Devices',
      value: `${onlineDevices.length}/${devices.length}`,
      icon: Laptop,
      accent: 'text-emerald-400',
      href: '/devices',
    },
    {
      label: 'Completed Projects',
      value: completedProjects.length,
      icon: CheckCircle2,
      accent: 'text-violet-400',
      href: '/projects',
    },
  ];

  return (
    <AppShell
      title="Command Center"
      subtitle="Live agents, remote approvals, and paired workstations"
      actions={
        <div className="flex items-center gap-2">
          <Link href="/devices/pair">
            <Button variant="secondary" size="sm">
              <QrCode className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Pair Device</span>
            </Button>
          </Link>
          <Link href="/projects?new=1">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              <span>New Project</span>
            </Button>
          </Link>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Top Metrics */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map((s, idx) => {
            const Icon = s.icon;
            return (
              <motion.div
                key={s.label}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04 }}
              >
                <Link href={s.href}>
                  <Card className="p-4 transition-colors hover:border-slate-700">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-400">{s.label}</span>
                      <Icon className={`h-4 w-4 ${s.accent}`} />
                    </div>
                    <div className="mt-2 text-2xl font-bold text-white">{s.value}</div>
                  </Card>
                </Link>
              </motion.div>
            );
          })}
        </div>

        {/* Urgent Pending Approvals */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Pending Mobile Approvals
            </h2>
            <Link href="/approvals" className="text-xs font-medium text-blue-400 hover:text-blue-300">
              View all →
            </Link>
          </div>
          {approvals.length === 0 ? (
            <Card className="p-5 text-center text-xs text-slate-400">
              No pending approval requests. Your agents will notify you here and via push when action is required.
            </Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {approvals.map((req) => (
                <Card key={req.id} className="border-amber-500/30 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <RiskBadge risk={req.riskLevel} />
                        <span className="truncate text-xs text-slate-400">{req.project.name}</span>
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-white">{req.actionType}</h3>
                      <p className="mono mt-1 truncate rounded-lg bg-slate-950/80 px-2.5 py-1.5 text-xs text-blue-300">
                        {req.requestedCommand}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">
                      {req.device.name} • {req.project.agentName}
                    </span>
                    <Link href={`/approvals/${req.id}`}>
                      <Button size="sm">Review &amp; Decide</Button>
                    </Link>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* Running Projects & Connected Devices */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                Active Projects &amp; Agents
              </h2>
              <Link href="/projects" className="text-xs font-medium text-blue-400">
                All projects →
              </Link>
            </div>
            {projects.length === 0 ? (
              <Card className="p-5 text-center text-xs text-slate-400">
                No projects yet. Create a project to start controlling Antigravity remotely.
              </Card>
            ) : (
              <div className="space-y-2.5">
                {projects.slice(0, 5).map((p) => (
                  <Link key={p.id} href={`/projects/${p.id}`} className="block">
                    <Card className="p-4 transition-colors hover:border-blue-500/40">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-white">{p.name}</div>
                          <div className="mt-0.5 truncate text-xs text-slate-400">
                            {p.agentName} on {p.device?.name} • {p.currentTask || 'Ready'}
                          </div>
                        </div>
                        <StatusBadge status={p.status} />
                      </div>
                    </Card>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                Paired Workstations &amp; Agents ({agents.length})
              </h2>
              <Link href="/devices" className="text-xs font-medium text-blue-400">
                Manage →
              </Link>
            </div>
            {devices.length === 0 ? (
              <Card className="p-5 text-center text-xs text-slate-400">
                No paired workstations.{' '}
                <Link href="/devices/pair" className="text-blue-400 underline">
                  Pair your desktop now
                </Link>
                .
              </Card>
            ) : (
              <div className="space-y-2.5">
                {devices.map((d) => (
                  <Card key={d.id} className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold text-white">{d.name}</div>
                        <div className="text-xs text-slate-400">
                          {d.hostname || 'Workstation'} • {d.osInfo || 'Windows'}
                        </div>
                      </div>
                      <StatusBadge status={d.status} />
                    </div>
                    <div className="mt-3 flex items-center gap-4 text-xs text-slate-400">
                      <span className="flex items-center gap-1">
                        <Activity className="h-3.5 w-3.5 text-blue-400" />
                        CPU: {d.cpuPercent != null ? `${d.cpuPercent.toFixed(0)}%` : '—'}
                      </span>
                      <span className="flex items-center gap-1">
                        <Bot className="h-3.5 w-3.5 text-violet-400" />
                        RAM: {d.memoryPercent != null ? `${d.memoryPercent.toFixed(0)}%` : '—'}
                      </span>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
