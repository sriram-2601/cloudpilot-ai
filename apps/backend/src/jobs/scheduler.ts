import { sweepExpiredApprovals } from '../services/approvalService.js';
import { sweepOfflineDevices } from '../services/deviceService.js';
import { runSchedulerTick } from '../services/projectService.js';
import { sweepExpiredRemoteSessions } from '../services/remoteDesktopService.js';

let intervalHandle: NodeJS.Timeout | null = null;

export function startBackgroundScheduler(): void {
  if (intervalHandle) return;
  intervalHandle = setInterval(async () => {
    try {
      await Promise.all([
        runSchedulerTick(),
        sweepExpiredApprovals(),
        sweepOfflineDevices(),
        sweepExpiredRemoteSessions(),
      ]);
    } catch (err) {
      console.error('[Scheduler] Background tick error:', err);
    }
  }, 5000);
  intervalHandle.unref();
}

export function stopBackgroundScheduler(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
