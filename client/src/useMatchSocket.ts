import { useEffect, useRef, useState } from 'react';

/** Accept a ball only if it is newer than the last one seen (dedupe + ordering guard). */
export const isNewBall = (lastSeq: number | null, seq: number) => lastSeq === null || seq > lastSeq;
/** Exponential backoff with a 10 s cap (jitter added by the caller). */
export const backoffMs = (attempt: number) => Math.min(10_000, 500 * 2 ** attempt);
/** The WebSocket URL a (re)connecting client uses. */
export const socketUrl = (proto: string, host: string, matchId: string, since: number) =>
  `${proto}://${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

export type ConnStatus = 'connecting' | 'live' | 'catching-up' | 'reconnecting' | 'offline';

export interface SocketMeta {
  status: ConnStatus;
  latencyMs: number | null;
  lastSeq: number | null;
}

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
        if (m.type === 'ball') {
          if (!isNewBall(lastSeq.current, m.seq)) return;
          lastSeq.current = m.seq;
          setTrackedSeq(m.seq);
        }
        if (m.type === 'synced') setStatus('live');
        handler.current(m);
      };
      ws.onclose = () => {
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

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    connect();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      ws?.close();
    };
  }, [matchId, initialSeq === null]);

  return { status, latencyMs, lastSeq: trackedSeq };
}

export function useMatchSocket(
  matchId: string,
  initialSeq: number | null,
  onMessage: (m: any) => void,
): ConnStatus {
  return useMatchSocketMeta(matchId, initialSeq, onMessage).status;
}
