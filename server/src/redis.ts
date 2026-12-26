import { Redis } from 'ioredis';

/**
 * Redis is optional, and only ever a help: if it goes away the server carries on by
 * itself. So a connection never throws on its own, never queues commands for later,
 * keeps trying to come back, and is logged once per outage.
 */
export function connectRedis(url: string, label: string): Redis {
  const r = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    autoResubscribe: false,
    retryStrategy: (n) => Math.min(5000, 200 * n),
  });
  let away = false;
  r.on('error', (e) => {
    if (!away) console.warn(`[${label}] Redis is away, carrying on without it: ${e.message}`);
    away = true;
  });
  r.on('ready', () => {
    if (away) console.log(`[${label}] Redis is back`);
    away = false;
  });
  return r;
}
