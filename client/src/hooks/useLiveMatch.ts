import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { Ball, LastMatch, MatchData, Summary } from '../cricket';
import { addBalls, addLine, addMessages, stateFromBalls } from '../live';
import { saveForOffline } from '../offline';
import { useMatchSocketMeta, type ConnStatus } from '../useMatchSocket';
import { useLatest } from './useLatest';
import { useList, type ListState } from './useList';

export interface Line {
  text: string;
  source: 'ai' | 'template' | null;
}
export interface OverScored {
  cycle: number;
  innings: number;
  over: number;
  runs: number;
  bucket: string;
}
export interface Board {
  rows: any[];
  me: any | null;
  fans: number;
}
export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt?: string;
}

/** Things that happened, for effects: the "SIX" moment, toasts, unread counts. */
export type LiveEvent =
  | { type: 'ball'; ball: Ball }
  | { type: 'missed'; balls: Ball[] }
  | { type: 'chat' }
  | { type: 'new_match' }
  | ({ type: 'over_scored' } & OverScored);

export interface LiveMatch {
  data: MatchData | null;
  error: string;
  notFound: boolean;
  reload: () => void;
  /** The balls of the match being played, oldest first. */
  balls: Ball[];
  lines: Record<number, Line>;
  chat: ChatMessage[];
  chatState: ListState;
  /** Show a message at once, without waiting for it to come back from the server. */
  addChat: (m: ChatMessage) => void;
  board: Board;
  boardState: ListState;
  status: ConnStatus;
  latencyMs: number | null;
  /** How far this device's clock is ahead of the server's (for the latency panel). */
  clockAheadMs: number;
  lastUpdateAt: number;
  retry: () => void;
}

/**
 * Everything a page shows about one match, over one connection.
 *
 * One request opens the page (the match with its balls). After that the socket brings the
 * balls, and the score is worked out here (live.ts): no request per ball, however many
 * fans are watching. The match is only read again when there is something the balls can't
 * tell: a gap, the summary of the match that just ended, or a login.
 */
export function useLiveMatch(matchId: string, userId: number | null, onEvent: (e: LiveEvent) => void): LiveMatch {
  const [server, setServer] = useState<MatchData | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [allBalls, setAllBalls] = useState<Ball[]>([]);
  const [startSeq, setStartSeq] = useState<number | null>(null);
  const [lines, setLines] = useState<Record<number, Line>>({});
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [board, setBoard] = useState<Board>({ rows: [], me: null, fans: 0 });
  const [failures, setFailures] = useState(0);
  const events = useLatest(onEvent);

  // On a slow network replies can arrive out of order: an older one must not replace a newer one.
  const reqs = useRef({ sent: 0, shown: 0 });
  const load = useCallback(() => {
    const id = ++reqs.current.sent;
    api<MatchData>(`/matches/${encodeURIComponent(matchId)}?balls=1`)
      .then((d) => {
        if (id < reqs.current.shown) return;
        reqs.current.shown = id;
        const balls = d.balls ?? [];
        setServer(d);
        setError('');
        setAllBalls((prev) => addBalls(prev, balls));
        setLines((prev) => {
          const next = { ...prev };
          for (const b of balls) if (b.commentary) next[b.seq] = { text: b.commentary, source: b.commentarySource ?? null };
          return next;
        });
        // The live connection starts where this reply ends.
        setStartSeq((s) => s ?? d.state.lastSeq);
      })
      .catch((e: any) => {
        if (e?.status === 404) setNotFound(true);
        setError(e?.message ?? 'Network error.');
        setFailures((n) => n + 1);
      });
  }, [matchId]);

  const boardState = useList(
    useCallback(
      () =>
        api(`/matches/${encodeURIComponent(matchId)}/leaderboard`).then((r) =>
          setBoard({ rows: r.leaderboard ?? [], me: r.me ?? null, fans: r.fans ?? 0 }),
        ),
      [matchId],
    ),
  );
  // Added to what is there: a message can arrive live while the list is on its way.
  const chatState = useList(
    useCallback(
      () => api(`/matches/${encodeURIComponent(matchId)}/chat`).then((r) => setChat((mine) => addMessages(mine, r.messages ?? []))),
      [matchId],
    ),
  );
  const loadBoard = boardState.retry,
    loadChat = chatState.retry;
  const addChat = useCallback((m: ChatMessage) => setChat((mine) => addMessages(mine, [m])), []);

  useEffect(() => {
    load();
    loadChat();
  }, [load, loadChat]);
  useEffect(() => {
    loadBoard();
  }, [loadBoard, userId]);
  // The page couldn't open (a busy or restarting server): try again by itself, each time a little later.
  useEffect(() => {
    if (!failures || server || notFound) return;
    const t = setTimeout(load, Math.min(15_000, 1500 * 2 ** (failures - 1)) + Math.random() * 1000);
    return () => clearTimeout(t);
  }, [failures, server, notFound, load]);

  /** Many fans get the same message at once, so whatever makes them all ask again is spread out. */
  const later = useRef<Record<string, number>>({});
  const soon = useCallback((key: string, fn: () => void, from: number, spread: number) => {
    clearTimeout(later.current[key]);
    later.current[key] = window.setTimeout(fn, from + Math.random() * spread);
  }, []);
  useEffect(
    () => () => {
      for (const t of Object.values(later.current)) clearTimeout(t);
    },
    [],
  );

  const boardRef = useLatest(board),
    chatRef = useLatest(chat);
  /** The same news can come over the socket and with a polled reply: tell the fan once. */
  const told = useRef(new Set<string>());
  const onMessage = useCallback(
    (m: any) => {
      const isNew = (what: string) => !told.current.has(what) && !!told.current.add(what);
      switch (m.type) {
        case 'ball':
          setAllBalls((prev) => addBalls(prev, [m]));
          if (m.commentary) setLines((l) => addLine(l, m.seq, { text: m.commentary, source: m.commentarySource ?? null }));
          events.current({ type: 'ball', ball: m });
          break;
        case 'missed':
          events.current({ type: 'missed', balls: m.balls });
          break;
        case 'commentary':
          setLines((l) => addLine(l, m.seq, { text: m.text, source: m.source ?? null }));
          break;
        case 'chat':
          if (!m.message) break;
          addChat(m.message);
          if (m.message.userId !== userId && isNew(`message ${m.message.id}`)) events.current({ type: 'chat' });
          break;
        case 'leaderboard': {
          const rows: any[] = m.leaderboard ?? [];
          const mine = userId === null ? null : (rows.find((r) => r.userId === userId) ?? null);
          setBoard((b) => ({ rows, me: mine ?? b.me, fans: Math.max(b.fans, rows.length) }));
          // Outside the top 20, only the server knows a fan's new place.
          if (userId !== null && !mine && boardRef.current.me) soon('board', loadBoard, 300, 2500);
          break;
        }
        case 'viewers':
          setServer((d) => d && { ...d, viewers: m.viewers });
          break;
        case 'over_scored':
          if (isNew(`over ${m.cycle}.${m.innings}.${m.over}`)) events.current(m);
          break;
        case 'innings_summary': {
          const s: Summary = { innings: m.innings, text: m.text, highlights: m.highlights ?? [], source: m.source ?? 'template' };
          const add = (xs: Summary[]) => [...xs.filter((x) => x.innings !== s.innings), s].sort((a, b) => a.innings - b.innings);
          setServer((d) => {
            if (!d) return d;
            if (m.cycle === d.state.cycle) return { ...d, summaries: add(d.summaries) };
            return d.lastMatch?.cycle === m.cycle
              ? { ...d, lastMatch: { ...(d.lastMatch as LastMatch), summaries: add(d.lastMatch!.summaries) } }
              : d;
          });
          break;
        }
        case 'new_match':
          if (!isNew(`match ${m.cycle}`)) break;
          events.current({ type: 'new_match' });
          soon('load', load, 1500, 4000); // for the "Last match" strip; the score itself doesn't wait for it
          break;
        case 'synced':
          // Back after a break: the balls are all here, but a summary or chat message may have been missed.
          // While only polls get through, wait a little: the socket is usually back by then, and asks itself.
          if (m.again)
            soon(
              'again',
              () => {
                load();
                loadChat();
                loadBoard();
              },
              m.polled ? 3000 : 200,
              1500,
            );
          else if (m.chat > (chatRef.current.at(-1)?.id ?? 0)) loadChat(); // somebody wrote while the page was opening
          break;
      }
    },
    [addChat, boardRef, chatRef, events, load, loadBoard, loadChat, soon, userId],
  );

  const socket = useMatchSocketMeta(matchId, startSeq, onMessage, server?.offlineSince);

  // ---- the match as it stands ----
  const newest = allBalls[allBalls.length - 1]?.seq ?? 0;
  const mine = useMemo(() => (server ? stateFromBalls(server.state, allBalls) : null), [server, allBalls]);
  const state = server && mine && mine.lastSeq >= server.state.lastSeq ? mine : (server?.state ?? null);
  // We have balls the server's copy doesn't know, but can't work out the score from them: ask.
  const unsure = !!server && !mine && newest > server.state.lastSeq;
  useEffect(() => {
    if (unsure) soon('load', load, 300, 1200);
  }, [unsure, newest, load, soon]);

  const cycle = state?.cycle;
  const data = useMemo<MatchData | null>(() => {
    if (!server || !state) return null;
    // A new match has begun: the summaries we hold belong to the one before it.
    return state.cycle === server.state.cycle ? { ...server, state } : { ...server, state, summaries: [], lastMatch: null };
  }, [server, state]);
  const balls = useMemo(() => (cycle === undefined ? [] : allBalls.filter((b) => b.cycle === cycle)), [allBalls, cycle]);

  // ---- a copy for offline use: every 10 s while balls come in, when the connection goes, and when the fan leaves ----
  const save = useLatest(() => {
    if (!data || data.offlineSince || !balls.length) return;
    // A list that never came is not saved as an empty one.
    const [messages, points] = [chatState.asked === 'here' ? chat : null, boardState.asked === 'here' ? board : null];
    saveForOffline(matchId, data, balls, lines, messages, points);
  });
  const savedAt = useRef(0);
  useEffect(() => {
    if (navigator.serviceWorker?.controller && Date.now() - savedAt.current > 10_000) {
      savedAt.current = Date.now();
      save.current();
    }
  }, [newest, socket.status, save]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') save.current();
    };
    const now = () => save.current(); // the connection just went: keep exactly what is on screen
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('offline', now);
    window.addEventListener('pagehide', now);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('offline', now);
      window.removeEventListener('pagehide', now);
    };
  }, [save]);
  // A connection can also go without the browser noticing.
  useEffect(() => {
    if (socket.status === 'reconnecting' || socket.status === 'offline') save.current();
  }, [socket.status, save]);

  return {
    data,
    error,
    notFound,
    reload: load,
    balls,
    lines,
    chat,
    chatState,
    addChat,
    board,
    boardState,
    status: socket.status,
    latencyMs: socket.latencyMs,
    clockAheadMs: socket.clockAheadMs,
    lastUpdateAt: socket.lastUpdateAt,
    retry: socket.retry,
  };
}
