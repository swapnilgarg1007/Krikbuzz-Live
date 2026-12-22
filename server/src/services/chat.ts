import { realUser } from './testdata.js';
import { q } from '../db.js';
import { publish } from '../bus.js';
import { config } from '../config.js';
import { blocklistHit, moderate } from '../ai/moderation.js';

import { SharedLimiter } from './ratelimit.js';
export { SlidingWindowLimiter } from './chat-limiter.js';

const limiter = new SharedLimiter('chat', config.chatLimit, config.chatWindowMs);

export class ChatError extends Error { constructor(public status: number, msg: string, public extra: Record<string, unknown> = {}) { super(msg); } }

export async function postChat(user: { id: number; name: string }, matchId: string, text: string) {
  const clean = text.trim();
  if (!clean) throw new ChatError(400, 'Message is empty');
  if (clean.length > 280) throw new ChatError(400, 'Message is too long (max 280 characters)');
  const wait = await limiter.check(`${user.id}:${matchId}`);
  if (wait) throw new ChatError(429, 'Slow down: max 5 messages per 10 seconds', { retryAfterMs: wait });
  const mod = await moderate(clean);
  if (!mod.allowed) throw new ChatError(422, 'Message blocked by moderation', { reason: mod.reason });
  const r = await q('INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1,$2,$3) RETURNING id, created_at', [matchId, user.id, clean]);
  const msg = { id: r.rows[0].id, matchId, userId: user.id, name: user.name, text: clean, createdAt: r.rows[0].created_at };
  publish({ matchId, payload: { type: 'chat', message: msg } });
  return msg;
}

export async function recentChat(matchId: string, limit = 50) {
  const r = await q(
    `SELECT c.id, c.text, c.created_at, u.id AS user_id, u.name FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 AND ($1 <> 'demo' OR ${realUser('u')}) ORDER BY c.id DESC LIMIT $2`, [matchId, limit]);
  // Messages stored before a rule existed are checked again, so old abuse doesn't stay on show.
  return r.rows.reverse().filter((m) => !blocklistHit(m.text)).map((m) => ({ id: m.id, matchId, userId: m.user_id, name: m.name, text: m.text, createdAt: m.created_at }));
}
