'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Laptop, QrCode, ShieldOff } from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DeviceRecord {
  id: string;
  name: string;
  deviceType: string;
  osInfo?: string;
  hostname?: string;
  workspaceRoot?: string;
  status: string;
  cpuPercent?: number;
  memoryPercent?: number;
  memoryUsedMb?: number;
  memoryTotalMb?: number;
  lastHeartbeatAt?: string;
}

export default function DevicesPage() {
  const { socket } = useCloudPilot();
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ devices: DeviceRecord[] }>('/api/devices');
    setDevices(res.devices);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onUpdate = () => void load();
    socket.on(REALTIME_EVENTS.DEVICE_STATUS, onUpdate);
    socket.on(REALTIME_EVENTS.DEVICE_HEARTBEAT, onUpdate);
    return () => {
      socket.off(REALTIME_EVENTS.DEVICE_STATUS, onUpdate);
      socket.off(REALTIME_EVENTS.DEVICE_HEARTBEAT, onUpdate);
    };
  }, [socket, load]);

  const revoke = async (id: string) => {
    setBusyId(id);
    try {
      await apiFetch(`/api/devices/${id}/revoke`, { method: 'POST' });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell
      title="Connected Devices"
      subtitle="Manage paired Windows workstations and outbound companion tunnels"
      actions={
        <Link href="/devices/pair">
          <Button size="sm">
            <QrCode className="h-3.5 w-3.5" />
            Pair Device
          </Button>
        </Link>
      }
    >
      {devices.length === 0 ? (
        <Card className="p-8 text-center">
          <Laptop className="mx-auto h-10 w-10 text-slate-500" />
          <h2 className="mt-3 text-base font-semibold text-white">No paired workstations yet</h2>
          <p className="mt-1 text-xs text-slate-400">
            Run <code className="mono text-blue-300">cloudpilot-companion pair</code> on your Windows laptop and scan the QR code.
          </p>
          <Link href="/devices/pair" className="mt-4 inline-block">
            <Button>Pair Your First Desktop</Button>
          </Link>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {devices.map((d) => (
            <Card key={d.id} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">{d.name}</h3>
                  <p className="text-xs text-slate-400">
                    {d.hostname || 'Unknown host'} • {d.osInfo || d.deviceType}
                  </p>
                </div>
                <StatusBadge status={d.status} />
              </div>

              <div className="mt-4 space-y-1.5 rounded-xl bg-slate-950/70 p-3 text-xs text-slate-300">
                <div>
                  <span className="text-slate-500">Workspace:</span>{' '}
                  <span className="mono">{d.workspaceRoot || 'Default'}</span>
                </div>
                <div className="flex flex-wrap gap-4">
                  <span>CPU: {d.cpuPercent != null ? `${d.cpuPercent.toFixed(1)}%` : '—'}</span>
                  <span>RAM: {d.memoryPercent != null ? `${d.memoryPercent.toFixed(1)}%` : '—'}</span>
                  <span>
                    Last Heartbeat:{' '}
                    {d.lastHeartbeatAt ? new Date(d.lastHeartbeatAt).toLocaleTimeString() : 'Never'}
                  </span>
                </div>
              </div>

              {d.status !== 'REVOKED' && (
                <div className="mt-4 flex justify-end gap-2">
                  <Link href={`/remote-desktop?deviceId=${d.id}`}>
                    <Button variant="secondary" size="sm" disabled={d.status !== 'ONLINE'}>
                      Remote Desktop
                    </Button>
                  </Link>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busyId === d.id}
                    onClick={() => revoke(d.id)}
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Revoke
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </AppShell>
  );
}
