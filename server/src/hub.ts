import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { onEvent } from './bus.js';
import { config } from './config.js';
import { admit, socketIp } from './http.js';
import { getBallsSince } from './services/balls.js';
import { chatChanged, newestChat } from './services/chat.js';
import { SlidingWindowLimiter } from './services/chat-limiter.js';
import { data } from './services/data-budget.js';
import { ballText, hear, knownMatch, peekMatch, viewMatch, type LiveMatch } from './services/live.js';
import { boardChanged } from './services/predictions.js';

/**
 * WebSocket hub: /ws?matchId=<id>&since=<seq>
 *
 * Reconnect replay without gaps or duplicates:
 *  1. Register the socket as "catching up" FIRST, so live balls that arrive
 *     while we look up the missed ones are buffered, not lost.
 *  2. Take every ball with seq > since, from the match in memory (services/live.ts) or, if
 *     one is missing there, from Postgres, and send them in order. Memory holds the last 5,000, more
 *     than three hours. A number from before that isn't a fan coming back but a newcomer (`since=0`): he
 *     gets this match and the one before it, and `firstSeq` in the hello says where that begins.
 *  3. Flush the buffer, skipping anything with seq <= last sent.
 *  4. Switch to live mode: balls are sent straight away.
 *
 * The same four steps run again if a live ball doesn't follow the last one this fan
 * got (another instance bowled some while this one took over, or a ball was stored but
 * its broadcast failed). So whoever is listening gets every ball, in order, once.
 */
interface Client {
  ws: WebSocket;
  address: string;
  matchId: string;
  lastSeq: number;
  catchingUp: boolean;
  buffer: any[];
  alive: boolean;
}

const rooms = new Map<string, Set<Client>>();
/** Where replays came from (shown to the admin). A reconnect storm should all be memory. */
export const replayStats = { fromMemory: 0, fromDb: 0 };

/** More than this waiting to be sent means the fan's connection can't keep up: drop it, they'll replay. */
const MAX_BACKLOG_BYTES = 4_000_000;

/** Says why, and hangs up a second later if the other side hasn't. */
function closeSocket(ws: WebSocket, code: number, reason: string) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.close(code, reason);
  setTimeout(() => ws.terminate(), 1_000).unref();
}

/** `json` and `bytes` are the message as text, for one that goes to many fans. */
function send(c: Client, msg: any, json = JSON.stringify(msg), bytes = Buffer.byteLength(json)) {
  if (c.ws.readyState !== WebSocket.OPEN) return;
  if (msg.type === 'ball') {
    if (msg.seq <= c.lastSeq) return; // duplicate guard
    c.lastSeq = msg.seq;
  }
  if (c.ws.bufferedAmount > MAX_BACKLOG_BYTES) {
    c.ws.terminate();
    return;
  }
  data.spend(c.address, bytes);
  if (data.wait(c.address)) {
    closeSocket(c.ws, 1013, 'too much data for one address, try again later');
    return;
  }
  c.ws.send(json);
}

const isGap = (c: Client, msg: any) => msg.type === 'ball' && msg.seq > c.lastSeq + 1;

/**
 * Some networks block WebSockets. The page then asks for new balls over HTTP once a second,
 * and everything else that a socket brings (chat, points, commentary, summaries) comes with
 * the reply: GET /balls?since=<last ball>&after=<last note>. Like balls, notes are numbered,
 * so none is missed or sent twice. Kept only while somebody follows the match that way.
 */
const notes = new Map<string, { from: number; list: { at: number; json: string }[] }>();
const KEEP_NOTES = 100; // some three minutes of a match
let lastNote = 0;
/** Numbered by the clock, so the number a page got from another server still means the same. */
const nextNote = () => (lastNote = Math.max(lastNote + 1, Date.now()));

function keepNote(matchId: string, json: string) {
  const kept = notes.get(matchId);
  if (!kept) return;
  if (!recentHttpViewer(matchId)) {
    notes.delete(matchId);
    return;
  }
  kept.list.push({ at: nextNote(), json });
  if (kept.list.length > KEEP_NOTES) kept.from = kept.list.shift()!.at;
}

/**
 * The fields to add to a polled reply. `again` means we can't tell what this page has missed
 * (it has just lost its socket, or was away too long), so it should read everything once more.
 */
export function notesAfter(matchId: string, after: number): string {
  let kept = notes.get(matchId);
  if (!kept) {
    kept = { from: nextNote(), list: [] };
    notes.set(matchId, kept);
  }
  const sure = after >= kept.from,
    fresh = sure ? kept.list.filter((n) => n.at > after) : [];
  return `"events":[${fresh.map((n) => n.json).join(',')}],"at":${kept.list.at(-1)?.at ?? kept.from}${sure ? '' : `,"again":true,"chat":${newestChat(matchId)}`}`;
}

function deliver(matchId: string, payload: any) {
  const room = rooms.get(matchId);
  if (!room?.size && !notes.has(matchId)) return;
  const json = JSON.stringify(payload),
    bytes = Buffer.byteLength(json); // serialised once, however many fans are watching
  if (payload.type !== 'ball') keepNote(matchId, json);
  for (const c of room ?? []) {
    if (c.catchingUp) c.buffer.push(payload);
    else if (isGap(c, payload)) {
      c.buffer.push(payload);
      catchUp(c);
    } else send(c, payload, json, bytes);
  }
}

/**
 * Steps 2 to 4: send everything after c.lastSeq in order, then go live. Closes the socket if it can't.
 * `have` is the match as the connecting fan was shown it. Without it a ball is known to be missing.
 */
async function catchUp(c: Client, have?: LiveMatch): Promise<'memory' | 'database' | null> {
  c.catchingUp = true;
  let from: 'memory' | 'database' = 'memory';
  try {
    for (let round = 0; ; round++) {
      // step 2: memory first, Postgres otherwise
      const cached = (round === 0 && have ? have : await knownMatch(c.matchId))?.since(c.lastSeq);
      if (!cached) from = 'database';
      const missed = cached ?? (await getBallsSince(c.matchId, c.lastSeq));
      // Chunks of 100, yielding between chunks and waiting while the socket's
      // send buffer is full, so a long catch-up can't stall or drop the socket.
      for (let i = 0; i < missed.length; i += 100) {
        if (c.ws.readyState !== WebSocket.OPEN) return null;
        for (const b of missed.slice(i, i + 100))
          send(c, { type: 'ball', seq: b.seq }, `{"type":"ball","replay":true,${ballText(b).slice(1)}`);
        while (c.ws.bufferedAmount > 1_000_000 && c.ws.readyState === WebSocket.OPEN) await new Promise((r) => setTimeout(r, 20));
        await new Promise((r) => setImmediate(r));
      }
      // step 3: what arrived meanwhile, already in publish order; send() skips balls the replay covered
      const buffered = c.buffer;
      c.buffer = [];
      const hole = buffered.findIndex((m) => {
        if (isGap(c, m)) return true;
        send(c, m);
        return false;
      });
      if (hole < 0) break;
      if (round === 3) throw new Error('a ball is still missing');
      c.buffer = buffered.slice(hole); // still a ball missing: read again
    }
    c.catchingUp = false; // step 4
    return from;
  } catch {
    // Never go live with a hole in the middle: close, and the client reconnects with the same `since`.
    send(c, { type: 'error', error: 'replay failed' });
    closeSocket(c.ws, 1011, 'replay failed');
    return null;
  }
}

/**
 * Close every fan's socket, for example before this server stops. They reconnect at
 * once with `since`, so they miss nothing. 1012 = "service restart".
 */
export function closeFans(code: number, reason: string) {
  for (const room of rooms.values()) for (const c of room) closeSocket(c.ws, code, reason);
}

/** Fans following over HTTP (the polling fallback) in the last 15 s, per match. */
const httpSeen = new Map<string, number>();
export const noteHttpViewer = (matchId: string) => {
  httpSeen.set(matchId, Date.now());
};
export const recentHttpViewer = (matchId: string) => Date.now() - (httpSeen.get(matchId) ?? 0) < 15_000;

export function clientCount(matchId?: string) {
  if (matchId) return rooms.get(matchId)?.size ?? 0;
  let n = 0;
  for (const r of rooms.values()) n += r.size;
  return n;
}

/** The request's match and `since`, or null if it isn't a valid /ws request. Never throws. */
export function parseWsUrl(raw: string | undefined): { matchId: string; since: number | null } | null {
  let url: URL;
  try {
    url = new URL(raw ?? '', 'http://x');
  } catch {
    return null;
  }
  if (url.pathname !== '/ws') return null;
  const s = url.searchParams.get('since');
  const n = s === null || s.trim() === '' ? NaN : Math.floor(Number(s));
  return { matchId: url.searchParams.get('matchId') || 'demo', since: Number.isSafeInteger(n) ? Math.max(0, n) : null };
}

/** Clients only ever send small pings, so anything bigger is refused. */
const MAX_FRAME_BYTES = 4096;
/** The page pings every 15 s. Each ping is answered, so a socket that sends more than this is closed. */
const MAX_MESSAGES = 20,
  MESSAGES_WINDOW_MS = 10_000;
/** What a handshake costs, roughly. */
const HANDSHAKE_BYTES = 300;

/** Open sockets per address: one script can't take them all (config.socketsPerAddress). */
const perAddress = new Map<string, number>();
/** More balls than this in one answer (or replay) is heavy: about half a megabyte. */
export const HEAVY_BALLS = 1000;
/** Heavy answers per address: plenty for a phone that slept for hours, no use for a flood. */
export const heavyReads = new SlidingWindowLimiter(20, 10_000);

/** Does memory hold every ball after this one? */
const isKept = (m: LiveMatch, since: number) => since >= m.oldest - 1;
/** A long way behind, but every ball is here: a fan who was away. */
const isLong = (m: LiveMatch, since: number | null) => since !== null && isKept(m, since) && m.lastSeq - since > HEAVY_BALLS;

export function attachHub(server: HttpServer, onFan: () => void = () => {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

  server.on('upgrade', (req, socket, head) => {
    // A client can vanish or send rubbish at any point of the handshake. An 'error'
    // event without a listener would end the whole process, so listen from the start.
    socket.on('error', () => socket.destroy());
    const target = parseWsUrl(req.url),
      address = socketIp(req),
      open = perAddress.get(address) ?? 0;
    const refuse = (status: string, error = '') => {
      const body = error && JSON.stringify({ error });
      socket.end(
        `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
      );
    };
    const answer = admit(address);
    if (answer === 'cut') return socket.destroy();
    data.spend(address, HANDSHAKE_BYTES);
    if (!target) return refuse('400 Bad Request');
    if (answer === 'no' || open >= config.socketsPerAddress) return refuse('429 Too Many Requests'); // the page polls instead
    const accept = () =>
      wss.handleUpgrade(req, socket, head, (ws) => {
        perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
        ws.on('close', () => {
          const n = perAddress.get(address)! - 1;
          if (n > 0) perAddress.set(address, n);
          else perAddress.delete(address);
        });
        // Same rule for the WebSocket itself: a bad frame can arrive straight after the
        // handshake, before the database has answered, so attach this before any await.
        ws.on('error', () => ws.terminate());
        connect(ws, target, address).catch((e) => {
          console.error('[ws] connection failed', e.message);
          closeSocket(ws, 1011, 'try again');
        });
      });
    // Refused here, before there is a socket: one that this side closes stays open on the other side for 20 more
    // seconds, because the proxy in front of the live site waits that long.
    if (peekMatch(target.matchId)) return accept();
    viewMatch(target.matchId)
      .then(
        (match) => (match ? accept() : refuse('404 Not Found', 'match not found')),
        () => refuse('503 Service Unavailable', 'try again'),
      )
      .catch(() => socket.destroy());
  });

  async function connect(ws: WebSocket, target: { matchId: string; since: number | null }, address: string) {
    const { matchId } = target;
    let heard = 0,
      since10s = Date.now();
    const notTooMuch = () => {
      if (Date.now() - since10s > MESSAGES_WINDOW_MS) {
        heard = 0;
        since10s = Date.now();
      }
      if (++heard <= MAX_MESSAGES) return true;
      closeSocket(ws, 1008, 'too many messages');
      return false;
    };
    ws.on('ping', notTooMuch); // a ping of the protocol itself, which the library answers
    ws.on('message', (raw) => {
      // Clients may ping with {"type":"ping","t":<their clock>} to measure latency. The reply
      // carries our clock too, so they can tell a slow network from a clock that is wrong.
      // Only a number comes back: whatever a stranger sends, we don't send it to him again.
      if (!notTooMuch() || ws.readyState !== WebSocket.OPEN) return;
      try {
        const m = JSON.parse(String(raw));
        if (m?.type !== 'ping') return;
        const pong = JSON.stringify({ type: 'pong', ...(typeof m.t === 'number' && { t: m.t }), now: Date.now() });
        data.spend(address, pong.length);
        ws.send(pong);
      } catch {
        /* ignore */
      }
    });

    let match = await viewMatch(matchId);
    // Someone away for an hour or more is sent hundreds of kilobytes. When many on one address come back like
    // that at once, the rest wait their turn: nobody is refused, and nobody goes live with a ball missing.
    while (match && isLong(match, target.since)) {
      const wait = heavyReads.check(address);
      if (!wait) break;
      await new Promise((r) => setTimeout(r, wait + 5));
      if (ws.readyState !== WebSocket.OPEN) return;
      match = await viewMatch(matchId);
    }
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', error: 'match not found' }));
      closeSocket(ws, 4404, 'match not found');
      return;
    }

    // A `since` from the future (an old tab after a database reset) would hide every
    // live ball from this fan, so it can't be past the newest ball.
    // Without `since`, start from the newest ball: one bowled while this function was
    // waiting for the database is then replayed too, instead of slipping through.
    // One from before our memory (`since=0`: the demo has weeks of balls) starts with the match before this one.
    // It is the same for everybody and small, so fifty of them at once are live within a second.
    const newest = match.lastSeq;
    const since = isKept(match, target.since ?? newest) ? Math.min(target.since ?? newest, newest) : match.recentFrom - 1;
    const c: Client = { ws, address, matchId, lastSeq: since, catchingUp: true, buffer: [], alive: true };
    let room = rooms.get(matchId);
    if (!room) {
      room = new Set();
      rooms.set(matchId, room);
    }
    room.add(c); // step 1: register before looking up the missed balls
    onFan(); // this instance has a fan to serve

    ws.on('pong', () => {
      c.alive = true;
    });
    ws.on('close', () => {
      rooms.get(matchId)?.delete(c);
    });

    send(c, { type: 'hello', matchId, lastSeq: newest, firstSeq: since + 1, cycle: match.cycle });

    const from = await catchUp(c, match);
    if (!from) return;
    if (target.since !== null) {
      if (from === 'memory') replayStats.fromMemory++;
      else replayStats.fromDb++;
    }
    // `chat` lets a page see that somebody wrote while it was opening.
    send(c, { type: 'synced', lastSeq: c.lastSeq, chat: newestChat(matchId) });
  }

  // Drop dead connections (mobile networks vanish without closing).
  const timer = setInterval(() => {
    for (const room of rooms.values())
      for (const c of room) {
        if (!c.alive) {
          c.ws.terminate();
          room.delete(c);
          continue;
        }
        c.alive = false;
        c.ws.ping();
      }
  }, 25_000); // under the ~55 s idle timeout of Render's proxy
  timer.unref();
  wss.on('close', () => clearInterval(timer));

  // Tell fans how many are watching, when that changes. Small and rare, so no request per ball is needed.
  const shown = new Map<string, number>();
  const viewers = setInterval(() => {
    for (const [matchId, room] of rooms) {
      if (!room.size) {
        rooms.delete(matchId);
        shown.delete(matchId);
        continue;
      }
      if (shown.get(matchId) === room.size) continue;
      shown.set(matchId, room.size);
      deliver(matchId, { type: 'viewers', viewers: room.size });
    }
  }, 5_000);
  viewers.unref();
  wss.on('close', () => clearInterval(viewers));

  onEvent(({ matchId, payload }) => {
    // Keep what we hold in memory right first: a server that didn't store this hears it here.
    hear(matchId, payload);
    if (payload.type === 'chat') chatChanged(matchId, (payload.message as { id: number }).id);
    if (payload.type === 'over_scored' || payload.type === 'leaderboard') boardChanged(matchId);
    deliver(matchId, payload);
  });
  return wss;
}
