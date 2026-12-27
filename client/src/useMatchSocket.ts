import { useCallback, useEffect, useRef, useState } from 'react';
import { useLatest } from './hooks/useLatest';
import type { Ball, ServerMessage } from './cricket';

/**
 * Which balls this fan already has. `last` is the end of the unbroken run of balls
 * received, and it's what a reconnect or a poll sends as `since`. It only moves
 * when balls actually arrive, never because the server said a newer one exists:
 * jumping ahead would mean the balls in between are never asked for.
 */
export class SeqTracker {
  private ahead = new Set<number>(); // received, but with a gap before them
  last: number;
  constructor(last: number) {
    this.last = last;
  }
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
  get hasGap() {
    return this.ahead.size > 0;
  }
  /** The newest ball received, gap or not. */
  get newest() {
    return this.ahead.size ? Math.max(...this.ahead) : this.last;
  }
  private close() {
    while (this.ahead.delete(this.last + 1)) this.last += 1;
  }
}

/** Exponential backoff with a 15 s cap (jitter added by the caller). */
export const backoffMs = (attempt: number) => Math.min(15_000, 1000 * 2 ** attempt);
/** The WebSocket URL a (re)connecting client uses. Without `since` it starts at the newest ball. */
export const socketUrl = (proto: string, host: string, matchId: string, since: number | null) =>
  `${proto}://${host}/ws?matchId=${encodeURIComponent(matchId)}${since === null ? '' : `&since=${since}`}`;

export type ConnStatus = 'connecting' | 'live' | 'polling' | 'catching-up' | 'reconnecting' | 'offline' | 'paused';

const TOUCHES = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/** If no ball has come over the socket for this long, fetch balls over HTTP instead. */
export const STALE_MS = 8_000;
export const POLL_MS = 1_000; // only runs while the socket is down or quiet, or a ball is missing
export const POLL_TIMEOUT_MS = 10_000;

/**
 * A tab nobody looks at stops its updates: after this long in the background, or this long
 * open without a touch, a key or a mouse move. It costs the server a message and an AI line
 * for every ball, and the free host suspends the site when a month's traffic is used up.
 * The moment the fan is back, the page reconnects and gets every ball it missed.
 */
export const HIDDEN_REST_MS = 5 * 60_000;
export const UNTOUCHED_REST_MS = 3 * 60 * 60_000; // it may be on a screen on the wall
export const shouldRest = (o: { hiddenMs: number; untouchedMs: number }) =>
  o.hiddenMs >= HIDDEN_REST_MS || o.untouchedMs >= UNTOUCHED_REST_MS;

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
/** Updates this recent count as arriving (two balls' worth, or a few slow polls). */
export const FRESH_MS = 6_000;
/** After hearing nothing for this long, the balls that then come in at once are ones the fan missed. */
export const AWAY_MS = 10_000;
/**
 * After a break this long (some 700 balls, more than the page keeps) nobody reads what was missed.
 * The page starts at the newest ball and reads the match again: 40 KB, not a megabyte or two.
 */
export const LONG_AWAY_MS = 30 * 60_000;

/**
 * The badge while the socket is down. If updates still come in once a second it's 'polling',
 * which a fan sees as Live: on a network that blocks live connections it stays that way
 * through every retry. It changes only when updates really stop.
 */
export function downStatus(o: { online: boolean; quietMs: number; updated: boolean; attempt: number }): ConnStatus {
  if (!o.online || o.quietMs > OFFLINE_MS) return 'offline';
  if (o.updated && o.quietMs < FRESH_MS) return 'polling';
  return o.attempt === 0 || !o.updated ? 'connecting' : 'reconnecting'; // nothing has come yet: there is no "re" about it
}

/**
 * Live connection to /ws?matchId=..&since=..
 * - Tracks the unbroken run of balls received (SeqTracker), so `since` never skips one.
 * - On disconnect it reconnects with exponential backoff and sends `since`,
 *   so the server replays every missed ball, in order, before live ones.
 * - Drops duplicate / older balls by seq.
 * - After a break, sends one { type: 'missed', balls } with all the balls bowled during it.
 * - Measures the round trip with the server's ping/pong protocol.
 */
export function useMatchSocketMeta(
  matchId: string,
  initialSeq: number | null,
  onMessage: (m: ServerMessage) => void,
  /** The page opened from the copy saved for offline use: when that copy was saved. */
  savedAt?: number,
): SocketMeta {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [trackedSeq, setTrackedSeq] = useState<number | null>(initialSeq);
  const [openedAt] = useState(() => Date.now());
  const [heardAt, setHeardAt] = useState<number | null>(null); // null: nothing has arrived since the page opened
  const [clockAheadMs, setClockAhead] = useState(0);
  const retryRef = useRef<() => void>(() => {});
  const tracker = useRef<SeqTracker | null>(null);
  const handler = useLatest(onMessage);
  // Only the starting point: the last ball of the history the page loaded. It grows with
  // every state refresh, and a new value must not restart the connection.
  const start = useLatest({ initialSeq, savedAt });
  const ready = initialSeq !== null;

  useEffect(() => {
    const { initialSeq, savedAt } = start.current;
    if (!ready || initialSeq === null) return;
    let lastUpdate = savedAt ?? Date.now();
    const setLastUpdateAt = (t: number) => {
      lastUpdate = t;
      setHeardAt(t);
    };
    const seen = tracker.current ?? (tracker.current = new SeqTracker(initialSeq));
    setTrackedSeq(seen.newest);
    let ws: WebSocket | null = null;
    let attempt = 0;
    let closed = false;
    let resting = false;
    let hiddenSince = document.visibilityState === 'visible' ? null : Date.now();
    let touchedAt = Date.now();
    let wokeAt = 0;
    let retryTimer: number | undefined;
    let pingTimer: number | undefined;
    let pollTimer: number | undefined;
    let synced = false;
    let before = !!savedAt; // has this page something older on it than what comes next?
    let bestTrip = Infinity;
    let ahead = 0; // this device's clock minus the server's, once a pong has told us
    let lastBallAt = Date.now();
    let polling = false;
    let updated = false; // has anything arrived since this page opened?
    let after = 0; // the last of the other messages that came with a poll; 0 = none since the socket was up
    const commentaryDone = new Set<number>(); // seqs whose commentary this poller already delivered
    const awaiting = new Set<number>(); // seqs seen without commentary yet (rechecked until filled)

    const longAway = () => Date.now() - lastUpdate > LONG_AWAY_MS;
    const whenDown = () => downStatus({ online: navigator.onLine, quietMs: Date.now() - lastUpdate, updated, attempt });

    // After a break, the balls bowled meanwhile arrive in one burst: replayed, polled, or held up by a stalled network.
    let missed: Ball[] = [];
    let missedTimer: number | undefined;
    let burstUntil = 0;
    /** Held up on the way for a long time, or right behind a ball that was. */
    const heldUp = (sentAt: unknown) => {
      if (bestTrip === Infinity || typeof sentAt !== 'number') return false;
      const now = Date.now(),
        delay = now - ahead - sentAt;
      if (delay < (now < burstUntil ? 1_500 : AWAY_MS)) return false;
      burstUntil = now + 300;
      return true;
    };
    const noteMissed = (ball: Ball) => {
      if (!missed.length && Date.now() - lastUpdate < AWAY_MS) return;
      missed.push(ball);
      clearTimeout(missedTimer);
      missedTimer = window.setTimeout(() => {
        const balls = missed;
        missed = [];
        handler.current({ type: 'missed', balls });
      }, 700);
    };
    /** Everything that isn't a ball, over the socket or with a polled reply. */
    const tell = (m: ServerMessage) => {
      if (m.type === 'commentary') {
        commentaryDone.add(m.seq);
        awaiting.delete(m.seq);
      }
      if (m.type === 'over_scored' && missed.length) return; // old news: the page is about to say what was missed
      handler.current(m);
    };
    /** The socket is up, caught up, and balls are coming over it. */
    const socketIsLive = () => ws?.readyState === WebSocket.OPEN && synced && Date.now() - lastBallAt < STALE_MS;

    // Fallback: when the socket is down or has gone quiet, poll /balls?since=&after=
    // so the match goes on. The balls, and the chat, points, commentary and summaries that
    // come with them, go through the same handler as those from the socket.
    const poll = async (force = false) => {
      if ((socketIsLive() && !force && !seen.hasGap) || polling || closed || resting) return;
      if (Date.now() - wokeAt < 3_000) return; // just back from a rest: the socket brings everything, so don't fetch it twice
      polling = true;
      try {
        const match = `/api/matches/${encodeURIComponent(matchId)}`,
          signal = AbortSignal.timeout?.(POLL_TIMEOUT_MS); // iPhones before iOS 16 don't have it
        if (longAway()) {
          const r = await fetch(match, { signal });
          if (!r.ok || r.headers.get('x-kb-offline')) throw new Error(`HTTP ${r.status}`);
          seen.completeTo((await r.json()).state.lastSeq);
          after = 0;
          before = true;
        }
        // The first time, read the last 12 balls again, or back to the oldest one still without
        // its line (bounded): commentary is written a second or two after its ball. From then
        // on the lines come by themselves, so only new balls are asked for.
        const last = seen.last;
        const oldestWaiting = awaiting.size ? Math.min(...awaiting) - 1 : last;
        const since = after ? last : Math.max(0, Math.min(last - 12, oldestWaiting), last - 300);
        const r = await fetch(`${match}/balls?since=${since}&after=${after}`, { signal });
        // An offline copy from the service worker isn't an update: don't call it live.
        if (!r.ok || r.headers.get('x-kb-offline')) throw new Error(`HTTP ${r.status}`);
        const { balls = [], events = [], at = 0, again, chat } = await r.json();
        for (const b of balls) {
          if (seen.accept(b.seq)) {
            setTrackedSeq(seen.newest);
            noteMissed(b);
            handler.current({ ...b, type: 'ball', polled: true });
          }
          if (!b.commentary && b.seq > last - 300) awaiting.add(b.seq);
          if (b.commentary && !commentaryDone.has(b.seq))
            tell({ type: 'commentary', seq: b.seq, text: b.commentary, source: b.commentarySource ?? null });
        }
        // The reply holds every stored ball after `since`, so there's no gap up to its last one.
        if (balls.length) seen.completeTo(balls[balls.length - 1].seq);
        if (commentaryDone.size > 500) commentaryDone.clear();
        for (const e of events) tell(e);
        after = socketIsLive() ? 0 : at;
        updated = true;
        setLastUpdateAt(Date.now());
        if (closed || socketIsLive()) return;
        setStatus('polling');
        if (again) {
          tell({ type: 'synced', polled: true, again: before, chat });
          before = true;
        }
      } catch {
        if (!closed && !socketIsLive()) setStatus(whenDown());
      } finally {
        polling = false;
      }
    };
    pollTimer = window.setInterval(() => {
      if (resting) return;
      if (shouldRest({ hiddenMs: hiddenSince === null ? 0 : Date.now() - hiddenSince, untouchedMs: Date.now() - touchedAt })) {
        resting = true;
        clearTimeout(retryTimer);
        ws?.close();
        setStatus('paused');
        return;
      }
      poll();
      // No updates for a while: say so honestly instead of claiming Live.
      if (ws?.readyState !== WebSocket.OPEN || Date.now() - lastUpdate > OFFLINE_MS) setStatus(whenDown());
    }, POLL_MS);

    const sendPing = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        } catch {
          /* ignore */
        }
      }
    };

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const since = longAway() ? null : seen.last;
      const old = ws;
      const mine = (ws = new WebSocket(socketUrl(proto, location.host, matchId, since)));
      old?.close(); // never two sockets at once
      // A retry by itself changes nothing a fan can see, so the badge doesn't move.
      ws.onopen = () => {
        if (whenDown() !== 'polling' && before) setStatus('catching-up');
        attempt = 0;
        sendPing();
        clearInterval(pingTimer);
        pingTimer = window.setInterval(sendPing, 15_000);
      };
      ws.onmessage = (ev) => {
        if (closed || ws !== mine) return; // a socket we've already replaced
        let m: ServerMessage;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type === 'pong' && typeof m.t === 'number') {
          const trip = Math.max(1, Date.now() - m.t);
          setLatencyMs(trip);
          // The server read its clock about half way through the trip.
          if (typeof m.now === 'number' && trip <= bestTrip) {
            bestTrip = trip;
            ahead = Math.round(m.t + trip / 2 - m.now);
            setClockAhead(ahead);
          }
          return;
        }
        if (m.type === 'ball') {
          const isNew = seen.accept(m.seq);
          if (heldUp(m.sentAt)) m.replay = true;
          if (isNew && m.replay) noteMissed(m);
          if (!m.commentary) awaiting.add(m.seq);
          lastBallAt = Date.now();
          updated = true;
          setLastUpdateAt(lastBallAt);
          if (synced) setStatus('live');
          if (!isNew) return;
          setTrackedSeq(seen.newest);
        }
        if (m.type === 'synced') {
          if (typeof m.lastSeq === 'number') seen.completeTo(m.lastSeq);
          synced = true;
          updated = true;
          lastBallAt = Date.now();
          setLastUpdateAt(lastBallAt);
          setStatus('live');
          m.again = before;
          before = true;
          after = 0;
        }
        if (m.type === 'ball') handler.current(m);
        else tell(m);
      };
      ws.onclose = (ev) => {
        if (ws !== mine) return;
        // 1006 = network/proxy drop or refused, 1011 = server error, 1012 = a new version.
        console.info(`[ws] closed code=${ev.code}${ev.reason ? ` reason=${ev.reason}` : ''}; polling until it reconnects`);
        synced = false;
        clearInterval(pingTimer);
        if (closed || resting) return;
        poll(true);
        // 1012: this server is being replaced and its successor is already up, so go straight there.
        const delay = ev.code === 1012 && attempt === 0 ? 100 + Math.random() * 900 : backoffMs(attempt) + Math.random() * 300;
        attempt++;
        setStatus(whenDown());
        retryTimer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => mine.close();
    };

    const onOnline = () => {
      if (!resting && ws && ws.readyState !== WebSocket.OPEN) {
        clearTimeout(retryTimer);
        attempt = 0;
        connect();
      }
    };
    const onOffline = () => setStatus('offline');
    // Phones pause background tabs: catch up the moment the fan comes back.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') {
        hiddenSince = Date.now();
        return;
      }
      hiddenSince = null;
      touchedAt = Date.now();
      if (resting) {
        resting = false;
        wokeAt = Date.now();
        lastBallAt = 0;
      }
      poll(true);
      onOnline();
    };
    /** Any sign of the fan ends a rest. */
    const onTouch = () => {
      touchedAt = Date.now();
      if (resting && hiddenSince === null) onVisible();
    };
    retryRef.current = () => {
      resting = false;
      touchedAt = Date.now();
      poll(true);
      clearTimeout(retryTimer);
      attempt = 0;
      ws?.close();
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    for (const e of TOUCHES) window.addEventListener(e, onTouch, { passive: true });
    connect();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      clearTimeout(missedTimer);
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      for (const e of TOUCHES) window.removeEventListener(e, onTouch);
      ws?.close();
    };
  }, [matchId, ready, handler, start]);

  const retry = useCallback(() => retryRef.current(), []);
  // Until something arrives, a page opened from the saved copy is offline, and as old as that copy.
  const fromCopy = heardAt === null && savedAt !== undefined;
  return {
    status: fromCopy ? 'offline' : status,
    latencyMs,
    clockAheadMs,
    lastSeq: trackedSeq,
    lastUpdateAt: heardAt ?? savedAt ?? openedAt,
    retry,
  };
}
