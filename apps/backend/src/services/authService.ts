import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import {
  decryptSecret,
  encryptSecret,
  generateSecureToken,
  sha256,
} from '../utils/crypto.js';
import { recordAuditEvent } from './auditService.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

function issueAccessToken(user: { id: string; email: string; role: string; name: string }): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'] },
  );
}

async function issueTokenPair(
  user: { id: string; email: string; role: string; name: string },
  familyId?: string,
  meta?: { userAgent?: string; ipAddress?: string },
): Promise<TokenPair> {
  const accessToken = issueAccessToken(user);
  const rawRefresh = generateSecureToken(48);
  const tokenHash = sha256(rawRefresh);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      familyId: familyId ?? uuidv4(),
      expiresAt,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
    },
  });

  return {
    accessToken,
    refreshToken: rawRefresh,
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  };
}

export async function registerUser(
  input: { email: string; password: string; name: string },
  meta?: { userAgent?: string; ipAddress?: string },
) {
  const email = input.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw Object.assign(new Error('An account with this email already exists'), { status: 409 });
  }

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      email,
      name: input.name.trim(),
      passwordHash,
      role: 'USER',
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      twoFactorEnabled: true,
      createdAt: true,
    },
  });

  const tokens = await issueTokenPair(user, undefined, meta);
  await recordAuditEvent({
    userId: user.id,
    eventType: 'USER_REGISTERED',
    actorType: 'USER',
    actorId: user.id,
    ipAddress: meta?.ipAddress,
    details: { email: user.email },
  });

  return { user, ...tokens };
}

export async function loginUser(
  input: { email: string; password: string; totpCode?: string },
  meta?: { userAgent?: string; ipAddress?: string },
) {
  const email = input.email.toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw Object.assign(new Error('Invalid email or password'), { status: 401 });
  }

  const validPassword = await bcrypt.compare(input.password, user.passwordHash);
  if (!validPassword) {
    await recordAuditEvent({
      userId: user.id,
      eventType: 'USER_LOGIN_FAILED',
      actorType: 'USER',
      actorId: user.id,
      ipAddress: meta?.ipAddress,
      details: { reason: 'bad_password' },
    });
    throw Object.assign(new Error('Invalid email or password'), { status: 401 });
  }

  if (user.twoFactorEnabled) {
    if (!input.totpCode) {
      throw Object.assign(new Error('Two-factor authentication code required'), {
        status: 403,
        code: 'TOTP_REQUIRED',
      });
    }
    if (!user.twoFactorSecretEnc) {
      throw Object.assign(new Error('2FA configuration invalid'), { status: 500 });
    }
    const secret = decryptSecret(user.twoFactorSecretEnc);
    const verified = authenticator.verify({ token: input.totpCode, secret });
    if (!verified) {
      throw Object.assign(new Error('Invalid two-factor authentication code'), { status: 401 });
    }
  }

  const tokens = await issueTokenPair(user, undefined, meta);
  await recordAuditEvent({
    userId: user.id,
    eventType: 'USER_LOGGED_IN',
    actorType: 'USER',
    actorId: user.id,
    ipAddress: meta?.ipAddress,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      twoFactorEnabled: user.twoFactorEnabled,
    },
    ...tokens,
  };
}

export async function rotateRefreshToken(
  rawRefreshToken: string,
  meta?: { userAgent?: string; ipAddress?: string },
): Promise<TokenPair> {
  const tokenHash = sha256(rawRefreshToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existing) {
    throw Object.assign(new Error('Invalid refresh token'), { status: 401 });
  }

  // Reuse detection: if an already-revoked token is replayed, revoke the entire token family!
  if (existing.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditEvent({
      userId: existing.userId,
      eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
      actorType: 'USER',
      actorId: existing.userId,
      ipAddress: meta?.ipAddress,
      details: { familyId: existing.familyId },
    });
    throw Object.assign(new Error('Refresh token reuse detected; session family revoked'), {
      status: 401,
    });
  }

  if (existing.expiresAt < new Date()) {
    throw Object.assign(new Error('Refresh token expired'), { status: 401 });
  }

  const newPair = await issueTokenPair(existing.user, existing.familyId, meta);
  const newHash = sha256(newPair.refreshToken);

  await prisma.refreshToken.update({
    where: { id: existing.id },
    data: {
      revokedAt: new Date(),
      replacedBy: newHash,
    },
  });

  return newPair;
}

export async function logoutUser(rawRefreshToken?: string, userId?: string): Promise<void> {
  if (rawRefreshToken) {
    const tokenHash = sha256(rawRefreshToken);
    await prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } else if (userId) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

export async function requestPasswordReset(emailInput: string): Promise<{ sent: boolean; devResetToken?: string }> {
  const email = emailInput.toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    // Prevent email enumeration
    return { sent: true };
  }

  const rawToken = generateSecureToken(32);
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  const resetUrl = `${env.WEB_URL}/reset-password?token=${rawToken}`;

  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
    await transporter.sendMail({
      from: env.SMTP_FROM,
      to: user.email,
      subject: 'CloudPilot AI — Password Reset Request',
      text: `Reset your CloudPilot AI password using this link (expires in 30 minutes): ${resetUrl}`,
    });
  }

  await recordAuditEvent({
    userId: user.id,
    eventType: 'PASSWORD_RESET_REQUESTED',
    actorType: 'USER',
    actorId: user.id,
  });

  return {
    sent: true,
    devResetToken: env.NODE_ENV !== 'production' ? rawToken : undefined,
  };
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const tokenHash = sha256(rawToken);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
  });

  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw Object.assign(new Error('Invalid or expired password reset token'), { status: 400 });
  }

  const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash },
    }),
    prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  await recordAuditEvent({
    userId: record.userId,
    eventType: 'PASSWORD_RESET_COMPLETED',
    actorType: 'USER',
    actorId: record.userId,
  });
}

export async function setupTwoFactor(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(user.email, 'CloudPilot AI', secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

  await prisma.user.update({
    where: { id: userId },
    data: {
      twoFactorSecretEnc: encryptSecret(secret),
    },
  });

  return { secret, otpauthUrl, qrCodeDataUrl };
}

export async function enableTwoFactor(userId: string, totpCode: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.twoFactorSecretEnc) {
    throw Object.assign(new Error('2FA setup has not been initiated'), { status: 400 });
  }
  const secret = decryptSecret(user.twoFactorSecretEnc);
  const valid = authenticator.verify({ token: totpCode, secret });
  if (!valid) {
    throw Object.assign(new Error('Invalid 2FA verification code'), { status: 400 });
  }
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorEnabled: true },
  });
  await recordAuditEvent({
    userId,
    eventType: 'TWO_FACTOR_ENABLED',
    actorType: 'USER',
    actorId: userId,
  });
  return { enabled: true };
}
