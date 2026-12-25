import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { WsMessage } from './types.js';
import { logger } from './logger.js';

export interface PubSubBus {
  publish(matchId: string, message: WsMessage): Promise<void>;
  subscribe(matchId: string, handler: (message: WsMessage) => void): () => void;
  acquireLock(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  renewLock(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  setPresence(matchId: string, instanceId: string, count: number, ttlMs: number): Promise<void>;
  getTotalClients(matchId: string): Promise<number>;
  close(): Promise<void>;
  hasRedis: boolean;
}

export async function createPubSubBus(redisUrl?: string): Promise<PubSubBus> {
  if (!redisUrl) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(1000);
    const localLocks = new Map<string, { owner: string; expiresAt: number }>();
    const localPresence = new Map<string, Map<string, { count: number; expiresAt: number }>>();
    logger.info('PubSub running in single-instance in-memory mode (no REDIS_URL)');

    return {
      hasRedis: false,
      async publish(matchId: string, message: WsMessage) {
        emitter.emit(`match:${matchId}`, message);
      },
      subscribe(matchId: string, handler: (message: WsMessage) => void) {
        const channel = `match:${matchId}`;
        emitter.on(channel, handler);
        return () => emitter.off(channel, handler);
      },
      async acquireLock(key: string, ownerId: string, ttlMs: number) {
        const now = Date.now();
        const existing = localLocks.get(key);
        if (!existing || existing.expiresAt <= now || existing.owner === ownerId) {
          localLocks.set(key, { owner: ownerId, expiresAt: now + ttlMs });
          return true;
        }
        return false;
      },
      async renewLock(key: string, ownerId: string, ttlMs: number) {
        const now = Date.now();
        const existing = localLocks.get(key);
        if (existing && existing.owner === ownerId) {
          existing.expiresAt = now + ttlMs;
          return true;
        }
        return false;
      },
      async setPresence(matchId: string, instanceId: string, count: number, ttlMs: number) {
        let map = localPresence.get(matchId);
        if (!map) {
          map = new Map();
          localPresence.set(matchId, map);
        }
        if (count <= 0) {
          map.delete(instanceId);
        } else {
          map.set(instanceId, { count, expiresAt: Date.now() + ttlMs });
        }
      },
      async getTotalClients(matchId: string) {
        const map = localPresence.get(matchId);
        if (!map) return 0;
        const now = Date.now();
        let total = 0;
        for (const [inst, entry] of map.entries()) {
          if (entry.expiresAt <= now) {
            map.delete(inst);
          } else {
            total += entry.count;
          }
        }
        return total;
      },
      async close() {
        emitter.removeAllListeners();
      },
    };
  }

  const pub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });
  const sub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });

  await Promise.all([pub.connect(), sub.connect()]);
  logger.info('Connected to Redis pub/sub');

  const handlers = new Map<string, Set<(msg: WsMessage) => void>>();

  sub.on('message', (channel: string, raw: string) => {
    const set = handlers.get(channel);
    if (!set || set.size === 0) return;
    try {
      const parsed = JSON.parse(raw) as WsMessage;
      for (const fn of set) {
        fn(parsed);
      }
    } catch (err) {
      logger.error('Failed to parse Redis pubsub message', {
        channel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return {
    hasRedis: true,
    async publish(matchId: string, message: WsMessage) {
      const channel = `match:${matchId}`;
      await pub.publish(channel, JSON.stringify(message));
    },
    subscribe(matchId: string, handler: (message: WsMessage) => void) {
      const channel = `match:${matchId}`;
      let set = handlers.get(channel);
      if (!set) {
        set = new Set();
        handlers.set(channel, set);
        void sub.subscribe(channel);
      }
      set.add(handler);
      return () => {
        const current = handlers.get(channel);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) {
          handlers.delete(channel);
          void sub.unsubscribe(channel);
        }
      };
    },
    async acquireLock(key: string, ownerId: string, ttlMs: number) {
      const res = await pub.set(key, ownerId, 'PX', ttlMs, 'NX');
      if (res === 'OK') return true;
      const current = await pub.get(key);
      if (current === ownerId) {
        await pub.pexpire(key, ttlMs);
        return true;
      }
      return false;
    },
    async renewLock(key: string, ownerId: string, ttlMs: number) {
      const script = `
        if redis.call("get", KEYS[1]) == ARGV[1] then
          return redis.call("pexpire", KEYS[1], ARGV[2])
        else
          return 0
        end
      `;
      const res = await pub.eval(script, 1, key, ownerId, String(ttlMs));
      return Number(res) === 1;
    },
    async setPresence(matchId: string, instanceId: string, count: number, ttlMs: number) {
      const key = `match:${matchId}:clients:${instanceId}`;
      if (count <= 0) {
        await pub.del(key);
      } else {
        await pub.set(key, String(count), 'PX', ttlMs);
      }
    },
    async getTotalClients(matchId: string) {
      const keys = await pub.keys(`match:${matchId}:clients:*`);
      if (keys.length === 0) return 0;
      const values = await pub.mget(...keys);
      return values.reduce((sum, v) => sum + (v ? Number(v) || 0 : 0), 0);
    },
    async close() {
      await Promise.all([pub.quit(), sub.quit()]);
    },
  };
}
