import { useCallback, useRef, useState } from 'react';
import { api, type ApiError, type User } from '../api';
import type { ChatMessage } from './useLiveMatch';

/** A message on its way, or one the server didn't take. */
export interface Unsent {
  key: number;
  text: string;
  userId: number;
  /** The newest message in the room when this one was written. */
  after: number;
  /** Why it wasn't taken, and whether the same words may do better in a moment. */
  refused?: { why: string; retry: boolean };
}

export interface ChatBox {
  draft: string;
  setDraft: (text: string) => void;
  unsent: Unsent[];
  send: (text: string) => void;
  retry: (u: Unsent) => void;
  /** Back into the box, to change it. */
  edit: (u: Unsent) => void;
  remove: (u: Unsent) => void;
}

/** What to tell the fan. */
export function refusal(e: Pick<ApiError, 'status' | 'message' | 'body'>): NonNullable<Unsent['refused']> {
  if (e.status === 422)
    return { why: `Blocked by moderation${e.body?.reason ? ` (${e.body.reason})` : ''}. Keep the banter friendly!`, retry: false };
  if (e.status === 429)
    return {
      why: `Rate limit: up to 5 messages in 10 seconds.${e.body?.retryAfterMs ? ` The next one can go in ${Math.ceil(e.body.retryAfterMs / 1000)}s.` : ''}`,
      retry: true,
    };
  return { why: e.message || 'Could not send the message.', retry: e.status !== 400 };
}

/** What is still on its way: a message often comes back live just before the server's answer does. */
export function stillUnsent(unsent: Unsent[], chat: ChatMessage[]): Unsent[] {
  const arrived = new Set<number>();
  return unsent.filter((u) => {
    const m = u.refused ? undefined : chat.find((x) => x.id > u.after && x.userId === u.userId && x.text === u.text && !arrived.has(x.id));
    if (m) arrived.add(m.id);
    return !m;
  });
}

/**
 * The box a fan types in. Each message is checked before anybody sees it, which takes a moment,
 * so it leaves the box at once and is shown as being checked. They go one after another, in the
 * order they were written. All of this lives above the pages: changing tabs loses nothing.
 */
export function useChatBox(matchId: string, user: User | null, chat: ChatMessage[], onSent: (m: ChatMessage) => void): ChatBox {
  const [draft, setDraft] = useState('');
  const [items, setItems] = useState<Unsent[]>([]);
  const keys = useRef(0);
  const turn = useRef<Promise<void>>(Promise.resolve());

  const post = useCallback(
    (u: Unsent) => {
      turn.current = turn.current.then(async () => {
        try {
          const r = await api(`/matches/${encodeURIComponent(matchId)}/chat`, { body: { text: u.text } });
          onSent(r.message);
          setItems((all) => all.filter((x) => x.key !== u.key));
        } catch (e) {
          // Ten quick taps on "Six!" are over the limit, but one of them left standing says so.
          setItems((all) =>
            all.some((x) => x.refused && x.text === u.text)
              ? all.filter((x) => x.key !== u.key)
              : all.map((x) => (x.key === u.key ? { ...x, refused: refusal(e as ApiError) } : x)),
          );
        }
      });
    },
    [matchId, onSent],
  );

  const send = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || !user) return;
      const u: Unsent = { key: ++keys.current, text: clean, userId: user.id, after: chat.at(-1)?.id ?? 0 };
      setItems((all) => [...all, u]);
      post(u);
    },
    [chat, post, user],
  );

  const remove = useCallback((u: Unsent) => setItems((all) => all.filter((x) => x.key !== u.key)), []);
  const retry = useCallback(
    (u: Unsent) => {
      remove(u);
      send(u.text);
    },
    [remove, send],
  );
  const edit = useCallback(
    (u: Unsent) => {
      remove(u);
      setDraft((now) => (now.trim() ? `${u.text} ${now}` : u.text).slice(0, 280));
    },
    [remove],
  );

  return {
    draft,
    setDraft,
    unsent: stillUnsent(
      items.filter((u) => u.userId === user?.id),
      chat,
    ),
    send,
    retry,
    edit,
    remove,
  };
}
