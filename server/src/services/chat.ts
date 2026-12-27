import { realUser } from './testdata.js';
import { q } from '../db.js';
import { publish } from '../bus.js';
import { config } from '../config.js';
import { blocklistHit, moderate } from '../ai/moderation.js';
import { cleanName, shownName } from './names.js';
import { SharedLimiter } from './ratelimit.js';
import { Shared } from './shared.js';

/** Five messages in 10 s for each fan. Accounts are free to make, so everybody on one address together has a limit too. */
const limiter = new SharedLimiter('chat', config.chatLimit, config.chatWindowMs);
const perAddress = new SharedLimiter('chat-address', config.chatPerAddress, config.chatWindowMs);

export class ChatError extends Error {
  constructor(
    public status: number,
    msg: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(msg);
  }
}

export async function postChat(user: { id: number; name: string }, matchId: string, text: string, address: string) {
  const clean = cleanName(text); // nothing invisible, nothing that turns the lines around it back to front
  if (!clean) throw new ChatError(400, 'Message is empty');
  if (clean.length > 280) throw new ChatError(400, 'Message is too long (max 280 characters)');
  const wait = await limiter.check(`${user.id}:${matchId}`);
  if (wait) throw new ChatError(429, 'Slow down: max 5 messages per 10 seconds', { retryAfterMs: wait });
  const busy = await perAddress.check(address);
  if (busy) throw new ChatError(429, 'Too many messages from this network. Try again in a few seconds', { retryAfterMs: busy });
  const mod = await moderate(clean);
  if (!mod.allowed) {
    if (mod.held)
      throw new ChatError(503, "We couldn't check that message just now. Please send it again.", { held: true, retryAfterMs: 3000 });
    throw new ChatError(422, 'Message blocked by moderation', { reason: mod.reason });
  }
  const r = await q('INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1,$2,$3) RETURNING id, created_at', [
    matchId,
    user.id,
    clean,
  ]);
  chatChanged(matchId, r.rows[0].id);
  const msg = { id: r.rows[0].id, matchId, userId: user.id, name: user.name, text: clean, createdAt: r.rows[0].created_at };
  publish({ matchId, payload: { type: 'chat', message: msg } });
  return msg;
}

/**
 * The room as a fan finds it on opening the page: the last 50 messages of twelve hours, so talk about a match
 * long gone doesn't stand beside this one. Every message stays stored. Read once for everybody, until someone writes.
 */
const rooms = new Shared(5_000, async (matchId) => {
  const r = await q(
    `SELECT c.id, c.text, c.created_at, u.id AS user_id, u.name, u.role FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 AND c.created_at > now() - interval '12 hours' AND ($1 <> 'demo' OR ${realUser('u')}) ORDER BY c.id DESC LIMIT 50`,
    [matchId],
  );
  if (r.rowCount) noteNewest(matchId, r.rows[0].id);
  // Messages stored before a rule existed are checked again, so old abuse doesn't stay on show.
  return r.rows
    .reverse()
    .filter((m) => !blocklistHit(m.text))
    .map((m) => ({
      id: m.id,
      matchId,
      userId: m.user_id,
      name: shownName({ id: m.user_id, name: m.name, role: m.role }),
      text: m.text,
      createdAt: m.created_at,
    }));
});
export const recentChat = (matchId: string) => rooms.get(matchId);
/** Someone wrote, here or on another server. */
export const chatChanged = (matchId: string, id: number) => {
  rooms.forget(matchId);
  noteNewest(matchId, id);
};

/** The number of the newest message in a room, as far as this server knows (0: it hasn't seen any). */
const newest = new Map<string, number>();
const noteNewest = (matchId: string, id: number) => {
  newest.set(matchId, Math.max(newest.get(matchId) ?? 0, id));
};
export const newestChat = (matchId: string) => newest.get(matchId) ?? 0;
