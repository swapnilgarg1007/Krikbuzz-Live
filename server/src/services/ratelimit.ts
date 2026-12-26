import type { Redis } from 'ioredis';
import { config } from '../config.js';
import { connectRedis } from '../redis.js';
import { SlidingWindowLimiter } from './chat-limiter.js';

/**
 * Drop what is too old, count, and record the new one: one step inside Redis, so messages
 * sent to two servers at the same moment can't both be "the fifth".
 */
const CHECK = `
local now, window, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then
  return math.max(1, tonumber(redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]) + window - now)
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window)
return 0`;

let shared: Redis | null = null;

/**
 * Rate limiter shared by every instance when REDIS_URL is set, otherwise in-process. If
 * Redis is away it falls back to the local count, so chat never breaks because of it.
 */
export class SharedLimiter {
  private local: SlidingWindowLimiter;
  private redis: Redis | null;
  constructor(
    private name: string,
    private limit: number,
    private windowMs: number,
    redis?: Redis,
  ) {
    this.local = new SlidingWindowLimiter(limit, windowMs);
    this.redis = redis ?? (config.redisUrl ? (shared ??= connectRedis(config.redisUrl, 'rate limit')) : null);
  }

  /** Resolves to ms to wait (0 = allowed). */
  async check(key: string): Promise<number> {
    if (this.redis?.status !== 'ready') return this.local.check(key);
    const now = Date.now();
    try {
      return Number(await this.redis.eval(CHECK, 1, `rl:${this.name}:${key}`, now, this.windowMs, this.limit, `${now}-${Math.random()}`));
    } catch {
      return this.local.check(key);
    }
  }
}
