'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { Button, Card, Input } from '@/components/ui';

function ResetPasswordForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [token, setToken] = useState(params.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ token, newPassword }),
      });
      setDone(true);
      setTimeout(() => router.push('/login'), 1500);
    } catch (err: unknown) {
      setError((err as Error).message || 'Reset failed');
    }
  };

  return (
    <Card className="w-full max-w-md p-6">
      <h1 className="text-lg font-bold text-white">Choose a New Password</h1>
      {error && (
        <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}
      {done ? (
        <div className="mt-4 text-xs text-emerald-300">Password updated! Redirecting to login…</div>
      ) : (
        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <Input
            required
            placeholder="Reset token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <Input
            type="password"
            required
            placeholder="New strong password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <Button type="submit" className="w-full">
            Update Password
          </Button>
        </form>
      )}
      <p className="mt-4 text-center text-xs text-slate-400">
        <Link href="/login" className="text-blue-400">
          Back to Sign In
        </Link>
      </p>
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070b14] px-4">
      <Suspense fallback={<div className="text-xs text-slate-400">Loading…</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
