import type { Ball, ChatMessage, MatchData } from './cricket';
import type { Board, Line } from './hooks/useLiveMatch';

/** The service worker (public/sw.js) answers from this cache when there is no network. */
const CACHE = 'kb-data';

/**
 * Keep a copy of what is on screen for offline use. The browser works the score out itself,
 * so no reply from the server is as recent as the page: it saves its own view under the
 * address the page asks for when it opens.
 */
export async function saveForOffline(
  matchId: string,
  data: MatchData,
  balls: Ball[],
  lines: Record<number, Line>,
  chat: ChatMessage[] | null,
  board: Board | null,
) {
  if (!('caches' in window) || !navigator.serviceWorker?.controller) return;
  try {
    const cache = await caches.open(CACHE);
    const put = (path: string, body: unknown) =>
      cache.put(
        `/api/matches/${encodeURIComponent(matchId)}${path}`,
        new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', date: new Date().toUTCString() } }),
      );
    const { offlineSince: _, ...rest } = data;
    await put('?balls=1', {
      ...rest,
      balls: balls.map((b) => ({ ...b, commentary: lines[b.seq]?.text ?? null, commentarySource: lines[b.seq]?.source ?? null })),
    });
    if (chat) await put('/chat', { messages: chat });
    if (board) await put('/leaderboard', { leaderboard: board.rows, me: board.me, fans: board.fans });
  } catch {
    /* private window, or no space: offline use is a bonus */
  }
}
