import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BACKEND_PORT: z.coerce.number().int().positive().default(4000),
  API_URL: z.string().default('http://localhost:4000'),
  WEB_URL: z.string().default('http://localhost:3000'),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://127.0.0.1:3000'),
  DATABASE_URL: z
    .string()
    .default('postgresql://cloudpilot:change_me_postgres_password@localhost:5432/cloudpilot_ai?schema=public'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_ENABLED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default('dev-only-jwt-access-secret-key-change-in-production-0001'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32)
    .default('dev-only-jwt-refresh-secret-key-change-in-production-0002'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  ENCRYPTION_KEY: z
    .string()
    .length(64)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(8).max(14).default(10),
  DEFAULT_APPROVAL_TIMEOUT_SECONDS: z.coerce.number().int().min(30).max(1800).default(300),
  MAX_APPROVAL_TIMEOUT_SECONDS: z.coerce.number().int().min(60).max(3600).default(1800),
  DEVICE_HEARTBEAT_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(300).default(45),
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().default('mailto:admin@cloudpilot.local'),
  FIREBASE_PROJECT_ID: z.string().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().default(''),
  FIREBASE_PRIVATE_KEY: z.string().default(''),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default('CloudPilot AI <noreply@cloudpilot.local>'),
  REMOTE_DESKTOP_PROVIDER: z.enum(['companion', 'guacamole', 'rustdesk']).default('companion'),
  GUACAMOLE_URL: z.string().default('http://localhost:8080/guacamole'),
  GUACAMOLE_JSON_SECRET: z.string().default(''),
  RUSTDESK_ID_SERVER: z.string().default(''),
  RUSTDESK_RELAY_SERVER: z.string().default(''),
  REMOTE_DESKTOP_SESSION_TIMEOUT_SECONDS: z.coerce.number().int().min(60).max(7200).default(900),
});

export const env = EnvSchema.parse(process.env);

export const corsOrigins = env.CORS_ORIGIN.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export function isAllowedCorsOrigin(origin: string | undefined, requestHost?: string): boolean {
  if (!origin) return true; // Non-browser / curl / mobile native / companion
  if (corsOrigins.includes(origin)) return true;
  if (requestHost) {
    const cleanHost = requestHost.toLowerCase();
    if (origin.toLowerCase() === `https://${cleanHost}` || origin.toLowerCase() === `http://${cleanHost}`) {
      return true;
    }
  }
  return false;
}
