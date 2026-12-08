'use client';

import React, { useState } from 'react';
import { BellRing, Download, LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, Input } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export default function SettingsPage() {
  const {
    user,
    refreshUser,
    logout,
    canInstallApp,
    isStandalone,
    pushPermission,
    isSecureContextOk,
    promptInstallApp,
    enableAppPush,
  } = useCloudPilot();
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [pushStatus, setPushStatus] = useState('');

  const start2FA = async () => {
    setStatusMsg('');
    const res = await apiFetch<{ secret: string; qrCodeDataUrl: string }>('/api/auth/2fa/setup', {
      method: 'POST',
    });
    setQrDataUrl(res.qrCodeDataUrl);
    setSecret(res.secret);
  };

  const confirm2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ totpCode }),
      });
      setStatusMsg('Two-factor authentication enabled!');
      setQrDataUrl('');
      await refreshUser();
    } catch (err: unknown) {
      setStatusMsg((err as Error).message || 'Verification failed');
    }
  };

  const enablePush = async () => {
    const res = await enableAppPush();
    setPushStatus(res.subscribed ? 'App Push Notifications enabled on this phone!' : res.reason || 'Failed');
  };

  return (
    <AppShell title="Settings" subtitle="Account security, two-factor authentication, and mobile push">
      <div className="mx-auto max-w-2xl space-y-5">
        <Card className="p-5">
          <h2 className="text-sm font-bold text-white">Account Profile</h2>
          <div className="mt-3 space-y-1 text-xs text-slate-300">
            <div>Name: {user?.name}</div>
            <div>Email: {user?.email}</div>
            <div>Role: {user?.role}</div>
          </div>
          <Button variant="secondary" size="sm" className="mt-4" onClick={logout}>
            <LogOut className="h-3.5 w-3.5" />
            Sign Out of Session
          </Button>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Two-Factor Authentication (TOTP)
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Status: {user?.twoFactorEnabled ? 'Enabled' : 'Not enabled'}
              </p>
            </div>
            {!user?.twoFactorEnabled && !qrDataUrl && (
              <Button size="sm" onClick={start2FA}>
                Configure 2FA
              </Button>
            )}
          </div>

          {qrDataUrl && (
            <form onSubmit={confirm2FA} className="mt-4 space-y-3 border-t border-slate-800 pt-4">
              <img src={qrDataUrl} alt="2FA QR Code" className="h-44 w-44 rounded-xl bg-white p-2" />
              <p className="mono text-xs text-slate-400">Manual Secret: {secret}</p>
              <div className="flex gap-2">
                <Input
                  maxLength={6}
                  required
                  placeholder="Enter 6-digit code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                />
                <Button type="submit">Enable</Button>
              </div>
            </form>
          )}
          {statusMsg && <p className="mt-3 text-xs text-blue-300">{statusMsg}</p>}
        </Card>

        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <Smartphone className="h-4 w-4 text-violet-400" />
                Install Mobile App (PWA)
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Status: {isStandalone ? 'Installed as standalone app' : 'Running in browser tab'}
              </p>
            </div>
            {canInstallApp && !isStandalone && (
              <Button size="sm" onClick={() => void promptInstallApp()}>
                <Download className="h-3.5 w-3.5" />
                Install App
              </Button>
            )}
          </div>
          {!isSecureContextOk && (
            <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              You are currently viewing CloudPilot over plain <code className="mono">http://</code>.
              Mobile browsers require an <code className="mono">https://</code> URL to install the
              full PWA app and deliver background Web Push alerts when the app is closed.
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <BellRing className="h-4 w-4 text-blue-400" />
                Background Mobile Push Notifications
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Permission: <span className="font-semibold text-slate-200">{pushPermission}</span> — Receive instant approval alerts from the app.
              </p>
            </div>
            <Button size="sm" onClick={enablePush} disabled={!isSecureContextOk}>
              Subscribe Device
            </Button>
          </div>
          {pushStatus && <p className="mt-3 text-xs text-blue-300">{pushStatus}</p>}
        </Card>
      </div>
    </AppShell>
  );
}
