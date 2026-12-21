import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { config } from './config.js';

/**
 * Event bus between the API/simulator and the WebSocket hub.
 * - Single instance: an in-process EventEmitter.
 * - Multiple instances (G1): Redis pub/sub, so a ball written by the instance
 *   running the simulator reaches fans connected to every instance.
 */
export interface BusEvent { matchId: string; payload: Record<string, unknown> & { type: string } }

const local = new EventEmitter();
local.setMaxListeners(0);
const CHANNEL = 'krikbuzz:events';
let pub: Redis | null = null;

export async function initBus() {
  if (!config.redisUrl) return;
  pub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
  const sub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
  await sub.subscribe(CHANNEL);
  sub.on('message', (_ch, msg) => {
    try { local.emit('event', JSON.parse(msg) as BusEvent); } catch { /* ignore bad message */ }
  });
  console.log('[bus] using Redis pub/sub');
}

export function publish(ev: BusEvent) {
  if (pub) pub.publish(CHANNEL, JSON.stringify(ev)).catch((e) => console.error('[bus] publish failed', e.message));
  else local.emit('event', ev);
}

export function onEvent(fn: (ev: BusEvent) => void) { local.on('event', fn); }
