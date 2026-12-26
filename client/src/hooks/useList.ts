import { useCallback, useEffect, useRef, useState } from 'react';
import { useLatest } from './useLatest';

/** A list that comes by a request of its own: on its way, here, or it didn't come. Only "here" and empty means that there is nothing. */
export type Asked = 'loading' | 'here' | 'failed';
export interface ListState {
  asked: Asked;
  /** Ask again now. A list that didn't come is also asked for again by itself. */
  retry: () => void;
}

/** How long to wait after so many failures in a row: 2 s, 4 s, 8 s ... half a minute at most, and not everybody at once. */
export const retryDelay = (failures: number) => Math.min(30_000, 2000 * 2 ** (failures - 1)) + Math.random() * 1000;

/** Keeps track of `request`, which has to show the list it gets by itself. Nothing is asked before the first `retry()`. */
export function useList(request: () => Promise<unknown>): ListState {
  const [state, setState] = useState<{ of: typeof request; asked: Asked; failures: number }>({
    of: request,
    asked: 'loading',
    failures: 0,
  });
  // Another fan or another match is another list, and that one isn't here yet.
  const { asked, failures } = state.of === request ? state : { asked: 'loading' as const, failures: 0 };
  const newest = useRef(0),
    current = useLatest(request);
  const retry = useCallback(() => {
    const id = ++newest.current;
    request().then(
      () => current.current === request && setState({ of: request, asked: 'here', failures: 0 }),
      // What is on the page stays there: a list that was read once isn't lost when it can't be read again.
      () => {
        if (id !== newest.current || current.current !== request) return;
        setState((s) => {
          const before = s.of === request ? s : { asked: 'loading', failures: 0 };
          return { of: request, asked: before.asked === 'here' ? 'here' : 'failed', failures: before.failures + 1 };
        });
      },
    );
  }, [request, current]);
  useEffect(() => {
    if (!failures) return;
    const t = setTimeout(retry, retryDelay(failures));
    return () => clearTimeout(t);
  }, [failures, retry]);
  return { asked, retry };
}
