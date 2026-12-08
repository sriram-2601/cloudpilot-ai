import { Router } from 'express';
import { z } from 'zod';
import { LoginSchema, RegisterSchema } from '@cloudpilot/shared';
import { authRateLimiter, requireAuth, validateBody } from '../middleware/auth.js';
import {
  enableTwoFactor,
  loginUser,
  logoutUser,
  registerUser,
  requestPasswordReset,
  resetPassword,
  rotateRefreshToken,
  setupTwoFactor,
} from '../services/authService.js';
import { prisma } from '../db/prisma.js';

export const authRouter = Router();

authRouter.post('/register', authRateLimiter, validateBody(RegisterSchema), async (req, res, next) => {
  try {
    const result = await registerUser(req.body, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', authRateLimiter, validateBody(LoginSchema), async (req, res, next) => {
  try {
    const result = await loginUser(req.body, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  '/refresh',
  authRateLimiter,
  validateBody(z.object({ refreshToken: z.string().min(10) })),
  async (req, res, next) => {
    try {
      const tokens = await rotateRefreshToken(req.body.refreshToken, {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
      });
      res.json(tokens);
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post('/logout', async (req, res, next) => {
  try {
    const { refreshToken } = req.body ?? {};
    await logoutUser(typeof refreshToken === 'string' ? refreshToken : undefined, req.user?.id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  '/forgot-password',
  authRateLimiter,
  validateBody(z.object({ email: z.string().email() })),
  async (req, res, next) => {
    try {
      const result = await requestPasswordReset(req.body.email);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post(
  '/reset-password',
  authRateLimiter,
  validateBody(
    z.object({
      token: z.string().min(16),
      newPassword: z
        .string()
        .min(10)
        .max(128)
        .regex(/[A-Z]/)
        .regex(/[a-z]/)
        .regex(/[0-9]/),
    }),
  ),
  async (req, res, next) => {
    try {
      await resetPassword(req.body.token, req.body.newPassword);
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        twoFactorEnabled: true,
        createdAt: true,
      },
    });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/2fa/setup', requireAuth, async (req, res, next) => {
  try {
    const result = await setupTwoFactor(req.user!.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  '/2fa/enable',
  requireAuth,
  validateBody(z.object({ totpCode: z.string().length(6) })),
  async (req, res, next) => {
    try {
      const result = await enableTwoFactor(req.user!.id, req.body.totpCode);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
