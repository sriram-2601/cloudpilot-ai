import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-slate-800/80 bg-[#0d1322]/90 shadow-lg shadow-black/25',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  const variants = {
    primary: 'bg-blue-600 hover:bg-blue-500 text-white border border-blue-500/40 shadow-sm shadow-blue-900/40',
    secondary: 'bg-slate-800/90 hover:bg-slate-700/90 text-slate-100 border border-slate-700',
    danger: 'bg-rose-600/90 hover:bg-rose-500 text-white border border-rose-500/40',
    success: 'bg-emerald-600/90 hover:bg-emerald-500 text-white border border-emerald-500/40',
    warning: 'bg-amber-600/90 hover:bg-amber-500 text-white border border-amber-500/40',
    ghost: 'bg-transparent hover:bg-slate-800/60 text-slate-300 border border-transparent',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-lg',
    md: 'px-4 py-2 text-sm rounded-xl',
    lg: 'px-5 py-3 text-base rounded-xl',
  };

  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50',
        props.className,
      )}
    />
  );
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        'w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50',
        props.className,
      )}
    />
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50',
        props.className,
      )}
    />
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  const style =
    s === 'RUNNING' || s === 'ONLINE' || s === 'CONNECTED' || s === 'COMPLETED' || s === 'APPROVED_ONCE' || s === 'APPROVED_WITH_SCOPE' || s === 'ACTIVE'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : s === 'PENDING' || s === 'PAUSED' || s === 'SCHEDULED' || s === 'PENDING_PAIRING' || s === 'CUSTOM_INSTRUCTION'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : s === 'FAILED' || s === 'REJECTED' || s === 'REVOKED' || s === 'DEADLINE_EXPIRED' || s === 'EXPIRED'
          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
          : 'bg-slate-700/30 text-slate-300 border-slate-600/40';

  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide', style)}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {s.replace(/_/g, ' ')}
    </span>
  );
}

export function RiskBadge({ risk }: { risk: string }) {
  const r = risk.toUpperCase();
  const style =
    r === 'CRITICAL'
      ? 'bg-rose-500/20 text-rose-300 border-rose-500/50'
      : r === 'HIGH'
        ? 'bg-orange-500/20 text-orange-300 border-orange-500/40'
        : r === 'MEDIUM'
          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
          : 'bg-blue-500/20 text-blue-300 border-blue-500/40';

  return (
    <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wider', style)}>
      {r} RISK
    </span>
  );
}
