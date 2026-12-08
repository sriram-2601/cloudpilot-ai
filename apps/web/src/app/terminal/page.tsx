'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Card, Select } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface LogEntry {
  id: string;
  level: string;
  message: string;
  commandDesc?: string;
  executionResult?: string;
  errorInfo?: string;
  createdAt: string;
}

const LEVELS = ['ALL', 'INFO', 'WARNING', 'ERROR', 'APPROVAL', 'EXECUTION'] as const;

export default function TerminalPage() {
  const { socket } = useCloudPilot();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [levelFilter, setLevelFilter] = useState<(typeof LEVELS)[number]>('ALL');
  const [logs, setLogs] = useState<LogEntry[]>([]);

  useEffect(() => {
    void (async () => {
      const res = await apiFetch<{ projects: Array<{ id: string; name: string }> }>('/api/projects');
      setProjects(res.projects);
      if (res.projects.length > 0) {
        setSelectedProjectId(res.projects[0].id);
      }
    })();
  }, []);

  const loadLogs = useCallback(async () => {
    if (!selectedProjectId) return;
    const query = levelFilter === 'ALL' ? '' : `?level=${levelFilter}`;
    const res = await apiFetch<{ logs: LogEntry[] }>(
      `/api/projects/${selectedProjectId}/logs${query}`,
    );
    setLogs(res.logs);
  }, [selectedProjectId, levelFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (!socket) return;
    const onLog = (entry: LogEntry & { projectId?: string }) => {
      if (entry.projectId && entry.projectId !== selectedProjectId) return;
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return;
      setLogs((prev) => [entry, ...prev].slice(0, 200));
    };
    socket.on(REALTIME_EVENTS.PROJECT_LOG, onLog);
    return () => {
      socket.off(REALTIME_EVENTS.PROJECT_LOG, onLog);
    };
  }, [socket, selectedProjectId, levelFilter]);

  return (
    <AppShell title="Live Terminal & Logs" subtitle="Real-time redacted execution stream">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="w-full sm:w-64">
            <Select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
            >
              {projects.length === 0 && <option value="">No projects available</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LEVELS.map((lvl) => (
              <button
                key={lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                  levelFilter === lvl
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <Card className="mono overflow-hidden border-slate-800 bg-[#050811] p-4">
          {logs.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No log entries match the selected filter.
            </div>
          ) : (
            <div className="max-h-[65vh] space-y-2.5 overflow-y-auto text-xs">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-lg border border-slate-800/70 bg-slate-950/80 p-3"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-bold ${
                        log.level === 'ERROR'
                          ? 'text-rose-400'
                          : log.level === 'WARNING'
                            ? 'text-amber-400'
                            : log.level === 'APPROVAL'
                              ? 'text-violet-400'
                              : 'text-blue-400'
                      }`}
                    >
                      [{log.level}]
                    </span>
                    <span className="text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-100">{log.message}</div>
                  {log.commandDesc && (
                    <div className="mt-1 text-emerald-300">$ {log.commandDesc}</div>
                  )}
                  {log.executionResult && (
                    <div className="mt-1 text-slate-400">Result: {log.executionResult}</div>
                  )}
                  {log.errorInfo && (
                    <div className="mt-1 text-rose-300">Error: {log.errorInfo}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
