import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { sha256, constantTimeEqual } from '../utils/crypto.js';

export interface AuthUser {
  id: string;
  email: string;
  role: 'USER' | 'ADMIN';
  name: string;
}

export interface AuthenticatedDevice {
  id: string;
  userId: string;
  name: string;
  status: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      device?: AuthenticatedDevice;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as {
      sub: string;
      email: string;
      role: 'USER' | 'ADMIN';
      name: string;
      type?: string;
    };
    if (decoded.type !== 'access') {
      res.status(401).json({ error: 'Invalid token type' });
      return;
    }
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      name: decoded.name,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

export function requireRole(...roles: Array<'USER' | 'ADMIN'>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

export async function requireDeviceAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const deviceId = req.headers['x-device-id'] as string | undefined;
  const deviceSecret = req.headers['x-device-secret'] as string | undefined;

  if (!deviceId || !deviceSecret) {
    res.status(401).json({ error: 'Device credentials required (x-device-id, x-device-secret)' });
    return;
  }

  try {
    const device = await prisma.device.findUnique({
      where: { id: deviceId },
      select: {
        id: true,
        userId: true,
        name: true,
        status: true,
        deviceSecretHash: true,
        revokedAt: true,
      },
    });

    if (!device || device.status === 'REVOKED' || device.revokedAt) {
      res.status(403).json({ error: 'Device is not registered or has been revoked' });
      return;
    }

    const incomingHash = sha256(deviceSecret);
    if (!constantTimeEqual(incomingHash, device.deviceSecretHash)) {
      res.status(401).json({ error: 'Invalid device secret' });
      return;
    }

    req.device = {
      id: device.id,
      userId: device.userId,
      name: device.name,
      status: device.status,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function validateBody<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed',
        details: parsed.error.flatten(),
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication requests, please try again later.' },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded' },
});
