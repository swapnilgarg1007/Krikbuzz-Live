import { useCallback, useState } from 'react';
import { api } from '../api';

export type AnswerSource = 'data' | 'ai' | 'refused' | 'unclear';
export interface Asked {
  id: number;
  q: string;
  a?: string;
  source?: AnswerSource;
  basis?: string;
  err?: string;
}
export interface AskThread {
  items: Asked[];
  busy: boolean;
  /** Resolves to the answer, or null if there was none. */
  ask: (question: string) => Promise<string | null>;
}

/** The questions asked about this match, and their answers. It lives above the pages, so they are still there on coming back to the tab. */
export function useAsk(matchId: string): AskThread {
  const [items, setItems] = useState<Asked[]>([]);
  const busy = items.some((x) => x.a === undefined && x.err === undefined);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy) return null;
      const id = Date.now();
      const settle = (result: Partial<Asked>) => setItems((all) => all.map((x) => (x.id === id ? { ...x, ...result } : x)));
      setItems((all) => [...all.slice(-29), { id, q }]);
      try {
        const r = await api<{ answer: string; source?: AnswerSource; basis?: string }>(`/matches/${encodeURIComponent(matchId)}/ask`, {
          body: { question: q },
        });
        settle({ a: r.answer, source: r.source, basis: r.basis });
        return r.answer;
      } catch (e) {
        settle({ err: (e as Error).message || 'Unable to answer right now.' });
        return null;
      }
    },
    [busy, matchId],
  );

  return { items, busy, ask };
}
