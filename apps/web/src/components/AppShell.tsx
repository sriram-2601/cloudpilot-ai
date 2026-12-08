'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bell,
  Cpu,
  FolderKanban,
  Laptop,
  LayoutDashboard,
  LogOut,
  Monitor,
  Settings,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { useCloudPilot } from './CloudPilotProvider';
import { cn } from './ui';

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { user, loading, wsConnected, pendingApprovalCount, unreadNotificationCount, logout } =
    useCloudPilot();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070b14]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <p className="text-xs text-slate-400">Connecting to CloudPilot AI…</p>
        </div>
      </div>
    );
  }

  const navItems = [
    { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
    { href: '/projects', label: 'Projects', icon: FolderKanban },
    { href: '/approvals', label: 'Approvals', icon: ShieldAlert, badge: pendingApprovalCount },
    { href: '/terminal', label: 'Logs', icon: Terminal },
    { href: '/devices', label: 'Devices', icon: Laptop },
    { href: '/remote-desktop', label: 'Desktop', icon: Monitor },
    { href: '/notifications', label: 'Alerts', icon: Bell, badge: unreadNotificationCount },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  const mobileTabs = navItems.slice(0, 5);

  return (
    <div className="flex min-h-screen bg-[#070b14] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#090e1a] md:flex">
        <div className="flex items-center gap-3 border-b border-slate-800/80 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 shadow-lg shadow-blue-950/60">
            <Cpu className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">CLOUDPILOT AI</div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  wsConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse',
                )}
              />
              {wsConnected ? 'Realtime Connected' : 'Reconnecting…'}
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100',
                )}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge ? (
                  <span className="rounded-full bg-rose-500/90 px-2 py-0.5 text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/80 p-4">
          <div className="mb-3 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-blue-300">
              {user.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-white">{user.name}</div>
              <div className="truncate text-[11px] text-slate-400">{user.email}</div>
            </div>
          </div>
          <button
            onClick={logout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-6">
        <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/85 px-4 py-3.5 backdrop-blur-xl md:px-8">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 md:hidden">
                  <Activity className="h-3.5 w-3.5 text-white" />
                </span>
                <h1 className="truncate text-lg font-bold tracking-tight text-white md:text-xl">
                  {title}
                </h1>
              </div>
              {subtitle && <p className="truncate text-xs text-slate-400">{subtitle}</p>}
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/remote-desktop"
                className="rounded-xl border border-slate-800 bg-slate-900/90 p-2 text-slate-300 hover:text-white md:hidden"
                aria-label="Remote Desktop"
              >
                <Monitor className="h-4 w-4" />
              </Link>
              <Link
                href="/notifications"
                className="relative rounded-xl border border-slate-800 bg-slate-900/90 p-2 text-slate-300 hover:text-white md:hidden"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold text-white">
                    {unreadNotificationCount}
                  </span>
                )}
              </Link>
              <Link
                href="/settings"
                className="rounded-xl border border-slate-800 bg-slate-900/90 p-2 text-slate-300 hover:text-white md:hidden"
                aria-label="Settings"
              >
                <Settings className="h-4 w-4" />
              </Link>
              {actions}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:px-8 md:py-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-slate-800/90 bg-[#090e1a]/95 px-2 py-2 backdrop-blur-xl md:hidden">
        {mobileTabs.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'relative flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[10px] font-medium',
                active ? 'text-blue-400' : 'text-slate-400',
              )}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
              {item.badge ? (
                <span className="absolute right-1.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                  {item.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
