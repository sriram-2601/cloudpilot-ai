'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Laptop,
  MessageSquare,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, Input, RiskBadge, StatusBadge, Textarea } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface ApprovalDetail {
  id: string;
  actionType: string;
  requestedCommand: string;
  commandHash: string;
  reason: string;
  riskLevel: string;
  requestedScope: string;
  supportingInfo?: Record<string, unknown>;
  nonce: string;
  status: string;
  expiresAt: string;
  decidedAt?: string;
  createdAt: string;
  project: {
    id: string;
    name: string;
    description: string;
    agentName: string;
    workspaceDir: string;
    executionMode: string;
    status: string;
    currentTask?: string;
  };
  device: {
    id: string;
    name: string;
    hostname?: string;
    osInfo?: string;
    status: string;
    cpuPercent?: number;
    memoryPercent?: number;
  };
  decision?: {
    decision: string;
    approvedScope?: string;
    customInstruction?: string;
    signatureHash: string;
    createdAt: string;
  } | null;
}

export default function ApprovalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { socket, refreshCounts } = useCloudPilot();
  const [approval, setApproval] = useState<ApprovalDetail | null>(null);
  const [scopeInput, setScopeInput] = useState('');
  const [showScopeEditor, setShowScopeEditor] = useState(false);
  const [customInstruction, setCustomInstruction] = useState('');
  const [showCustomBox, setShowCustomBox] = useState(false);
  const [expandedPanel, setExpandedPanel] = useState<
    'command' | 'request' | 'device' | 'project' | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ approval: ApprovalDetail }>(`/api/approvals/${id}`);
      setApproval(res.approval);
      setScopeInput((prev) => prev || res.approval.requestedScope);
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to load permission request');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Multi-device real-time synchronization
  useEffect(() => {
    if (!socket) return;
    const onSync = (updated: { id?: string }) => {
      if (!updated?.id || updated.id === id) {
        void load();
        void refreshCounts();
      }
    };
    socket.on(REALTIME_EVENTS.PERMISSION_APPROVED, onSync);
    socket.on(REALTIME_EVENTS.PERMISSION_REJECTED, onSync);
    socket.on(REALTIME_EVENTS.PERMISSION_EXPIRED, onSync);
    socket.on(REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED, onSync);
    return () => {
      socket.off(REALTIME_EVENTS.PERMISSION_APPROVED, onSync);
      socket.off(REALTIME_EVENTS.PERMISSION_REJECTED, onSync);
      socket.off(REALTIME_EVENTS.PERMISSION_EXPIRED, onSync);
      socket.off(REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED, onSync);
    };
  }, [socket, id, load, refreshCounts]);

  const submitDecision = async (
    decision: 'APPROVE_ONCE' | 'APPROVE_WITH_SCOPE' | 'REJECT' | 'CUSTOM_INSTRUCTION',
  ) => {
    if (!approval) return;
    setError('');
    setSubmitting(true);
    try {
      await apiFetch(`/api/approvals/${approval.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          commandHash: approval.commandHash,
          ...(decision === 'APPROVE_WITH_SCOPE' ? { approvedScope: scopeInput } : {}),
          ...(decision === 'CUSTOM_INSTRUCTION' ? { customInstruction } : {}),
          mobileDeviceId: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'mobile-pwa',
        }),
      });
      await load();
      await refreshCounts();
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to submit decision');
    } finally {
      setSubmitting(false);
    }
  };

  if (!approval) {
    return (
      <AppShell title="Permission Required">
        {error ? (
          <Card className="p-5 text-xs text-rose-300">{error}</Card>
        ) : (
          <div className="text-xs text-slate-400">Loading permission request…</div>
        )}
      </AppShell>
    );
  }

  const secondsLeft = Math.max(
    0,
    Math.floor((new Date(approval.expiresAt).getTime() - nowMs) / 1000),
  );
  const isPending = approval.status === 'PENDING' && secondsLeft > 0;

  return (
    <AppShell
      title="CLOUDPILOT AI"
      subtitle="Permission Required — Mobile Authorization"
      actions={<StatusBadge status={approval.status} />}
    >
      <div className="mx-auto max-w-xl space-y-4">
        <Card className="border-blue-500/30 p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-widest text-blue-400">
              Permission Required
            </span>
            <RiskBadge risk={approval.riskLevel} />
          </div>

          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Project:</span>
              <span className="font-semibold text-white">{approval.project.name}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Agent:</span>
              <span className="font-semibold text-violet-300">{approval.project.agentName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Workstation:</span>
              <span className="font-medium text-slate-200">{approval.device.name}</span>
            </div>
          </div>

          <div className="mt-5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Requested Action ({approval.actionType})
            </div>
            <pre className="mono mt-1.5 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-sm text-blue-300">
              {approval.requestedCommand}
            </pre>
          </div>

          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Reason
            </div>
            <p className="mt-1 text-sm text-slate-200">{approval.reason}</p>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5 text-slate-300">
              <Clock className="h-4 w-4 text-amber-400" />
              {isPending ? `Expires in ${secondsLeft}s` : `Status: ${approval.status}`}
            </span>
            <span className="text-slate-400">Scope: {approval.requestedScope}</span>
          </div>

          {error && (
            <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Decision Outcome or 4 Primary Decision Options */}
          {!isPending ? (
            <div className="mt-5 rounded-xl border border-slate-700 bg-slate-900/90 p-4">
              <div className="text-xs font-semibold uppercase text-slate-400">
                Recorded Decision
              </div>
              <div className="mt-1 text-base font-bold text-white">
                {approval.decision?.decision?.replace(/_/g, ' ') || approval.status}
              </div>
              {approval.decision?.approvedScope && (
                <p className="mt-1 text-xs text-emerald-300">
                  Approved Scope: {approval.decision.approvedScope}
                </p>
              )}
              {approval.decision?.customInstruction && (
                <p className="mt-1 text-xs text-blue-300">
                  Custom Instruction: {approval.decision.customInstruction}
                </p>
              )}
            </div>
          ) : (
            <div className="mt-6 space-y-3">
              {/* 1. APPROVE ONCE */}
              <Button
                variant="success"
                size="lg"
                className="w-full justify-between"
                disabled={submitting}
                onClick={() => submitDecision('APPROVE_ONCE')}
              >
                <span className="flex items-center gap-2">
                  <Check className="h-5 w-5" />
                  1. APPROVE ONCE
                </span>
                <span className="text-[11px] font-normal opacity-85">This operation only</span>
              </Button>

              {/* 2. APPROVE WITH SCOPE */}
              <div className="space-y-2">
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full justify-between"
                  disabled={submitting}
                  onClick={() => {
                    if (!showScopeEditor) {
                      setShowScopeEditor(true);
                    } else {
                      void submitDecision('APPROVE_WITH_SCOPE');
                    }
                  }}
                >
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5" />
                    2. APPROVE WITH SCOPE
                  </span>
                  <span className="text-[11px] font-normal opacity-85">
                    {showScopeEditor ? 'Tap again to confirm' : 'Limited session scope'}
                  </span>
                </Button>
                {showScopeEditor && (
                  <div className="rounded-xl border border-blue-500/30 bg-slate-950/90 p-3 space-y-2">
                    <label className="block text-[11px] font-medium text-slate-300">
                      Limited Scope for Current Project/Session
                    </label>
                    <Input
                      value={scopeInput}
                      onChange={(e) => setScopeInput(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      className="w-full"
                      disabled={submitting}
                      onClick={() => submitDecision('APPROVE_WITH_SCOPE')}
                    >
                      Confirm Scoped Approval
                    </Button>
                  </div>
                )}
              </div>

              {/* 3. REJECT */}
              <Button
                variant="danger"
                size="lg"
                className="w-full justify-between"
                disabled={submitting}
                onClick={() => submitDecision('REJECT')}
              >
                <span className="flex items-center gap-2">
                  <X className="h-5 w-5" />
                  3. REJECT
                </span>
                <span className="text-[11px] font-normal opacity-85">Block &amp; notify agent</span>
              </Button>

              {/* 4. CUSTOM INSTRUCTION */}
              <div className="space-y-2">
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full justify-between"
                  disabled={submitting}
                  onClick={() => setShowCustomBox((v) => !v)}
                >
                  <span className="flex items-center gap-2">
                    <MessageSquare className="h-5 w-5" />
                    4. CUSTOM INSTRUCTION
                  </span>
                  <span className="text-[11px] font-normal opacity-85">Tell agent what to do</span>
                </Button>
                {showCustomBox && (
                  <div className="rounded-xl border border-violet-500/30 bg-slate-950/90 p-3 space-y-2">
                    <Textarea
                      rows={3}
                      placeholder="e.g., Skip installing that package and use Node's built-in fetch instead."
                      value={customInstruction}
                      onChange={(e) => setCustomInstruction(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      className="w-full"
                      disabled={submitting || !customInstruction.trim()}
                      onClick={() => submitDecision('CUSTOM_INSTRUCTION')}
                    >
                      Send Custom Instruction to {approval.project.agentName}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>

        {/* Additional Inspection Panels */}
        <Card className="divide-y divide-slate-800/80 overflow-hidden">
          {[
            {
              key: 'command' as const,
              label: 'View Full Command',
              icon: Terminal,
              content: (
                <pre className="mono overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-blue-300">
                  {approval.requestedCommand}
                </pre>
              ),
            },
            {
              key: 'request' as const,
              label: 'View Request Details & Cryptographic Integrity',
              icon: ShieldCheck,
              content: (
                <div className="mono space-y-1 text-[11px] text-slate-300 break-all">
                  <div>Request ID: {approval.id}</div>
                  <div>Nonce: {approval.nonce}</div>
                  <div>Command Hash: {approval.commandHash}</div>
                  <div>Expires At: {new Date(approval.expiresAt).toISOString()}</div>
                  {approval.supportingInfo && (
                    <pre className="mt-2 rounded bg-slate-950 p-2 text-[11px]">
                      {JSON.stringify(approval.supportingInfo, null, 2)}
                    </pre>
                  )}
                </div>
              ),
            },
            {
              key: 'device' as const,
              label: 'View Device Information',
              icon: Laptop,
              content: (
                <div className="space-y-1 text-xs text-slate-300">
                  <div>Device Name: {approval.device.name}</div>
                  <div>Hostname: {approval.device.hostname || '—'}</div>
                  <div>OS: {approval.device.osInfo || '—'}</div>
                  <div>Status: {approval.device.status}</div>
                </div>
              ),
            },
            {
              key: 'project' as const,
              label: 'View Project Context',
              icon: MessageSquare,
              content: (
                <div className="space-y-1 text-xs text-slate-300">
                  <div>Workspace: {approval.project.workspaceDir}</div>
                  <div>Execution Mode: {approval.project.executionMode}</div>
                  <div>Current Task: {approval.project.currentTask || 'Active'}</div>
                  <div>Description: {approval.project.description || '—'}</div>
                </div>
              ),
            },
          ].map((panel) => {
            const Icon = panel.icon;
            const open = expandedPanel === panel.key;
            return (
              <div key={panel.key}>
                <button
                  type="button"
                  onClick={() => setExpandedPanel(open ? null : panel.key)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-300 hover:bg-slate-800/40 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-slate-400" />
                    {panel.label}
                  </span>
                  {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                {open && <div className="bg-slate-950/50 px-4 pb-4 pt-1">{panel.content}</div>}
              </div>
            );
          })}
        </Card>
      </div>
    </AppShell>
  );
}
