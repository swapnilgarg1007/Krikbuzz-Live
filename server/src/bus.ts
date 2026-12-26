import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { config } from './config.js';
import { connectRedis } from './redis.js';

/**
 * Event bus between the API/simulator and the WebSocket hub.
 * - Single instance: an in-process EventEmitter.
 * - Multiple instances: Redis pub/sub, so a ball written by the instance running the
 *   simulator reaches fans connected to every instance. If Redis goes away, each instance
 *   still serves its own fans, and the hub fills any gap from Postgres when it is back.
 */
export interface BusEvent {
  matchId: string;
  payload: Record<string, unknown> & { type: string };
}

const local = new EventEmitter();
local.setMaxListeners(0);
const CHANNEL = 'krikbuzz:events';
let pub: Redis | null = null;
let listening = false; // subscribed: our own events come back to us through Redis

export function initBus() {
  if (!config.redisUrl) return;
  pub = connectRedis(config.redisUrl, 'bus');
  const sub = connectRedis(config.redisUrl, 'bus');
  sub.on('ready', () => {
    sub.subscribe(CHANNEL).then(
      () => {
        listening = true;
        console.log('[bus] using Redis pub/sub');
      },
      () => {},
    );
  });
  sub.on('close', () => {
    listening = false;
  });
  sub.on('message', (_ch, msg) => {
    try {
      local.emit('event', JSON.parse(msg) as BusEvent);
    } catch {
      /* ignore bad message */
    }
  });
}

export function publish(ev: BusEvent) {
  const shared = pub?.status === 'ready',
    echo = shared && listening;
  if (shared)
    pub!.publish(CHANNEL, JSON.stringify(ev)).catch(() => {
      if (echo) local.emit('event', ev);
    });
  if (!echo) local.emit('event', ev);
}

export function onEvent(fn: (ev: BusEvent) => void) {
  local.on('event', fn);
}
