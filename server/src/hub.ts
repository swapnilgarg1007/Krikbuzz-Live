import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { onEvent } from './bus.js';
import { getBallsSince, getMatch } from './services/balls.js';

/**
 * WebSocket hub: /ws?matchId=<id>&since=<seq>
 *
 * Reconnect replay without gaps or duplicates:
 *  1. Register the socket as "catching up" FIRST, so live balls that arrive
 *     while we read the DB are buffered, not lost.
 *  2. Read every ball with seq > since from Postgres and send them in order.
 *  3. Flush the buffer, skipping anything with seq <= last sent.
 *  4. Switch to live mode: balls are sent straight away.
 *
 * The same four steps run again if a live ball doesn't follow the last one this fan
 * got (another instance bowled some while this one took over, or a ball was stored but
 * its broadcast failed). So whoever is listening gets every ball, in order, once.
 */
interface Client { ws: WebSocket; matchId: string; lastSeq: number; catchingUp: boolean; buffer: any[]; alive: boolean }

const rooms = new Map<string, Set<Client>>();

/**
 * Replay cache: the last RING_SIZE balls per match, in seq order, kept in
 * memory from the live stream. A reconnecting fan whose `since` is inside the
 * window is served from memory, so a reconnect storm (network blip, deploy)
 * doesn't turn into one DB query per fan. Falls back to Postgres if the
 * window doesn't cover `since` or has a gap.
 */
const RING_SIZE = 500;
const rings = new Map<string, any[]>();
export const replayStats = { fromMemory: 0, fromDb: 0 };

function remember(matchId: string, payload: any) {
  if (payload.type === 'commentary') {
    const ring = rings.get(matchId);
    const hit = ring?.find((b) => b.seq === payload.seq);
    if (hit) { hit.commentary = payload.text; hit.commentarySource = payload.source; }
    return;
  }
  if (payload.type !== 'ball') return;
  let ring = rings.get(matchId);
  if (!ring) { ring = []; rings.set(matchId, ring); }
  const last = ring[ring.length - 1];
  if (last && payload.seq <= last.seq) return; // already here
  if (last && payload.seq !== last.seq + 1) ring.length = 0; // gap: restart window
  ring.push(payload);
  if (ring.length > RING_SIZE) ring.shift();
}

/** Balls with seq > since from memory, or null if the window can't serve it. */
export function fromRing(matchId: string, since: number): any[] | null {
  const ring = rings.get(matchId);
  if (!ring || !ring.length) return null;
  const first = ring[0].seq;
  if (since < first - 1) return null;
  return ring.slice(Math.max(0, since - first + 1));
}

/** More than this waiting to be sent means the fan's connection can't keep up: drop it, they'll replay. */
const MAX_BACKLOG_BYTES = 4_000_000;

function send(c: Client, msg: any, json?: string) {
  if (c.ws.readyState !== WebSocket.OPEN) return;
  if (msg.type === 'ball') {
    if (msg.seq <= c.lastSeq) return; // duplicate guard
    c.lastSeq = msg.seq;
  }
  if (c.ws.bufferedAmount > MAX_BACKLOG_BYTES) { c.ws.terminate(); return; }
  c.ws.send(json ?? JSON.stringify(msg));
}

const isGap = (c: Client, msg: any) => msg.type === 'ball' && msg.seq > c.lastSeq + 1;

function deliver(matchId: string, payload: any) {
  const room = rooms.get(matchId);
  if (!room?.size) return;
  const json = JSON.stringify(payload); // serialised once, however many fans are watching
  for (const c of room) {
    if (c.catchingUp) c.buffer.push(payload);
    else if (isGap(c, payload)) { c.buffer.push(payload); catchUp(c); }
    else send(c, payload, json);
  }
}

/** Steps 2 to 4: send everything after c.lastSeq in order, then go live. Closes the socket if it can't. */
async function catchUp(c: Client): Promise<'memory' | 'database' | null> {
  c.catchingUp = true;
  let from: 'memory' | 'database' = 'memory';
  try {
    for (let round = 0; ; round++) {
      // step 2: memory window first, Postgres otherwise
      const cached = fromRing(c.matchId, c.lastSeq);
      if (!cached) from = 'database';
      const missed = cached ?? await getBallsSince(c.matchId, c.lastSeq);
      // Chunks of 100, yielding between chunks and waiting while the socket's
      // send buffer is full, so a long catch-up can't stall or drop the socket.
      for (let i = 0; i < missed.length; i += 100) {
        if (c.ws.readyState !== WebSocket.OPEN) return null;
        for (const b of missed.slice(i, i + 100)) send(c, { ...b, type: 'ball', replay: true });
        while (c.ws.bufferedAmount > 1_000_000 && c.ws.readyState === WebSocket.OPEN) await new Promise((r) => setTimeout(r, 20));
        await new Promise((r) => setImmediate(r));
      }
      // step 3: what arrived meanwhile, already in publish order; send() skips balls the replay covered
      const buffered = c.buffer;
      c.buffer = [];
      const hole = round < 3 ? buffered.findIndex((m) => { if (isGap(c, m)) return true; send(c, m); return false; }) : (buffered.forEach((m) => send(c, m)), -1);
      if (hole < 0) break;
      c.buffer = buffered.slice(hole); // still a ball missing: read again
    }
    c.catchingUp = false; // step 4
    return from;
  } catch {
    // Never go live with a hole in the middle: close, and the client reconnects with the same `since`.
    send(c, { type: 'error', error: 'replay failed' });
    c.ws.close(1011, 'replay failed');
    return null;
  }
}

/**
 * Close every fan's socket, for example before this server stops. They reconnect at
 * once with `since`, so they miss nothing. 1012 = "service restart".
 */
export function closeFans(code: number, reason: string) {
  for (const room of rooms.values()) for (const c of room) c.ws.close(code, reason);
}

/** Fans following over HTTP (the polling fallback) in the last 15 s, per match. */
const httpSeen = new Map<string, number>();
export const noteHttpViewer = (matchId: string) => { httpSeen.set(matchId, Date.now()); };
export const recentHttpViewer = (matchId: string) => Date.now() - (httpSeen.get(matchId) ?? 0) < 15_000;

export function clientCount(matchId?: string) {
  if (matchId) return rooms.get(matchId)?.size ?? 0;
  let n = 0; for (const r of rooms.values()) n += r.size; return n;
}

/** The request's match and `since`, or null if it isn't a valid /ws request. Never throws. */
export function parseWsUrl(raw: string | undefined): { matchId: string; since: number | null } | null {
  let url: URL;
  try { url = new URL(raw ?? '', 'http://x'); } catch { return null; }
  if (url.pathname !== '/ws') return null;
  const s = url.searchParams.get('since');
  const n = s === null || s.trim() === '' ? NaN : Math.floor(Number(s));
  return { matchId: url.searchParams.get('matchId') || 'demo', since: Number.isSafeInteger(n) ? Math.max(0, n) : null };
}

/** Clients only ever send small pings, so anything bigger is refused. */
const MAX_FRAME_BYTES = 4096;

export function attachHub(server: HttpServer, onFan: () => void = () => {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

  server.on('upgrade', (req, socket, head) => {
    // A client can vanish or send rubbish at any point of the handshake. An 'error'
    // event without a listener would end the whole process, so listen from the start.
    socket.on('error', () => socket.destroy());
    const target = parseWsUrl(req.url);
    if (!target) { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // Same rule for the WebSocket itself: a bad frame can arrive straight after the
      // handshake, before the database has answered, so attach this before any await.
      ws.on('error', () => ws.terminate());
      connect(ws, target).catch((e) => { console.error('[ws] connection failed', e.message); ws.terminate(); });
    });
  });

  async function connect(ws: WebSocket, target: { matchId: string; since: number | null }) {
    const { matchId } = target;
    const match = await getMatch(matchId).catch(() => null);
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!match) { ws.send(JSON.stringify({ type: 'error', error: 'match not found' })); ws.close(4404, 'match not found'); return; }

    // A `since` from the future (an old tab after a database reset) would hide every
    // live ball from this fan, so it can't be past the newest ball.
    // Without `since`, start from the newest ball: one bowled while this function was
    // waiting for the database is then replayed too, instead of slipping through.
    const newest = Number(match.last_seq);
    const since = Math.min(target.since ?? newest, newest);
    const c: Client = { ws, matchId, lastSeq: since, catchingUp: true, buffer: [], alive: true };
    let room = rooms.get(matchId);
    if (!room) { room = new Set(); rooms.set(matchId, room); }
    room.add(c); // step 1: register before reading the DB
    onFan(); // this instance has a fan to serve

    ws.on('pong', () => { c.alive = true; });
    ws.on('close', () => { rooms.get(matchId)?.delete(c); });
    ws.on('message', (raw) => {
      // Clients may ping with {"type":"ping","t":<their clock>} to measure latency. The reply
      // carries our clock too, so they can tell a slow network from a clock that is wrong.
      try { const m = JSON.parse(String(raw)); if (m?.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: m.t, now: Date.now() })); } catch { /* ignore */ }
    });

    send(c, { type: 'hello', matchId, lastSeq: newest, cycle: match.cycle });

    const from = await catchUp(c);
    if (!from) return;
    if (target.since !== null) { if (from === 'memory') replayStats.fromMemory++; else replayStats.fromDb++; }
    send(c, { type: 'synced', lastSeq: c.lastSeq });
  }

  // Drop dead connections (mobile networks vanish without closing).
  const timer = setInterval(() => {
    for (const room of rooms.values()) for (const c of room) {
      if (!c.alive) { c.ws.terminate(); room.delete(c); continue; }
      c.alive = false; c.ws.ping();
    }
  }, 25_000); // under the ~55 s idle timeout of Render's proxy
  timer.unref();
  wss.on('close', () => clearInterval(timer));

  // Tell fans how many are watching, when that changes. Small and rare, so no request per ball is needed.
  const shown = new Map<string, number>();
  const viewers = setInterval(() => {
    for (const [matchId, room] of rooms) {
      if (!room.size) { rooms.delete(matchId); shown.delete(matchId); continue; }
      if (shown.get(matchId) === room.size) continue;
      shown.set(matchId, room.size);
      deliver(matchId, { type: 'viewers', viewers: room.size });
    }
  }, 5_000);
  viewers.unref();
  wss.on('close', () => clearInterval(viewers));

  onEvent((ev) => { remember(ev.matchId, ev.payload); deliver(ev.matchId, ev.payload); });
  return wss;
}
