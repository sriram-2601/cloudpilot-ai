'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Cpu, Lock } from 'lucide-react';
import { apiFetch, setStoredTokens } from '@/lib/api';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card, Input } from '@/components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2FA, setRequires2FA] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { refreshUser } = useCloudPilot();
  const router = useRouter();

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ accessToken: string; refreshToken: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({
            email,
            password,
            ...(requires2FA && totpCode ? { totpCode } : {}),
          }),
        },
      );
      setStoredTokens(res.accessToken, res.refreshToken);
      await refreshUser();
      router.replace('/dashboard');
    } catch (err: unknown) {
      const e2 = err as Error & { code?: string };
      if (e2.code === 'TOTP_REQUIRED') {
        setRequires2FA(true);
        setError('Enter the 6-digit 2FA code from your authenticator app.');
      } else {
        setError(e2.message || 'Login failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070b14] px-4 py-12">
      <Card className="w-full max-w-md p-6 md:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-violet-600 shadow-lg shadow-blue-950/60">
            <Cpu className="h-6 w-6 text-white" />
          </div>
          <h1 className="text-xl font-bold text-white">Sign in to CloudPilot AI</h1>
          <p className="mt-1 text-xs text-slate-400">
            Remote AI agent control &amp; mobile permission approvals
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Email</label>
            <Input
              type="email"
              required
              placeholder="you@domain.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">Password</label>
              <Link href="/forgot-password" className="text-xs text-blue-400 hover:text-blue-300">
                Forgot password?
              </Link>
            </div>
            <Input
              type="password"
              required
              placeholder="••••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {requires2FA && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                2FA Authenticator Code
              </label>
              <Input
                type="text"
                maxLength={6}
                placeholder="123456"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
              />
            </div>
          )}

          <Button type="submit" className="w-full" disabled={submitting}>
            <Lock className="h-4 w-4" />
            {submitting ? 'Signing in…' : 'Sign In'}
          </Button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-400">
          Don&apos;t have an account?{' '}
          <Link href="/register" className="font-semibold text-blue-400 hover:text-blue-300">
            Create account
          </Link>
        </p>
      </Card>
    </div>
  );
}
