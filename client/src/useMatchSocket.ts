import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Which balls this fan already has. `last` is the end of the unbroken run of balls
 * received, and it's what a reconnect or a poll sends as `since`. It only moves
 * when balls actually arrive, never because the server said a newer one exists:
 * jumping ahead would mean the balls in between are never asked for.
 */
export class SeqTracker {
  private ahead = new Set<number>(); // received, but with a gap before them
  last: number;
  constructor(last: number) { this.last = last; }
  /** True if this ball is new. */
  accept(seq: number): boolean {
    if (seq <= this.last || this.ahead.has(seq)) return false;
    this.ahead.add(seq);
    this.close();
    return true;
  }
  /** The server has sent everything up to `seq` (end of a replay, or a full poll reply). */
  completeTo(seq: number) {
    if (seq > this.last) this.last = seq;
    for (const s of this.ahead) if (s <= this.last) this.ahead.delete(s);
    this.close();
  }
  get hasGap() { return this.ahead.size > 0; }
  /** The newest ball received, gap or not. */
  get newest() { return this.ahead.size ? Math.max(...this.ahead) : this.last; }
  private close() { while (this.ahead.delete(this.last + 1)) this.last += 1; }
}

/** Exponential backoff with a 15 s cap (jitter added by the caller). */
export const backoffMs = (attempt: number) => Math.min(15_000, 1000 * 2 ** attempt);
/** The WebSocket URL a (re)connecting client uses. */
export const socketUrl = (proto: string, host: string, matchId: string, since: number) =>
  `${proto}://${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

export type ConnStatus = 'connecting' | 'live' | 'polling' | 'catching-up' | 'reconnecting' | 'offline';

/** If no ball has come over the socket for this long, fetch balls over HTTP instead. */
export const STALE_MS = 8_000;
export const POLL_MS = 1_000; // only runs while the socket is down or quiet, or a ball is missing
export const POLL_TIMEOUT_MS = 10_000;

export interface SocketMeta {
  status: ConnStatus;
  latencyMs: number | null;
  /** This device's clock minus the server's, from the pong with the shortest round trip. */
  clockAheadMs: number;
  lastSeq: number | null;
  /** When the last ball (socket or poll) or successful poll arrived. */
  lastUpdateAt: number;
  /** Reconnect now (used by the Retry button). */
  retry: () => void;
}

/** With no update for this long, the badge says Offline instead of Live. */
export const OFFLINE_MS = 15_000;

/**
 * Live connection to /ws?matchId=..&since=..
 * - Tracks the unbroken run of balls received (SeqTracker), so `since` never skips one.
 * - On disconnect it reconnects with exponential backoff and sends `since`,
 *   so the server replays every missed ball, in order, before live ones.
 * - Drops duplicate / older balls by seq.
 * - Optionally measures round-trip latency via the server's ping/pong protocol.
 */
export function useMatchSocketMeta(
  matchId: string,
  initialSeq: number | null,
  onMessage: (m: any) => void,
  /** The page opened from the copy saved for offline use: when that copy was saved. */
  savedAt?: number,
): SocketMeta {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [trackedSeq, setTrackedSeq] = useState<number | null>(initialSeq);
  const [lastUpdateAt, setLastUpdateState] = useState(() => Date.now());
  const lastUpdateRef = useRef(Date.now());
  const setLastUpdateAt = (t: number) => { lastUpdateRef.current = t; setLastUpdateState(t); };
  const [clockAheadMs, setClockAhead] = useState(0);
  const retryRef = useRef<() => void>(() => {});
  const tracker = useRef<SeqTracker | null>(null);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    // `initialSeq` is only the starting point: the last ball of the history the page
    // loaded. Later values (it grows with every state refresh) are ignored on purpose.
    if (initialSeq === null) return;
    if (savedAt) { setLastUpdateAt(savedAt); setStatus('offline'); }
    const seen = tracker.current ?? (tracker.current = new SeqTracker(initialSeq));
    setTrackedSeq(seen.newest);
    let ws: WebSocket | null = null;
    let attempt = 0;
    let closed = false;
    let retryTimer: number | undefined;
    let pingTimer: number | undefined;
    let pollTimer: number | undefined;
    let synced = false;
    let before = !!savedAt; // has this page something older on it than what comes next?
    let bestTrip = Infinity;
    let lastBallAt = Date.now();
    let polling = false;
    const commentaryDone = new Set<number>(); // seqs whose commentary this poller already delivered
    const awaiting = new Set<number>();       // seqs seen without commentary yet (rechecked until filled)

    /** Badge while disconnected: Offline once there's no network, or no update for a while. */
    const downStatus = (): ConnStatus => (!navigator.onLine || Date.now() - lastUpdateRef.current > OFFLINE_MS ? 'offline' : 'reconnecting');

    // Fallback: when the socket is down or has gone quiet, poll /balls?since=
    // so the score keeps moving. Polled balls go through the same handler and
    // the same seq de-duplication as socket balls.
    const poll = async (force = false) => {
      const healthy = ws?.readyState === WebSocket.OPEN && synced && Date.now() - lastBallAt < STALE_MS;
      if ((healthy && !force && !seen.hasGap) || polling || closed) return;
      polling = true;
      try {
        // Re-read the last 12 balls too: commentary is written a second or two
        // after its ball, so a polling fan picks it up on a later poll.
        // ...and back to the oldest ball still waiting for its line (bounded), so a
        // throttled background tab doesn't leave older balls stuck on "awaiting".
        const last = seen.last;
        const oldestWaiting = awaiting.size ? Math.min(...awaiting) - 1 : last;
        const since = Math.max(0, Math.min(last - 12, oldestWaiting), last - 300);
        const r = await fetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`, { signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
        // An offline copy from the service worker isn't an update: don't call it live.
        if (!r.ok || r.headers.get('x-kb-offline')) throw new Error(`HTTP ${r.status}`);
        const { balls = [] } = await r.json();
        for (const b of balls) {
          if (seen.accept(b.seq)) {
            setTrackedSeq(seen.newest);
            handler.current({ ...b, type: 'ball', polled: true });
          }
          if (!b.commentary && b.seq > last - 300) awaiting.add(b.seq);
          if (b.commentary && !commentaryDone.has(b.seq)) {
            commentaryDone.add(b.seq);
            awaiting.delete(b.seq);
            handler.current({ type: 'commentary', matchId, seq: b.seq, text: b.commentary, source: b.commentarySource ?? null });
          }
        }
        // The reply holds every stored ball after `since`, so there's no gap up to its last one.
        if (balls.length) seen.completeTo(balls[balls.length - 1].seq);
        if (commentaryDone.size > 500) commentaryDone.clear();
        setLastUpdateAt(Date.now());
        if (!closed && !(ws?.readyState === WebSocket.OPEN && synced && Date.now() - lastBallAt < STALE_MS)) setStatus('polling');
      } catch {
        if (!closed) setStatus(downStatus());
      } finally {
        polling = false;
      }
    };
    pollTimer = window.setInterval(() => {
      poll();
      // Nothing at all for a while: say so honestly instead of claiming Live.
      if (Date.now() - lastUpdateRef.current > OFFLINE_MS) setStatus('offline');
    }, POLL_MS);

    const sendPing = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: 'ping', t: Date.now() })); } catch { /* ignore */ }
      }
    };

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const since = seen.last;
      const old = ws;
      const mine = ws = new WebSocket(socketUrl(proto, location.host, matchId, since));
      old?.close(); // never two sockets at once
      // While nothing gets through, the badge stays on Offline instead of flickering on every retry.
      if (downStatus() !== 'offline') setStatus(attempt === 0 ? 'connecting' : 'catching-up');
      ws.onopen = () => {
        attempt = 0;
        sendPing();
        clearInterval(pingTimer);
        pingTimer = window.setInterval(sendPing, 15_000);
      };
      ws.onmessage = (ev) => {
        if (closed || ws !== mine) return; // a socket we've already replaced
        let m: any;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'pong' && typeof m.t === 'number') {
          const trip = Math.max(1, Date.now() - m.t);
          setLatencyMs(trip);
          // The server read its clock about half way through the trip.
          if (typeof m.now === 'number' && trip <= bestTrip) { bestTrip = trip; setClockAhead(Math.round(m.t + trip / 2 - m.now)); }
          return;
        }
        if (m.type === 'commentary') { commentaryDone.add(m.seq); awaiting.delete(m.seq); }
        if (m.type === 'ball') {
          if (!m.commentary) awaiting.add(m.seq);
          lastBallAt = Date.now();
          setLastUpdateAt(lastBallAt);
          if (synced) setStatus('live');
          if (!seen.accept(m.seq)) return;
          setTrackedSeq(seen.newest);
        }
        if (m.type === 'synced') { if (typeof m.lastSeq === 'number') seen.completeTo(m.lastSeq); synced = true; lastBallAt = Date.now(); setLastUpdateAt(lastBallAt); setStatus('live'); m.again = before; before = true; }
        handler.current(m);
      };
      ws.onclose = (ev) => {
        if (ws !== mine) return;
        // 1006 = network/proxy drop, 1011 = server error, 4404 = unknown match.
        console.info(`[ws] closed code=${ev.code}${ev.reason ? ` reason=${ev.reason}` : ''}; polling until it reconnects`);
        synced = false;
        poll(true);
        clearInterval(pingTimer);
        if (closed) return;
        setStatus(downStatus());
        // 1012: this server is being replaced and its successor is already up, so go straight there.
        const delay = ev.code === 1012 && attempt === 0 ? 100 + Math.random() * 900 : backoffMs(attempt) + Math.random() * 300;
        attempt++;
        retryTimer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => mine.close();
    };

    const onOnline = () => {
      if (ws && ws.readyState !== WebSocket.OPEN) {
        clearTimeout(retryTimer);
        attempt = 0;
        connect();
      }
    };
    const onOffline = () => setStatus('offline');
    // Phones pause background tabs: catch up the moment the fan comes back.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      poll(true);
      onOnline();
    };
    retryRef.current = () => { poll(true); clearTimeout(retryTimer); attempt = 0; ws?.close(); if (!ws || ws.readyState === WebSocket.CLOSED) connect(); };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    connect();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      ws?.close();
    };
  }, [matchId, initialSeq === null]);

  const retry = useCallback(() => retryRef.current(), []);
  return { status, latencyMs, clockAheadMs, lastSeq: trackedSeq, lastUpdateAt, retry };
}
