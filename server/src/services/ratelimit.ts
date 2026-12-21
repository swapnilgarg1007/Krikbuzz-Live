import { Redis } from 'ioredis';
import { config } from '../config.js';
import { SlidingWindowLimiter } from './chat-limiter.js';

/**
 * Rate limiter shared by every instance when REDIS_URL is set (sorted-set
 * sliding window), otherwise in-process. Fails open to the local limiter if
 * Redis errors, so chat never breaks because Redis blipped.
 */
let redis: Redis | null = null;
const getRedis = () => {
  if (!config.redisUrl) return null;
  if (!redis) redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  return redis;
};

export class SharedLimiter {
  private local: SlidingWindowLimiter;
  constructor(private name: string, private limit: number, private windowMs: number) {
    this.local = new SlidingWindowLimiter(limit, windowMs);
  }

  /** Resolves to ms to wait (0 = allowed). */
  async check(key: string): Promise<number> {
    const r = getRedis();
    if (!r) return this.local.check(key);
    const k = `rl:${this.name}:${key}`;
    const now = Date.now();
    try {
      const res = await r.multi()
        .zremrangebyscore(k, 0, now - this.windowMs)
        .zrange(k, 0, 0, 'WITHSCORES')
        .zcard(k)
        .exec();
      const count = Number(res?.[2]?.[1] ?? 0);
      if (count >= this.limit) {
        const oldest = Number((res?.[1]?.[1] as string[] | undefined)?.[1] ?? now);
        return Math.max(1, this.windowMs - (now - oldest));
      }
      await r.multi().zadd(k, now, `${now}-${Math.random()}`).pexpire(k, this.windowMs).exec();
      return 0;
    } catch {
      return this.local.check(key);
    }
  }
}
