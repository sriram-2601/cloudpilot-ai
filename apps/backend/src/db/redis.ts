import { Redis } from 'ioredis';
import { env } from '../config/env.js';

export interface CacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  publish(channel: string, message: string): Promise<void>;
  isConnected(): boolean;
  quit(): Promise<void>;
}

class MemoryCacheFallback implements CacheClient {
  private store = new Map<string, { value: string; expiresAt?: number }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async publish(): Promise<void> {
    // Single-process fallback; Socket.IO broadcasts in-process.
  }

  isConnected(): boolean {
    return false;
  }

  async quit(): Promise<void> {
    this.store.clear();
  }
}

class RedisCacheClient implements CacheClient {
  private client: Redis;
  private connected = false;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 250, 1500);
      },
    });
    this.client.on('ready', () => {
      this.connected = true;
    });
    this.client.on('error', () => {
      this.connected = false;
    });
    this.client.on('close', () => {
      this.connected = false;
    });
  }

  async connect(): Promise<boolean> {
    try {
      await this.client.connect();
      this.connected = true;
      return true;
    } catch {
      this.connected = false;
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async publish(channel: string, message: string): Promise<void> {
    await this.client.publish(channel, message);
  }

  isConnected(): boolean {
    return this.connected;
  }

  async quit(): Promise<void> {
    await this.client.quit();
  }
}

let activeCache: CacheClient = new MemoryCacheFallback();
let redisClientInstance: RedisCacheClient | null = null;

export async function initRedis(): Promise<CacheClient> {
  if (!env.REDIS_ENABLED) {
    activeCache = new MemoryCacheFallback();
    return activeCache;
  }
  const client = new RedisCacheClient(env.REDIS_URL);
  const ok = await client.connect();
  if (ok) {
    redisClientInstance = client;
    activeCache = client;
  } else {
    console.warn('[Redis] Unavailable at startup — using in-memory fallback for single-node mode.');
    await client.quit().catch(() => {});
    activeCache = new MemoryCacheFallback();
  }
  return activeCache;
}

export function getCache(): CacheClient {
  return activeCache;
}

export async function closeRedis(): Promise<void> {
  if (redisClientInstance) {
    await redisClientInstance.quit().catch(() => {});
    redisClientInstance = null;
  }
  await activeCache.quit().catch(() => {});
}
