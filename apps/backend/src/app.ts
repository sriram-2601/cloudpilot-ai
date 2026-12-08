import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { isAllowedCorsOrigin } from './config/env.js';
import { apiRateLimiter } from './middleware/auth.js';
import { authRouter } from './routes/authRoutes.js';
import { deviceRouter } from './routes/deviceRoutes.js';
import { projectRouter } from './routes/projectRoutes.js';
import { approvalRouter } from './routes/approvalRoutes.js';
import { notificationRouter } from './routes/notificationRoutes.js';
import { remoteDesktopRouter } from './routes/remoteDesktopRoutes.js';
import { agentRouter } from './routes/agentRoutes.js';
import { prisma } from './db/prisma.js';
import { getCache } from './db/redis.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use((req, res, next) => {
    cors({
      origin: (origin, callback) => {
        const host = req.headers['x-forwarded-host']?.toString() || req.headers.host;
        callback(null, isAllowedCorsOrigin(origin, host));
      },
      credentials: true,
    })(req, res, next);
  });
  app.use(cookieParser());
  app.use(express.json({ limit: '6mb' }));
  app.use(apiRateLimiter);

  app.get('/health', async (_req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      service: 'cloudpilot-backend',
      database: dbOk ? 'connected' : 'disconnected',
      redis: getCache().isConnected() ? 'connected' : 'fallback',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/devices', deviceRouter);
  app.use('/api/projects', projectRouter);
  app.use('/api/approvals', approvalRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/remote-desktop', remoteDesktopRouter);
  app.use('/api/agents', agentRouter);

  app.use((err: Error & { status?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status ?? 500;
    if (status >= 500) {
      console.error('[API Error]', err);
    }
    res.status(status).json({
      error: status >= 500 && process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  });

  return app;
}
