'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { apiFetch, clearStoredTokens, getApiUrl, getStoredTokens } from '@/lib/api';
import { registerServiceWorker, subscribeToWebPush } from '@/lib/push';
import Link from 'next/link';
import { BellRing, Download, X } from 'lucide-react';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  twoFactorEnabled: boolean;
}

interface RealtimeBanner {
  id: string;
  title: string;
  body: string;
  linkUrl: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface CloudPilotContextValue {
  user: UserProfile | null;
  loading: boolean;
  wsConnected: boolean;
  pendingApprovalCount: number;
  unreadNotificationCount: number;
  socket: Socket | null;
  canInstallApp: boolean;
  isStandalone: boolean;
  pushPermission: string;
  isSecureContextOk: boolean;
  promptInstallApp: () => Promise<void>;
  enableAppPush: () => Promise<{ subscribed: boolean; reason?: string }>;
  refreshUser: () => Promise<void>;
  refreshCounts: () => Promise<void>;
  logout: () => Promise<void>;
}

const CloudPilotContext = createContext<CloudPilotContextValue>({
  user: null,
  loading: true,
  wsConnected: false,
  pendingApprovalCount: 0,
  unreadNotificationCount: 0,
  socket: null,
  canInstallApp: false,
  isStandalone: false,
  pushPermission: 'default',
  isSecureContextOk: true,
  promptInstallApp: async () => {},
  enableAppPush: async () => ({ subscribed: false }),
  refreshUser: async () => {},
  refreshCounts: async () => {},
  logout: async () => {},
});

export function useCloudPilot() {
  return useContext(CloudPilotContext);
}

async function showOsNotification(title: string, body: string, linkUrl: string, tag: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag,
        requireInteraction: true,
        data: { linkUrl },
      });
      return;
    }
    new Notification(title, { body, icon: '/icon-192.png', tag });
  } catch {
    // Ignore if blocked
  }
}

export function CloudPilotProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [banner, setBanner] = useState<RealtimeBanner | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [pushPermission, setPushPermission] = useState('default');
  const [isSecureContextOk, setIsSecureContextOk] = useState(true);
  const [dismissedInstallBar, setDismissedInstallBar] = useState(false);
  const socketRef = useRef<Socket | null>(null);

  const refreshCounts = useCallback(async () => {
    try {
      const [approvalsRes, notifRes] = await Promise.all([
        apiFetch<{ approvals: Array<{ id: string }> }>('/api/approvals?status=PENDING'),
        apiFetch<{ notifications: Array<{ id: string; readAt: string | null }> }>('/api/notifications'),
      ]);
      setPendingApprovalCount(approvalsRes.approvals.length);
      setUnreadNotificationCount(notifRes.notifications.filter((n) => !n.readAt).length);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      setUser(res.user);
      await refreshCounts();
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [refreshCounts]);

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // ignore
    }
    clearStoredTokens();
    socketRef.current?.disconnect();
    socketRef.current = null;
    setUser(null);
    setWsConnected(false);
  }, []);

  const promptInstallApp = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
      setIsStandalone(true);
    }
  }, [installPrompt]);

  const enableAppPush = useCallback(async () => {
    const res = await subscribeToWebPush();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushPermission(Notification.permission);
    }
    return res;
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsSecureContextOk(window.isSecureContext);
      setIsStandalone(
        window.matchMedia('(display-mode: standalone)').matches ||
          Boolean((window.navigator as { standalone?: boolean }).standalone),
      );
      if ('Notification' in window) {
        setPushPermission(Notification.permission);
      }

      const onBeforeInstall = (e: Event) => {
        e.preventDefault();
        setInstallPrompt(e as BeforeInstallPromptEvent);
      };
      window.addEventListener('beforeinstallprompt', onBeforeInstall);
      void registerServiceWorker();
      void refreshUser();

      return () => {
        window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      };
    }
    void refreshUser();
  }, [refreshUser]);

  // Automatically renew push subscription when user is logged in and permission is granted
  useEffect(() => {
    if (user && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      void subscribeToWebPush().catch(() => {});
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const { accessToken } = getStoredTokens();
    if (!accessToken) return;

    const configuredWs = process.env.NEXT_PUBLIC_WS_URL;
    let wsUrl = getApiUrl();
    if (configuredWs && configuredWs !== 'auto') {
      try {
        const parsed = new URL(configuredWs);
        if (
          typeof window !== 'undefined' &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1'
        ) {
          wsUrl = getApiUrl();
        } else {
          wsUrl = configuredWs;
        }
      } catch {
        wsUrl = getApiUrl();
      }
    }
    const socket = io(wsUrl, {
      auth: { token: accessToken },
      reconnection: true,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 15000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setWsConnected(true);
    });

    socket.on('disconnect', () => {
      setWsConnected(false);
    });

    socket.on(
      REALTIME_EVENTS.SYNC_STATE,
      (snapshot: { pendingApprovals?: Array<unknown>; unreadNotifications?: number }) => {
        if (Array.isArray(snapshot.pendingApprovals)) {
          setPendingApprovalCount(snapshot.pendingApprovals.length);
        }
        if (typeof snapshot.unreadNotifications === 'number') {
          setUnreadNotificationCount(snapshot.unreadNotifications);
        }
      },
    );

    socket.on(
      REALTIME_EVENTS.PERMISSION_REQUESTED,
      (req: {
        id: string;
        actionType: string;
        requestedCommand?: string;
        riskLevel: string;
        project?: { name: string };
      }) => {
        setPendingApprovalCount((c) => c + 1);
        const title = `Approval Required (${req.riskLevel})`;
        const body = `${req.project?.name ?? 'Project'}: ${req.actionType}${
          req.requestedCommand ? ` — ${req.requestedCommand.slice(0, 60)}` : ''
        }`;
        const linkUrl = `/approvals/${req.id}`;
        setBanner({ id: req.id, title, body, linkUrl });
        void showOsNotification(title, body, linkUrl, `approval-${req.id}`);
      },
    );

    const onApprovalResolved = () => {
      void refreshCounts();
    };
    socket.on(REALTIME_EVENTS.PERMISSION_APPROVED, onApprovalResolved);
    socket.on(REALTIME_EVENTS.PERMISSION_REJECTED, onApprovalResolved);
    socket.on(REALTIME_EVENTS.PERMISSION_EXPIRED, onApprovalResolved);
    socket.on(REALTIME_EVENTS.CUSTOM_INSTRUCTION_RECEIVED, onApprovalResolved);

    socket.on(
      REALTIME_EVENTS.NOTIFICATION_NEW,
      (n: { id: string; title: string; body: string; linkUrl?: string }) => {
        setUnreadNotificationCount((c) => c + 1);
        setBanner({
          id: n.id,
          title: n.title,
          body: n.body,
          linkUrl: n.linkUrl || '/notifications',
        });
      },
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setWsConnected(false);
    };
  }, [user, refreshCounts]);

  const showInstallOrPushCard =
    user &&
    !dismissedInstallBar &&
    (!isStandalone || pushPermission !== 'granted') &&
    (Boolean(installPrompt) || (isSecureContextOk && pushPermission === 'default'));

  return (
    <CloudPilotContext.Provider
      value={{
        user,
        loading,
        wsConnected,
        pendingApprovalCount,
        unreadNotificationCount,
        socket: socketRef.current,
        canInstallApp: Boolean(installPrompt),
        isStandalone,
        pushPermission,
        isSecureContextOk,
        promptInstallApp,
        enableAppPush,
        refreshUser,
        refreshCounts,
        logout,
      }}
    >
      {banner && (
        <div className="fixed top-3 left-3 right-3 z-50 mx-auto max-w-md rounded-2xl border border-blue-500/40 bg-[#0f172a]/95 p-3.5 shadow-2xl backdrop-blur-lg">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-xl bg-blue-500/20 p-2 text-blue-400">
              <BellRing className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">{banner.title}</p>
              <p className="truncate text-xs text-slate-300">{banner.body}</p>
              <Link
                href={banner.linkUrl}
                onClick={() => setBanner(null)}
                className="mt-1.5 inline-block text-xs font-semibold text-blue-400 hover:text-blue-300"
              >
                Open &amp; Decide →
              </Link>
            </div>
            <button
              onClick={() => setBanner(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {showInstallOrPushCard && (
        <div className="fixed bottom-20 left-3 right-3 z-40 mx-auto max-w-md rounded-2xl border border-violet-500/40 bg-[#0f172a]/95 p-3 shadow-2xl backdrop-blur-lg md:bottom-4 md:left-auto md:right-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {installPrompt && (
                <button
                  onClick={() => void promptInstallApp()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Install Phone App
                </button>
              )}
              {isSecureContextOk && pushPermission !== 'granted' && (
                <button
                  onClick={() => void enableAppPush()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  Enable App Alerts
                </button>
              )}
            </div>
            <button
              onClick={() => setDismissedInstallBar(true)}
              className="rounded-lg p-1 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close install bar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {children}
    </CloudPilotContext.Provider>
  );
}
