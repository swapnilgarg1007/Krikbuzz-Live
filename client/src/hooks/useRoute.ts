import { useCallback, useEffect, useState } from 'react';
import type { NavTab } from '../components/layout/nav';

/**
 * Tiny hash router (no dependency): `#/` is the home page, `#/ai` says how the AI is checked,
 * `#/match/<id>/<tab>` is the match centre. Hash URLs work on any static host
 * and in the offline PWA without server rewrites.
 */
export type Route = { view: 'home' } | { view: 'ai' } | { view: 'match'; matchId: string; tab: NavTab };

const TABS: NavTab[] = ['live', 'scorecard', 'predict', 'leaderboard', 'ask', 'chat', 'admin'];

/** Other words people type for a page. */
const ALSO: Record<string, NavTab> = {
  predictions: 'predict',
  prediction: 'predict',
  card: 'scorecard',
  score: 'live',
  commentary: 'live',
  ranks: 'leaderboard',
  board: 'leaderboard',
  'ask-ai': 'ask',
  'fan-chat': 'chat',
};

/** A match id from an address. One that is cut short ("%") is taken as it is: no match has that name, and the page says so. */
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'ai') return { view: 'ai' };
  if (parts[0] !== 'match') return { view: 'home' };
  const matchId = decoded(parts[1] ?? 'demo');
  const tab = (TABS as string[]).includes(parts[2]) ? (parts[2] as NavTab) : Object.hasOwn(ALSO, parts[2] ?? '') ? ALSO[parts[2]] : 'live';
  return { view: 'match', matchId, tab };
}

export const matchHash = (matchId: string, tab: NavTab = 'live') => `#/match/${encodeURIComponent(matchId)}/${tab}`;

/** An address typed without its "#", as people do: /match/demo/live means /#/match/demo/live. Null if it is fine as it is. */
export const hashFor = (path: string, hash: string): string | null =>
  path === '/' ? null : /^\/match(\/|$)/.test(path) && !hash ? `#${path}` : hash || '#/';

/** Where a click on a wicket alert takes this tab: nowhere if it shows that match already, so a half-written chat message is safe. */
export function alertHash(current: string, url: string): string | null {
  const to = parseHash(url.slice(url.indexOf('#'))),
    now = parseHash(current);
  return to.view === 'match' && !(now.view === 'match' && now.matchId === to.matchId) ? matchHash(to.matchId, to.tab) : null;
}

export function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback((hash: string) => {
    // The page that is open already: back to its top.
    if (window.location.hash !== hash) window.location.hash = hash;
    window.scrollTo({ top: 0 });
  }, []);
  // A plain link to another page of the site starts at its top too, wherever on this one it was.
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a[href^="#/"]') : null;
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go(a.getAttribute('href')!);
    };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, [go]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const hash = typeof e.data?.open === 'string' ? alertHash(window.location.hash, e.data.open) : null;
      if (hash) go(hash);
    };
    navigator.serviceWorker?.addEventListener('message', on);
    return () => navigator.serviceWorker?.removeEventListener('message', on);
  }, [go]);
  return { route, go };
}
