import http from 'node:http';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { prisma } from './db/prisma.js';
import { closeRedis, initRedis } from './db/redis.js';
import { initRealtimeServer } from './socket/realtime.js';
import { startBackgroundScheduler, stopBackgroundScheduler } from './jobs/scheduler.js';

async function main() {
  await initRedis();
  const app = createApp();
  const server = http.createServer(app);
  initRealtimeServer(server);
  startBackgroundScheduler();

  server.listen(env.BACKEND_PORT, () => {
    console.log(`[CloudPilot Backend] Listening on http://localhost:${env.BACKEND_PORT}`);
  });

  const shutdown = async () => {
    console.log('[CloudPilot Backend] Shutting down...');
    stopBackgroundScheduler();
    server.close();
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[CloudPilot Backend] Fatal startup error:', err);
  process.exit(1);
});
