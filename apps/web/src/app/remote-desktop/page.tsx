'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Monitor, ShieldAlert, Square } from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, Select, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DeviceItem {
  id: string;
  name: string;
  status: string;
}

interface RemoteSession {
  id: string;
  deviceId: string;
  provider: string;
  status: string;
  expiresAt: string;
}

export default function RemoteDesktopPage() {
  const { socket } = useCloudPilot();
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [activeSession, setActiveSession] = useState<RemoteSession | null>(null);
  const [connectionInfo, setConnectionInfo] = useState<Record<string, unknown> | null>(null);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  const viewerRef = useRef<HTMLDivElement | null>(null);

  const loadDevices = useCallback(async () => {
    const [dRes, sRes] = await Promise.all([
      apiFetch<{ devices: DeviceItem[] }>('/api/devices'),
      apiFetch<{ sessions: RemoteSession[] }>('/api/remote-desktop/sessions'),
    ]);
    const valid = dRes.devices.filter((d) => d.status !== 'REVOKED');
    setDevices(valid);
    if (valid.length > 0 && !selectedDeviceId) {
      const online = valid.find((d) => d.status === 'ONLINE') || valid[0];
      setSelectedDeviceId(online.id);
    }
    const openSession = sRes.sessions.find((s) => s.status === 'ACTIVE');
    if (openSession) setActiveSession(openSession);
  }, [selectedDeviceId]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (!socket) return;
    const onFrame = (payload: { sessionId: string; imageBase64: string }) => {
      if (activeSession && payload.sessionId === activeSession.id) {
        setFrameSrc(payload.imageBase64);
      }
    };
    const onEnded = (payload: { sessionId: string }) => {
      if (activeSession && payload.sessionId === activeSession.id) {
        setActiveSession(null);
        setFrameSrc(null);
      }
    };
    socket.on(REALTIME_EVENTS.REMOTE_DESKTOP_FRAME, onFrame);
    socket.on(REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, onEnded);
    return () => {
      socket.off(REALTIME_EVENTS.REMOTE_DESKTOP_FRAME, onFrame);
      socket.off(REALTIME_EVENTS.REMOTE_DESKTOP_SESSION_ENDED, onEnded);
    };
  }, [socket, activeSession]);

  const startSession = async () => {
    setError('');
    try {
      const res = await apiFetch<{
        session: RemoteSession;
        connectionInfo: Record<string, unknown>;
      }>('/api/remote-desktop/sessions', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: selectedDeviceId,
          explicitConsent: consentChecked,
        }),
      });
      setActiveSession(res.session);
      setConnectionInfo(res.connectionInfo);
    } catch (err: unknown) {
      setError((err as Error).message || 'Could not start remote desktop session');
    }
  };

  const stopSession = async () => {
    if (!activeSession) return;
    await apiFetch(`/api/remote-desktop/sessions/${activeSession.id}/stop`, { method: 'POST' });
    setActiveSession(null);
    setFrameSrc(null);
    setConnectionInfo(null);
  };

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!socket || !activeSession) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = (e.clientX - rect.left) / rect.width;
    const yRatio = (e.clientY - rect.top) / rect.height;
    socket.emit(REALTIME_EVENTS.REMOTE_DESKTOP_INPUT, {
      sessionId: activeSession.id,
      deviceId: activeSession.deviceId,
      event: { type: 'mouse_click', xRatio, yRatio },
    });
  };

  return (
    <AppShell
      title="Remote Desktop Access"
      subtitle="Authenticated outbound desktop viewer (never exposes RDP/VNC directly to the internet)"
    >
      <div className="space-y-5">
        <Card className="p-5">
          {!activeSession ? (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Select Paired Workstation
                  </label>
                  <Select
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                  >
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.status})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-end">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                      className="mt-0.5 accent-blue-500"
                    />
                    <span>
                      I explicitly authorize live screen streaming and session access for this computer (auto-expires in 15m).
                    </span>
                  </label>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <Button
                onClick={startSession}
                disabled={!selectedDeviceId || !consentChecked}
              >
                <Monitor className="h-4 w-4" />
                Start Authenticated Remote Session
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <StatusBadge status={activeSession.status} />
                  <span className="text-xs text-slate-400">
                    Provider: {activeSession.provider} • Expires:{' '}
                    {new Date(activeSession.expiresAt).toLocaleTimeString()}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => viewerRef.current?.requestFullscreen?.()}
                  >
                    <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
                  </Button>
                  <Button size="sm" variant="danger" onClick={stopSession}>
                    <Square className="h-3.5 w-3.5" /> Stop Session
                  </Button>
                </div>
              </div>

              {connectionInfo?.guacamoleUrl ? (
                <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 text-xs text-blue-200">
                  Apache Guacamole session provisioned at{' '}
                  <a
                    href={String(connectionInfo.guacamoleUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-semibold"
                  >
                    Open Guacamole Tunnel
                  </a>
                </div>
              ) : null}

              <div
                ref={viewerRef}
                className="relative flex min-h-[320px] items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black"
              >
                {frameSrc ? (
                  <img
                    src={frameSrc}
                    alt="Live Remote Desktop"
                    onClick={handleImageClick}
                    className="max-h-[75vh] w-full cursor-crosshair object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 p-8 text-center text-xs text-slate-400">
                    <ShieldAlert className="h-8 w-8 text-blue-400 animate-pulse" />
                    <p>Waiting for outbound framebuffer frames from Desktop Companion…</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
