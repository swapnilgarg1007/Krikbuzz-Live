import { useCallback, useEffect, useRef, useState } from 'react';

/** Accept a ball only if it is newer than the last one seen (dedupe + ordering guard). */
export const isNewBall = (lastSeq: number | null, seq: number) => lastSeq === null || seq > lastSeq;
/** Exponential backoff with a 10 s cap (jitter added by the caller). */
export const backoffMs = (attempt: number) => Math.min(15_000, 1000 * 2 ** attempt);
/** The WebSocket URL a (re)connecting client uses. */
export const socketUrl = (proto: string, host: string, matchId: string, since: number) =>
  `${proto}://${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

export type ConnStatus = 'connecting' | 'live' | 'polling' | 'catching-up' | 'reconnecting' | 'offline';

/** If no ball has come over the socket for this long, fetch balls over HTTP instead. */
export const STALE_MS = 8_000;
export const POLL_MS = 1_000; // only runs while the socket is down or quiet

export interface SocketMeta {
  status: ConnStatus;
  latencyMs: number | null;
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
 * - Remembers the last ball seq it has seen.
 * - On disconnect it reconnects with exponential backoff and sends `since`,
 *   so the server replays every missed ball, in order, before live ones.
 * - Drops duplicate / older balls by seq.
 * - Optionally measures round-trip latency via the server's ping/pong protocol.
 */
export function useMatchSocketMeta(
  matchId: string,
  initialSeq: number | null,
  onMessage: (m: any) => void,
): SocketMeta {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [trackedSeq, setTrackedSeq] = useState<number | null>(initialSeq);
  const [lastUpdateAt, setLastUpdateState] = useState(() => Date.now());
  const lastUpdateRef = useRef(Date.now());
  const setLastUpdateAt = (t: number) => { lastUpdateRef.current = t; setLastUpdateState(t); };
  const retryRef = useRef<() => void>(() => {});
  const lastSeq = useRef<number | null>(initialSeq);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (initialSeq !== null && (lastSeq.current === null || initialSeq > lastSeq.current)) {
      lastSeq.current = initialSeq;
      setTrackedSeq(initialSeq);
    }
  }, [initialSeq]);

  useEffect(() => {
    if (initialSeq === null) return;
    let ws: WebSocket | null = null;
    let attempt = 0;
    let closed = false;
    let retryTimer: number | undefined;
    let pingTimer: number | undefined;
    let pollTimer: number | undefined;
    let synced = false;
    let lastBallAt = Date.now();
    let polling = false;
    const commentaryDone = new Set<number>(); // seqs whose commentary this poller already delivered
    const awaiting = new Set<number>();       // seqs seen without commentary yet (rechecked until filled)

    // Fallback: when the socket is down or has gone quiet, poll /balls?since=
    // so the score keeps moving. Polled balls go through the same handler and
    // the same seq de-duplication as socket balls.
    const poll = async (force = false) => {
      const healthy = ws?.readyState === WebSocket.OPEN && synced && Date.now() - lastBallAt < STALE_MS;
      if ((healthy && !force) || polling || closed) return;
      polling = true;
      try {
        // Re-read the last 12 balls too: commentary is written a second or two
        // after its ball, so a polling fan picks it up on a later poll.
        // ...and back to the oldest ball still waiting for its line (bounded), so a
        // throttled background tab doesn't leave older balls stuck on "awaiting".
        const last = lastSeq.current ?? 0;
        const oldestWaiting = awaiting.size ? Math.min(...awaiting) - 1 : last;
        const since = Math.max(0, Math.min(last - 12, oldestWaiting), last - 300);
        const r = await fetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
        if (!r.ok) throw new Error(String(r.status));
        const { balls = [] } = await r.json();
        for (const b of balls) {
          if (isNewBall(lastSeq.current, b.seq)) {
            lastSeq.current = b.seq;
            setTrackedSeq(b.seq);
            handler.current({ ...b, type: 'ball', polled: true });
          }
          if (!b.commentary && b.seq > last - 300) awaiting.add(b.seq);
          if (b.commentary && !commentaryDone.has(b.seq)) {
            commentaryDone.add(b.seq);
            awaiting.delete(b.seq);
            handler.current({ type: 'commentary', matchId, seq: b.seq, text: b.commentary, source: b.commentarySource ?? null });
          }
        }
        if (commentaryDone.size > 500) commentaryDone.clear();
        setLastUpdateAt(Date.now());
        if (!closed && !(ws?.readyState === WebSocket.OPEN && synced && Date.now() - lastBallAt < STALE_MS)) setStatus('polling');
      } catch {
        if (!closed) setStatus(navigator.onLine ? 'reconnecting' : 'offline');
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
      const since = lastSeq.current ?? 0;
      ws = new WebSocket(socketUrl(proto, location.host, matchId, since));
      setStatus(attempt === 0 ? 'connecting' : 'catching-up');
      ws.onopen = () => {
        attempt = 0;
        sendPing();
        clearInterval(pingTimer);
        pingTimer = window.setInterval(sendPing, 15_000);
      };
      ws.onmessage = (ev) => {
        let m: any;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'pong' && typeof m.t === 'number') {
          setLatencyMs(Math.max(1, Date.now() - m.t));
          return;
        }
        if (m.type === 'commentary') { commentaryDone.add(m.seq); awaiting.delete(m.seq); }
        if (m.type === 'ball') {
          if (!m.commentary) awaiting.add(m.seq);
          lastBallAt = Date.now();
          setLastUpdateAt(lastBallAt);
          if (synced) setStatus('live');
          if (!isNewBall(lastSeq.current, m.seq)) return;
          lastSeq.current = m.seq;
          setTrackedSeq(m.seq);
        }
        if (m.type === 'synced') { synced = true; lastBallAt = Date.now(); setStatus('live'); }
        handler.current(m);
      };
      ws.onclose = (ev) => {
        // 1006 = network/proxy drop, 1011 = server error, 4404 = unknown match.
        console.info(`[ws] closed code=${ev.code}${ev.reason ? ` reason=${ev.reason}` : ''}; polling until it reconnects`);
        synced = false;
        poll(true);
        clearInterval(pingTimer);
        if (closed) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = backoffMs(attempt++) + Math.random() * 300;
        retryTimer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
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
  return { status, latencyMs, lastSeq: trackedSeq, lastUpdateAt, retry };
}

export function useMatchSocket(
  matchId: string,
  initialSeq: number | null,
  onMessage: (m: any) => void,
): ConnStatus {
  return useMatchSocketMeta(matchId, initialSeq, onMessage).status;
}
