'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, RiskBadge, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface ApprovalRow {
  id: string;
  actionType: string;
  requestedCommand: string;
  reason: string;
  riskLevel: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  project: { id: string; name: string; agentName: string };
  device: { id: string; name: string };
}

export default function ApprovalsPage() {
  const { socket } = useCloudPilot();
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);

  const load = useCallback(async () => {
    const query = filter === 'PENDING' ? '?status=PENDING' : '';
    const res = await apiFetch<{ approvals: ApprovalRow[] }>(`/api/approvals${query}`);
    setApprovals(res.approvals);
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void load();
    const evs = [
      REALTIME_EVENTS.PERMISSION_REQUESTED,
      REALTIME_EVENTS.PERMISSION_APPROVED,
      REALTIME_EVENTS.PERMISSION_REJECTED,
      REALTIME_EVENTS.PERMISSION_EXPIRED,
      REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED,
    ];
    evs.forEach((e) => socket.on(e, refresh));
    return () => {
      evs.forEach((e) => socket.off(e, refresh));
    };
  }, [socket, load]);

  return (
    <AppShell
      title="Mobile Approvals"
      subtitle="Authorize, scope-limit, reject, or redirect AI agent actions"
      actions={
        <div className="flex gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 p-1">
          <button
            onClick={() => setFilter('PENDING')}
            className={`rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer ${
              filter === 'PENDING' ? 'bg-blue-600 text-white' : 'text-slate-400'
            }`}
          >
            Pending
          </button>
          <button
            onClick={() => setFilter('ALL')}
            className={`rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer ${
              filter === 'ALL' ? 'bg-blue-600 text-white' : 'text-slate-400'
            }`}
          >
            History
          </button>
        </div>
      }
    >
      {approvals.length === 0 ? (
        <Card className="p-8 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-slate-500" />
          <h2 className="mt-3 text-base font-semibold text-white">
            {filter === 'PENDING' ? 'No pending permission requests' : 'No approval history yet'}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Requests triggered by Antigravity&apos;s <code className="mono">request_mobile_approval</code> MCP tool appear here in real time.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {approvals.map((a) => (
            <Card key={a.id} className="p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge risk={a.riskLevel} />
                    <StatusBadge status={a.status} />
                    <span className="text-xs font-medium text-slate-400">
                      {a.project.name} • {a.project.agentName}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-white">{a.actionType}</h3>
                  <p className="mt-1 text-xs text-slate-300">{a.reason}</p>
                  <pre className="mono mt-2 overflow-x-auto rounded-xl bg-slate-950/90 p-2.5 text-xs text-blue-300">
                    {a.requestedCommand}
                  </pre>
                  <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
                    <span>Device: {a.device.name}</span>
                    <span>Requested: {new Date(a.createdAt).toLocaleString()}</span>
                    <span>Expires: {new Date(a.expiresAt).toLocaleTimeString()}</span>
                  </div>
                </div>
                <Link href={`/approvals/${a.id}`}>
                  <Button size="sm" variant={a.status === 'PENDING' ? 'primary' : 'secondary'}>
                    {a.status === 'PENDING' ? 'Decide Now' : 'View Details'}
                  </Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </AppShell>
  );
}
