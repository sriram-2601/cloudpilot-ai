'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Button, Card, Input } from '@/components/ui';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [devToken, setDevToken] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ sent: boolean; devResetToken?: string }>(
        '/api/auth/forgot-password',
        { method: 'POST', skipAuth: true, body: JSON.stringify({ email }) },
      );
      setMessage('If an account matches that email, a password reset link has been issued.');
      if (res.devResetToken) setDevToken(res.devResetToken);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070b14] px-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-lg font-bold text-white">Reset Password</h1>
        <p className="mt-1 text-xs text-slate-400">Enter your email to receive a reset token.</p>
        {message && (
          <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            {message}
            {devToken && (
              <div className="mt-2">
                Dev reset link:{' '}
                <Link href={`/reset-password?token=${devToken}`} className="underline">
                  Reset Now
                </Link>
              </div>
            )}
          </div>
        )}
        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <Input
            type="email"
            required
            placeholder="you@domain.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Sending…' : 'Send Reset Link'}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-slate-400">
          <Link href="/login" className="text-blue-400">
            Back to Sign In
          </Link>
        </p>
      </Card>
    </div>
  );
}
