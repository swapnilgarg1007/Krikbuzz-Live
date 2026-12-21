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

function send(c: Client, msg: any) {
  if (c.ws.readyState !== WebSocket.OPEN) return;
  if (msg.type === 'ball') {
    if (msg.seq <= c.lastSeq) return; // duplicate guard
    c.lastSeq = msg.seq;
  }
  c.ws.send(JSON.stringify(msg));
}

function deliver(matchId: string, payload: any) {
  const room = rooms.get(matchId);
  if (!room) return;
  for (const c of room) {
    if (c.catchingUp) c.buffer.push(payload);
    else send(c, payload);
  }
}

/** Fans following over HTTP (the polling fallback) in the last 15 s, per match. */
const httpSeen = new Map<string, number>();
export const noteHttpViewer = (matchId: string) => { httpSeen.set(matchId, Date.now()); };
export const recentHttpViewer = (matchId: string) => Date.now() - (httpSeen.get(matchId) ?? 0) < 15_000;

export function clientCount(matchId?: string) {
  if (matchId) return rooms.get(matchId)?.size ?? 0;
  let n = 0; for (const r of rooms.values()) n += r.size; return n;
}

export function attachHub(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/ws') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const matchId = url.searchParams.get('matchId') ?? 'demo';
    const sinceParam = url.searchParams.get('since');
    const match = await getMatch(matchId).catch(() => null);
    if (!match) { ws.send(JSON.stringify({ type: 'error', error: 'match not found' })); ws.close(4404, 'match not found'); return; }

    const since = sinceParam !== null && sinceParam !== '' && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : null;
    const c: Client = { ws, matchId, lastSeq: since ?? Number(match.last_seq), catchingUp: since !== null, buffer: [], alive: true };
    let room = rooms.get(matchId);
    if (!room) { room = new Set(); rooms.set(matchId, room); }
    room.add(c); // step 1: register before reading the DB

    ws.on('pong', () => { c.alive = true; });
    ws.on('close', () => { room!.delete(c); });
    ws.on('error', () => { room!.delete(c); });
    ws.on('message', (raw) => {
      // Clients may ping with {"type":"ping"} to measure latency.
      try { const m = JSON.parse(String(raw)); if (m.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: m.t })); } catch { /* ignore */ }
    });

    send(c, { type: 'hello', matchId, lastSeq: Number(match.last_seq), cycle: match.cycle });

    if (since !== null) {
      try {
        // step 2: memory window first, Postgres otherwise
        const cached = fromRing(matchId, since);
        const missed = cached ?? await getBallsSince(matchId, since);
        if (cached) replayStats.fromMemory++; else replayStats.fromDb++;
        // Chunks of 100, yielding between chunks and waiting while the socket's
        // send buffer is full, so a long catch-up can't stall or drop the socket.
        for (let i = 0; i < missed.length; i += 100) {
          if (ws.readyState !== ws.OPEN) return;
          for (const b of missed.slice(i, i + 100)) send(c, { ...b, type: 'ball', replay: true });
          while (ws.bufferedAmount > 1_000_000 && ws.readyState === ws.OPEN) await new Promise((r) => setTimeout(r, 20));
          await new Promise((r) => setImmediate(r));
        }
      } catch (e) {
        send(c, { type: 'error', error: 'replay failed' });
      }
      const buffered = c.buffer; // step 3
      c.buffer = [];
      c.catchingUp = false; // step 4
      for (const m of buffered.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) send(c, m);
      send(c, { type: 'synced', lastSeq: c.lastSeq });
    } else {
      send(c, { type: 'synced', lastSeq: c.lastSeq }); // nothing to replay: live straight away
    }
  });

  // Drop dead connections (mobile networks vanish without closing).
  const timer = setInterval(() => {
    for (const room of rooms.values()) for (const c of room) {
      if (!c.alive) { c.ws.terminate(); room.delete(c); continue; }
      c.alive = false; c.ws.ping();
    }
  }, 25_000); // under the ~55 s idle timeout of Render's proxy
  wss.on('close', () => clearInterval(timer));

  onEvent((ev) => { remember(ev.matchId, ev.payload); deliver(ev.matchId, ev.payload); });
  return wss;
}
