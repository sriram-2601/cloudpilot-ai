'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FolderPlus, Play, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Button, Card, Input, Select, StatusBadge, Textarea } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DeviceOption {
  id: string;
  name: string;
  status: string;
  workspaceRoot?: string;
}

interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  agentName: string;
  status: string;
  executionMode: string;
  maxDurationMinutes: number;
  deadlineAt?: string;
  currentTask?: string;
  device: { id: string; name: string; status: string };
  tasks: Array<{ status: string }>;
  permissionRequests: Array<{ id: string }>;
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    name: '',
    description: '',
    agentName: 'Antigravity',
    deviceId: '',
    workspaceDir: '',
    instructions: '',
    maxDurationMinutes: 180,
    scheduledStartAt: '',
    maxResourceBudgetUsd: 25,
    executionMode: 'MANUAL_APPROVAL' as 'MANUAL_APPROVAL' | 'SAFE_AUTO' | 'RESTRICTED',
    autoApproveReadOnly: false,
    deniedCommands: 'rm -rf, format, shutdown',
  });

  const load = useCallback(async () => {
    const [pRes, dRes] = await Promise.all([
      apiFetch<{ projects: ProjectSummary[] }>('/api/projects'),
      apiFetch<{ devices: DeviceOption[] }>('/api/devices'),
    ]);
    setProjects(pRes.projects);
    const activeDevices = dRes.devices.filter((d) => d.status !== 'REVOKED');
    setDevices(activeDevices);
    if (activeDevices.length > 0 && !form.deviceId) {
      setForm((f) => ({
        ...f,
        deviceId: activeDevices[0].id,
        workspaceDir: f.workspaceDir || activeDevices[0].workspaceRoot || 'C:\\Projects\\MyApp',
      }));
    }
  }, [form.deviceId]);

  useEffect(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('new') === '1') {
      setShowCreate(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ project: ProjectSummary }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          agentName: form.agentName,
          deviceId: form.deviceId,
          workspaceDir: form.workspaceDir,
          instructions: form.instructions,
          maxDurationMinutes: Number(form.maxDurationMinutes),
          ...(form.scheduledStartAt
            ? { scheduledStartAt: new Date(form.scheduledStartAt).toISOString() }
            : {}),
          maxResourceBudgetUsd: Number(form.maxResourceBudgetUsd),
          executionMode: form.executionMode,
          permissionPolicy: {
            autoApproveReadOnly: form.autoApproveReadOnly,
            requireMobileForHighRisk: true,
            deniedCommands: form.deniedCommands
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            cleanupOnDeadline: true,
          },
        }),
      });
      setShowCreate(false);
      setForm((f) => ({ ...f, name: '', description: '', instructions: '' }));
      await load();
      // Automatically start if not scheduled for future
      if (!form.scheduledStartAt && res.project?.id) {
        await apiFetch(`/api/projects/${res.project.id}/start`, { method: 'POST' });
        await load();
      }
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Projects"
      subtitle="Configure remote agent tasks, deadlines, budgets, and permission policies"
      actions={
        <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="h-3.5 w-3.5" />
          {showCreate ? 'Close Form' : 'New Project'}
        </Button>
      }
    >
      <div className="space-y-6">
        {showCreate && (
          <Card className="border-blue-500/30 p-5 md:p-6">
            <div className="mb-4 flex items-center gap-2">
              <FolderPlus className="h-5 w-5 text-blue-400" />
              <h2 className="text-base font-bold text-white">Create Remote Agent Project</h2>
            </div>

            {error && (
              <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                {error}
              </div>
            )}

            <form onSubmit={handleCreate} className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Project Name</label>
                <Input
                  required
                  placeholder="Build My SaaS Application"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">AI Agent Name</label>
                <Input
                  required
                  value={form.agentName}
                  onChange={(e) => setForm({ ...form, agentName: e.target.value })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Target Desktop Device
                </label>
                <Select
                  required
                  value={form.deviceId}
                  onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
                >
                  <option value="">Select paired workstation…</option>
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.status})
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Workspace Directory
                </label>
                <Input
                  required
                  className="mono"
                  placeholder="C:\Users\you\projects\saas-app"
                  value={form.workspaceDir}
                  onChange={(e) => setForm({ ...form, workspaceDir: e.target.value })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Max Execution Duration (minutes)
                </label>
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  value={form.maxDurationMinutes}
                  onChange={(e) =>
                    setForm({ ...form, maxDurationMinutes: Number(e.target.value) })
                  }
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Execution Mode (Safe Defaults)
                </label>
                <Select
                  value={form.executionMode}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      executionMode: e.target.value as 'MANUAL_APPROVAL' | 'SAFE_AUTO' | 'RESTRICTED',
                    })
                  }
                >
                  <option value="MANUAL_APPROVAL">Manual Approval (Recommended)</option>
                  <option value="SAFE_AUTO">Safe Automatic Execution</option>
                  <option value="RESTRICTED">Restricted Execution</option>
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Scheduled Start (Optional)
                </label>
                <Input
                  type="datetime-local"
                  value={form.scheduledStartAt}
                  onChange={(e) => setForm({ ...form, scheduledStartAt: e.target.value })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Max Resource Budget (USD)
                </label>
                <Input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.maxResourceBudgetUsd}
                  onChange={(e) =>
                    setForm({ ...form, maxResourceBudgetUsd: Number(e.target.value) })
                  }
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">Description</label>
                <Input
                  placeholder="Full-stack Next.js + Stripe SaaS MVP"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Project Prompt / Agent Instructions
                </label>
                <Textarea
                  rows={4}
                  required
                  placeholder="Build the complete SaaS app, run tests, and request mobile approval before installing new packages or deploying."
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Denied Command Patterns (comma-separated)
                </label>
                <Input
                  className="mono"
                  value={form.deniedCommands}
                  onChange={(e) => setForm({ ...form, deniedCommands: e.target.value })}
                />
              </div>

              <div className="flex items-center justify-end gap-2 md:col-span-2">
                <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting || !form.deviceId}>
                  <Play className="h-4 w-4" />
                  {submitting ? 'Launching…' : 'Create & Start Project'}
                </Button>
              </div>
            </form>
          </Card>
        )}

        {projects.length === 0 ? (
          <Card className="p-8 text-center text-xs text-slate-400">
            No projects created yet. Click &ldquo;New Project&rdquo; to launch a remote workflow.
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {projects.map((p) => {
              const completedCount = p.tasks.filter((t) => t.status === 'COMPLETED').length;
              const pendingApprovals = p.permissionRequests.length;
              return (
                <Link key={p.id} href={`/projects/${p.id}`}>
                  <Card className="h-full p-5 transition-colors hover:border-blue-500/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-bold text-white">{p.name}</h3>
                        <p className="mt-0.5 truncate text-xs text-slate-400">
                          {p.agentName} • {p.device.name} ({p.device.status})
                        </p>
                      </div>
                      <StatusBadge status={p.status} />
                    </div>
                    {p.description && (
                      <p className="mt-2 line-clamp-2 text-xs text-slate-300">{p.description}</p>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span>Mode: {p.executionMode.replace(/_/g, ' ')}</span>
                      <span>
                        Tasks: {completedCount}/{p.tasks.length}
                      </span>
                      <span>Limit: {p.maxDurationMinutes}m</span>
                      {pendingApprovals > 0 && (
                        <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">
                          {pendingApprovals} pending approval
                        </span>
                      )}
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
