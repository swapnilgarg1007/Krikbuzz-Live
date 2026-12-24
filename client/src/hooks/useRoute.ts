import { useCallback, useEffect, useState } from 'react';
import type { NavTab } from '../components/layout/nav';

/**
 * Tiny hash router (no dependency): `#/` is the home page,
 * `#/match/<id>/<tab>` is the match centre. Hash URLs work on any static host
 * and in the offline PWA without server rewrites.
 */
export type Route = { view: 'home' } | { view: 'match'; matchId: string; tab: NavTab };

const TABS: NavTab[] = ['live', 'scorecard', 'predict', 'leaderboard', 'ask', 'chat', 'admin'];

/** Other words people type for a page. */
const ALSO: Record<string, NavTab> = { predictions: 'predict', prediction: 'predict', card: 'scorecard', score: 'live', commentary: 'live', ranks: 'leaderboard', board: 'leaderboard', 'ask-ai': 'ask', 'fan-chat': 'chat' };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] !== 'match') return { view: 'home' };
  const matchId = decodeURIComponent(parts[1] ?? 'demo');
  const tab = (TABS as string[]).includes(parts[2]) ? (parts[2] as NavTab) : Object.hasOwn(ALSO, parts[2] ?? '') ? ALSO[parts[2]] : 'live';
  return { view: 'match', matchId, tab };
}

export const matchHash = (matchId: string, tab: NavTab = 'live') => `#/match/${encodeURIComponent(matchId)}/${tab}`;

/** Where a click on a wicket alert takes this tab: nowhere if it shows that match already, so a half-written chat message is safe. */
export function alertHash(current: string, url: string): string | null {
  const to = parseHash(url.slice(url.indexOf('#'))), now = parseHash(current);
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
    if (window.location.hash === hash) return;
    window.location.hash = hash;
    window.scrollTo({ top: 0 });
  }, []);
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
