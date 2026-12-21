import { useEffect, useRef, useState } from 'react';

/** Accept a ball only if it is newer than the last one seen (dedupe + ordering guard). */
export const isNewBall = (lastSeq: number | null, seq: number) => lastSeq === null || seq > lastSeq;
/** Exponential backoff with a 10 s cap (jitter added by the caller). */
export const backoffMs = (attempt: number) => Math.min(10_000, 500 * 2 ** attempt);
/** The WebSocket URL a (re)connecting client uses. */
export const socketUrl = (proto: string, host: string, matchId: string, since: number) =>
  `${proto}://${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

export type ConnStatus = 'connecting' | 'live' | 'catching-up' | 'reconnecting' | 'offline';

/**
 * Live connection to /ws?matchId=..&since=..
 * - Remembers the last ball seq it has seen.
 * - On disconnect it reconnects with exponential backoff and sends `since`,
 *   so the server replays every missed ball, in order, before live ones.
 * - Drops duplicate / older balls by seq.
 */
export function useMatchSocket(matchId: string, initialSeq: number | null, onMessage: (m: any) => void) {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const lastSeq = useRef<number | null>(initialSeq);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => { if (initialSeq !== null && (lastSeq.current === null || initialSeq > lastSeq.current)) lastSeq.current = initialSeq; }, [initialSeq]);

  useEffect(() => {
    if (initialSeq === null) return; // wait until the initial state is loaded
    let ws: WebSocket | null = null;
    let attempt = 0;
    let closed = false;
    let timer: number | undefined;

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const since = lastSeq.current ?? 0;
      ws = new WebSocket(socketUrl(proto, location.host, matchId, since));
      setStatus(attempt === 0 ? 'connecting' : 'catching-up');
      ws.onopen = () => { attempt = 0; };
      ws.onmessage = (ev) => {
        let m: any;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'ball') {
          if (!isNewBall(lastSeq.current, m.seq)) return;
          lastSeq.current = m.seq;
        }
        if (m.type === 'synced') setStatus('live');
        handler.current(m);
      };
      ws.onclose = () => {
        if (closed) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = backoffMs(attempt++) + Math.random() * 300;
        timer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
    };

    const online = () => { if (ws && ws.readyState !== WebSocket.OPEN) { clearTimeout(timer); attempt = 0; connect(); } };
    window.addEventListener('online', online);
    connect();
    return () => { closed = true; clearTimeout(timer); window.removeEventListener('online', online); ws?.close(); };
  }, [matchId, initialSeq === null]);

  return status;
}
