import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generatePairingCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function computeCommandHash(
  projectId: string,
  deviceId: string,
  requestedCommand: string,
  requestedScope: string,
  nonce: string,
): string {
  return sha256(JSON.stringify({ projectId, deviceId, requestedCommand, requestedScope, nonce }));
}

export function signApprovalDecision(payload: {
  permissionRequestId: string;
  decision: string;
  commandHash: string;
  decidedByUserId: string;
}): string {
  return crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(JSON.stringify(payload))
    .digest('hex');
}

export function encryptSecret(plaintext: string): string {
  const key = Buffer.from(env.ENCRYPTION_KEY, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const [ivHex, tagHex, encHex] = ciphertext.split(':');
  if (!ivHex || !tagHex || !encHex) {
    throw new Error('Invalid encrypted secret format');
  }
  const key = Buffer.from(env.ENCRYPTION_KEY, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const SECRET_PATTERNS = [
  /(bearer\s+)[a-zA-Z0-9\-._~+/]+=*/gi,
  /(api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key)\s*[:=]\s*['"]?([^\s'",;]{4,})['"]?/gi,
  /sk-[a-zA-Z0-9]{16,}/g,
  /ghp_[a-zA-Z0-9]{20,}/g,
  /AIza[0-9A-Za-z\-_]{20,}/g,
];

export function redactSecrets(input: string): string {
  let output = input;
  output = output.replace(SECRET_PATTERNS[0], '$1[REDACTED]');
  output = output.replace(SECRET_PATTERNS[1], '$1=[REDACTED]');
  output = output.replace(SECRET_PATTERNS[2], '[REDACTED_KEY]');
  output = output.replace(SECRET_PATTERNS[3], '[REDACTED_GITHUB_TOKEN]');
  output = output.replace(SECRET_PATTERNS[4], '[REDACTED_GOOGLE_KEY]');
  return output;
}
