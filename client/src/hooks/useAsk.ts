import { useCallback, useState } from 'react';
import { api, type ApiError } from '../api';

export type AnswerSource = 'data' | 'ai' | 'refused' | 'unclear';
export interface Asked {
  id: number;
  q: string;
  a?: string;
  source?: AnswerSource;
  basis?: string;
  err?: string;
  /** The question is fine, but it didn't get through: it can be asked again. */
  again?: boolean;
}
export interface AskThread {
  items: Asked[];
  busy: boolean;
  /** Resolves to the answer, or null if there was none. */
  ask: (question: string, /** The failed one that it takes the place of. */ insteadOf?: number) => Promise<string | null>;
}

/** No answer from the server, a busy one or a broken one: the same question can work a moment later. One it can't read never will. */
export const canAskAgain = (status = 0) => status === 0 || status === 429 || status >= 500;

/** The questions asked about this match, and their answers. It lives above the pages, so they are still there on coming back to the tab. */
export function useAsk(matchId: string): AskThread {
  const [items, setItems] = useState<Asked[]>([]);
  const busy = items.some((x) => x.a === undefined && x.err === undefined);

  const ask = useCallback(
    async (question: string, insteadOf?: number) => {
      const q = question.trim();
      if (!q || busy) return null;
      const id = Date.now();
      const settle = (result: Partial<Asked>) => setItems((all) => all.map((x) => (x.id === id ? { ...x, ...result } : x)));
      setItems((all) => [...all.filter((x) => x.id !== insteadOf).slice(-29), { id, q }]);
      try {
        const r = await api<{ answer: string; source?: AnswerSource; basis?: string }>(`/matches/${encodeURIComponent(matchId)}/ask`, {
          body: { question: q },
        });
        settle({ a: r.answer, source: r.source, basis: r.basis });
        return r.answer;
      } catch (e) {
        settle({ err: (e as Error).message || 'Unable to answer right now.', again: canAskAgain((e as ApiError).status) });
        return null;
      }
    },
    [busy, matchId],
  );

  return { items, busy, ask };
}
