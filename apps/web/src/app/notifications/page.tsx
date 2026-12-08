'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, BellRing, CheckCheck } from 'lucide-react';
import { REALTIME_EVENTS } from '@cloudpilot/shared';
import { AppShell } from '@/components/AppShell';
import { useCloudPilot } from '@/components/CloudPilotProvider';
import { Button, Card } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { subscribeToWebPush } from '@/lib/push';

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  linkUrl?: string;
  readAt?: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const { socket, refreshCounts } = useCloudPilot();
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [pushMessage, setPushMessage] = useState('');

  const load = useCallback(async () => {
    const res = await apiFetch<{ notifications: NotificationRow[] }>('/api/notifications');
    setNotifications(res.notifications);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onNew = () => void load();
    socket.on(REALTIME_EVENTS.NOTIFICATION_NEW, onNew);
    return () => {
      socket.off(REALTIME_EVENTS.NOTIFICATION_NEW, onNew);
    };
  }, [socket, load]);

  const markAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    await load();
    await refreshCounts();
  };

  const enablePush = async () => {
    const res = await subscribeToWebPush();
    setPushMessage(
      res.subscribed
        ? 'Push notifications enabled for this mobile/browser device!'
        : res.reason || 'Unable to enable push notifications',
    );
  };

  return (
    <AppShell
      title="Notifications"
      subtitle="Mobile alerts for permission requests, completions, and disconnections"
      actions={
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={enablePush}>
            <BellRing className="h-3.5 w-3.5" />
            Enable Push
          </Button>
          <Button size="sm" variant="ghost" onClick={markAllRead}>
            <CheckCheck className="h-3.5 w-3.5" />
            Mark Read
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {pushMessage && (
          <Card className="border-blue-500/30 p-3 text-xs text-blue-300">{pushMessage}</Card>
        )}

        {notifications.length === 0 ? (
          <Card className="p-8 text-center">
            <Bell className="mx-auto h-10 w-10 text-slate-500" />
            <p className="mt-3 text-xs text-slate-400">No notifications yet.</p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {notifications.map((n) => (
              <Card
                key={n.id}
                className={`p-4 ${!n.readAt ? 'border-blue-500/40 bg-blue-500/5' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">{n.title}</div>
                    <p className="mt-1 text-xs text-slate-300">{n.body}</p>
                    <div className="mt-2 text-[11px] text-slate-500">
                      {new Date(n.createdAt).toLocaleString()}
                    </div>
                  </div>
                  {n.linkUrl && (
                    <Link
                      href={n.linkUrl}
                      onClick={() => {
                        void apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
                      }}
                    >
                      <Button size="sm" variant="secondary">
                        Open
                      </Button>
                    </Link>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
