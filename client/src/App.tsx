import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from './api';
import { useAuth } from './hooks/useAuth';
import { matchHash, useRoute } from './hooks/useRoute';
import { HomePage } from './components/home/HomePage';
import { SiteFooter } from './components/layout/SiteFooter';
import { useMatchSocketMeta } from './useMatchSocket';
import { ballLabel, ballNumber, plural } from './utils/cricket';
import { TopNav, type NavTab } from './components/layout/TopNav';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { MatchSwitcher } from './components/layout/MatchSwitcher';
import { ScoreboardHero } from './components/scoreboard/ScoreboardHero';
import { StickyMiniScore } from './components/scoreboard/StickyMiniScore';
import { CommentaryFeed } from './components/commentary/CommentaryFeed';
import { MatchHighlights } from './components/match/MatchHighlights';
import { ScorecardView } from './components/match/ScorecardView';
import { SideRail } from './components/match/SideRail';
import { PredictionsPanel } from './components/predictions/PredictionsPanel';
import { LeaderboardPanel } from './components/leaderboard/LeaderboardPanel';
import { ChatPanel } from './components/chat/ChatPanel';
import { AskPanel } from './components/ai/AskPanel';
import { AdminPanel } from './components/admin/AdminPanel';
import { AuthDialog } from './components/auth/AuthDialog';
import { ErrorState, Skeleton } from './components/ui/Primitives';

// Re-export for client/test/client.test.ts compatibility
export { ballLabel };

/** Balls loaded with the page, and kept in memory while watching. */
const HISTORY = 320;
const KEEP_BALLS = 600;

// ?debug=1: per-ball delivery latency (server createdAt -> received here), for the walkthrough.
const debug = typeof window !== 'undefined' && /[?&]debug=1/.test(window.location.href);

function notifyWicket(b: any) {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) {
    return;
  }
  const body = `${b.dismissed ?? b.batter} out, ${b.wicketKind ?? 'out'} (${ballNumber(b)})`;
  navigator.serviceWorker?.getRegistration().then((r) => {
    if (r) r.showNotification('WICKET!', { body, icon: '/icon.svg', tag: `w${b.seq}` });
    else new Notification('WICKET!', { body });
  });
}

export default function App() {
  const auth = useAuth();
  const { route, go } = useRoute();
  const [matches, setMatches] = useState<any[]>([]);
  const [pendingQuestion, setPendingQuestion] = useState<string | undefined>(undefined);

  const loadMatches = useCallback(() => {
    return api('/matches')
      .then((r) => setMatches(r.matches ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  const matchId = route.view === 'match' ? route.matchId : 'demo';
  const tab: NavTab = route.view === 'match' ? route.tab : 'live';
  const openTab = useCallback((t: NavTab, id = matchId) => go(matchHash(id, t)), [go, matchId]);
  const goHome = useCallback(() => go('#/'), [go]);

  // Non-admins can't stay on the admin tab after logging out.
  useEffect(() => {
    if (route.view === 'match' && tab === 'admin' && auth.user?.role !== 'admin') openTab('live');
  }, [route.view, tab, auth.user, openTab]);

  useEffect(() => {
    const names: Record<NavTab, string> = { live: 'Match centre', scorecard: 'Scorecard', predict: 'Predictions', leaderboard: 'Leaderboard', ask: 'Ask the match', chat: 'Fan chat', admin: 'Admin' };
    document.title = route.view === 'home' ? 'Krikbuzz Live' : `${names[tab]} · Krikbuzz Live`;
  }, [route.view, tab]);

  return (
    <div className="app-shell">
      {route.view === 'home' ? (
        <>
          <TopNav
            activeTab="home"
            onSelectTab={(t) => openTab(t, 'demo')}
            onHome={goHome}
            user={auth.user}
            onOpenAuth={auth.openAuth}
            onLogout={auth.logout}
            unreadChat={0}
          />
          <main className="main-content" id="main">
            <HomePage
              onOpen={(t = 'live') => openTab(t, 'demo')}
              onAsk={(q) => { setPendingQuestion(q); openTab('ask', 'demo'); }}
            />
          </main>
          <SiteFooter onOpen={(t) => openTab(t, 'demo')} onHome={goHome} />
          <MobileBottomNav activeTab="home" onSelectTab={(t) => openTab(t, 'demo')} onHome={goHome} unreadChat={0} />
        </>
      ) : (
        <MatchCentre
          key={matchId}
          matchId={matchId}
          matches={matches}
          onSelectMatch={(id) => openTab('live', id)}
          onMatchCreated={(id) => {
            loadMatches().then(() => openTab('live', id));
          }}
          tab={tab}
          onSelectTab={(t) => openTab(t)}
          onHome={goHome}
          auth={auth}
          initialQuestion={pendingQuestion}
        />
      )}

      {auth.authOpen && !auth.user && (
        <AuthDialog onClose={auth.closeAuth} onAuth={auth.loginSuccess} />
      )}
    </div>
  );
}

function MatchCentre({
  matchId,
  matches,
  onSelectMatch,
  onMatchCreated,
  tab,
  onSelectTab,
  onHome,
  auth,
  initialQuestion,
}: {
  matchId: string;
  matches: any[];
  onSelectMatch: (id: string) => void;
  onMatchCreated: (id: string) => void;
  tab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onHome: () => void;
  auth: ReturnType<typeof useAuth>;
  initialQuestion?: string;
}) {
  const [data, setData] = useState<any>(null);
  const [loadErr, setLoadErr] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [allBalls, setAllBalls] = useState<any[]>([]);
  // Panels built from ball history wait for it, so they never show "no balls yet" by mistake.
  const [ballsLoaded, setBallsLoaded] = useState(false);
  // Where the live connection starts: the newest ball the page really has, not the newest that exists.
  const [startSeq, setStartSeq] = useState<number | null>(null);
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [commentarySources, setCommentarySources] = useState<Record<number, string | null>>({});
  const [chat, setChat] = useState<any[]>([]);
  const [board, setBoard] = useState<any[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [toast, setToast] = useState('');
  const [showMini, setShowMini] = useState(false);
  const [lastEventType, setLastEventType] = useState<'none' | 'four' | 'six' | 'wicket'>('none');
  const [banner, setBanner] = useState<string | null>(null);
  const bannerTimer = useRef<number | undefined>(undefined);
  const [lat, setLat] = useState<number[]>([]);

  const refetchTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const eventTimer = useRef<number | undefined>(undefined);
  const heroWrapRef = useRef<HTMLDivElement>(null);

  // On a slow network replies can arrive out of order: an older one must not replace a newer one.
  const stateReq = useRef({ sent: 0, shown: 0 });
  const loadState = useCallback(async () => {
    const id = ++stateReq.current.sent;
    try {
      const d = await api(`/matches/${matchId}`);
      if (id < stateReq.current.shown) return d;
      stateReq.current.shown = id;
      setData(d);
      setLoadErr('');
      return d;
    } catch (e: any) {
      if (e?.status === 404) setNotFound(true);
      setLoadErr(e?.message ?? 'Network error.');
      return null;
    }
  }, [matchId]);

  const loadBalls = useCallback(async (lastSeq: number) => {
    // A whole match (two 20-over innings at most), for the feed, score-after-ball and over timeline.
    const since = Math.max(0, lastSeq - HISTORY);
    const r = await api(`/matches/${matchId}/balls?since=${since}`).catch(() => null);
    const balls = r?.balls ?? [];
    // If the history didn't load, start further back: the socket then replays all of it.
    setStartSeq((s) => s ?? (balls.length ? balls[balls.length - 1].seq : r ? lastSeq : since));
    // Merge (by seq) with anything the socket delivered while this request was in flight.
    setAllBalls((prev) => {
      const bySeq = new Map<number, any>(prev.map((b) => [b.seq, b]));
      for (const b of balls) bySeq.set(b.seq, { ...bySeq.get(b.seq), ...b });
      return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-KEEP_BALLS);
    });
    const cMap: Record<number, string> = {};
    const sMap: Record<number, string | null> = {};
    for (const b of balls) {
      if (b.commentary) cMap[b.seq] = b.commentary;
      if (b.commentarySource) sMap[b.seq] = b.commentarySource;
    }
    setCommentary((c) => ({ ...c, ...cMap }));
    setCommentarySources((x) => ({ ...x, ...sMap }));
    setBallsLoaded(true);
  }, [matchId]);

  useEffect(() => {
    loadState().then((d) => {
      if (d) loadBalls(d.state.lastSeq);
    });
    api(`/matches/${matchId}/chat`).then((r) => setChat(r.messages ?? [])).catch(() => {});
    api(`/matches/${matchId}/leaderboard`).then((r) => setBoard(r.leaderboard ?? [])).catch(() => {});
  }, [matchId, loadState, loadBalls]);

  useEffect(() => {
    return () => {
      clearTimeout(refetchTimer.current);
      clearTimeout(toastTimer.current);
      clearTimeout(eventTimer.current);
      clearTimeout(bannerTimer.current);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => {
      if (!heroWrapRef.current) return;
      const rect = heroWrapRef.current.getBoundingClientRect();
      setShowMini(rect.bottom < 70);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3500);
  }, []);

  const scheduleRefetch = useCallback(() => {
    clearTimeout(refetchTimer.current);
    refetchTimer.current = window.setTimeout(loadState, 220);
  }, [loadState]);

  const pulseEvent = useCallback((b: any) => {
    const next = b.wicket ? 'wicket' : b.runsBat === 6 ? 'six' : b.runsBat === 4 ? 'four' : 'none';
    if (next === 'none') return;
    setLastEventType(next);
    clearTimeout(eventTimer.current);
    eventTimer.current = window.setTimeout(() => setLastEventType('none'), 1100);
  }, []);

  const onMessage = useCallback(
    (m: any) => {
      switch (m.type) {
        case 'ball':
          setAllBalls((prev) => {
            if (prev.some((x) => x.seq === m.seq)) return prev;
            const next = [...prev, m].sort((a, b) => a.seq - b.seq);
            return next.slice(-KEEP_BALLS);
          });
          if (m.commentary) setCommentary((c) => ({ ...c, [m.seq]: m.commentary }));
          if (m.commentarySource) setCommentarySources((s) => ({ ...s, [m.seq]: m.commentarySource }));
          if (!m.replay) {
            pulseEvent(m);
            if (m.wicket) {
              notifyWicket(m);
              setBanner(`Wicket! ${m.dismissed ?? m.batter}, ${m.wicketKind ?? 'out'} · ${ballNumber(m)}`);
              clearTimeout(bannerTimer.current);
              bannerTimer.current = window.setTimeout(() => setBanner(null), 3500);
              try { navigator.vibrate?.(200); } catch { /* not supported */ }
            }
            if (debug && m.createdAt && !m.polled) setLat((l) => [...l.slice(-49), Math.max(0, Date.now() - Date.parse(m.createdAt))]);
          }
          scheduleRefetch();
          break;
        case 'commentary':
          setCommentary((c) => ({ ...c, [m.seq]: m.text }));
          if (m.source) setCommentarySources((s) => ({ ...s, [m.seq]: m.source }));
          break;
        case 'chat':
          setChat((c) => {
            if (c.some((x) => x.id === m.message?.id)) return c;
            return [...c.slice(-99), m.message];
          });
          setUnreadChat((n) => n + 1);
          break;
        case 'leaderboard':
          setBoard(m.leaderboard ?? []);
          break;
        case 'over_scored':
          flash(`Over ${m.over + 1} complete: ${plural(m.runs, 'run')} (${m.bucket})`);
          scheduleRefetch();
          break;
        case 'innings_summary':
          scheduleRefetch();
          break;
        case 'new_match':
          // Drop the old match only: on a slow network the new one's first balls may already be here.
          setAllBalls((prev) => (typeof m.cycle === 'number' ? prev.filter((b) => b.cycle >= m.cycle) : []));
          flash('New match starting!');
          scheduleRefetch();
          break;
      }
    },
    [flash, pulseEvent, scheduleRefetch],
  );

  const { status, latencyMs, lastUpdateAt, retry } = useMatchSocketMeta(
    matchId,
    // Open the socket only after the history has loaded, from the seq it ended at.
    ballsLoaded ? startSeq : null,
    onMessage,
  );

  // Opening the Live tab re-reads recent balls, so any commentary that arrived
  // while another tab (or a throttled background tab) was showing is filled in.
  const lastSeqRef = useRef(0);
  lastSeqRef.current = data?.state?.lastSeq ?? 0;
  useEffect(() => {
    if (tab === 'live' && ballsLoaded) loadBalls(lastSeqRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the tab changes
  }, [tab]);

  useEffect(() => {
    if (tab === 'chat') setUnreadChat(0);
  }, [tab, chat.length]);

  // The demo loops forever: only balls from the current cycle belong to this match.
  const cycleBalls = useMemo(() => {
    const cycle = data?.state?.cycle;
    return cycle === undefined ? allBalls : allBalls.filter((b) => b.cycle === cycle);
  }, [allBalls, data?.state?.cycle]);
  const feed = useMemo(() => [...cycleBalls].sort((a, b) => b.seq - a.seq).slice(0, 80), [cycleBalls]);

  return (
    <>
      <TopNav
        activeTab={tab}
        onSelectTab={onSelectTab}
        onHome={onHome}
        user={auth.user}
        onOpenAuth={auth.openAuth}
        onLogout={auth.logout}
        unreadChat={unreadChat}
      />

      <StickyMiniScore state={data?.state} status={status} visible={showMini} />

      {auth.user?.role === 'admin' && (
        <MatchSwitcher matches={matches} matchId={matchId} onSelect={onSelectMatch} />
      )}

      <main className="main-content" id="main">
        {notFound ? (
          <div className="not-found">
            <span className="card-kicker">404</span>
            <h1>Match not found.</h1>
            <p>There&apos;s no match called &ldquo;{matchId}&rdquo;. The live match is always on.</p>
            <div className="home-cta">
              <a className="btn btn-lg" href="#/match/demo/live">Go to the live match</a>
              <a className="text-link" href="#/">Home</a>
            </div>
          </div>
        ) : !data ? (
          loadErr ? <ErrorState msg={loadErr} retry={loadState} /> : <Skeleton />
        ) : (
          <>
            <div ref={heroWrapRef}>
              <ScoreboardHero
                data={data}
                balls={cycleBalls}
                status={status}
                latencyMs={latencyMs}
                lastEventType={lastEventType}
                compact={tab !== 'live'}
                lastUpdateAt={lastUpdateAt}
                onRetry={retry}
              />
            </div>

            <div className="centre-grid">
              <div
                className="centre-main tab-panel"
                aria-label={tab === 'live' ? 'Live match' : tab}
              >
                {tab === 'live' && !ballsLoaded && <Skeleton />}
                {tab === 'live' && ballsLoaded && (
                  <>
                    <MatchHighlights state={data.state} balls={cycleBalls} />
                    <CommentaryFeed
                      feed={feed}
                      allBalls={cycleBalls}
                      commentary={commentary}
                      commentarySources={commentarySources}
                      summaries={data.summaries ?? []}
                      curState={data.state}
                    />
                  </>
                )}

                {tab === 'scorecard' && (
                  <ScorecardView
                    state={data.state}
                    summaries={data.summaries ?? []}
                  />
                )}

                {tab === 'predict' && (
                  <>
                    <PredictionsPanel
                      matchId={matchId}
                      state={data.state}
                      user={auth.user}
                      requireLogin={auth.openAuth}
                    />
                    <LeaderboardPanel board={board} user={auth.user} compact />
                  </>
                )}

                {tab === 'leaderboard' && (
                  <LeaderboardPanel board={board} user={auth.user} />
                )}

                {tab === 'ask' && <AskPanel matchId={matchId} initialQuestion={initialQuestion} />}

                {tab === 'chat' && (
                  <ChatPanel
                    matchId={matchId}
                    chat={chat}
                    user={auth.user}
                    requireLogin={auth.openAuth}
                  />
                )}

                {tab === 'admin' && auth.user?.role === 'admin' && (
                  <AdminPanel matchId={matchId} onMatchCreated={onMatchCreated} />
                )}
              </div>

              <SideRail
                matchId={matchId}
                state={data.state}
                user={auth.user}
                board={board}
                chat={chat}
                requireLogin={auth.openAuth}
                onNavigate={onSelectTab}
                showPredictions={tab !== 'predict'}
              />
            </div>
          </>
        )}
      </main>

      <SiteFooter onOpen={onSelectTab} onHome={onHome} hideOnMobile={tab === 'chat'} />

      <MobileBottomNav activeTab={tab} onSelectTab={onSelectTab} onHome={onHome} unreadChat={unreadChat} />

      {banner && (
        <div className="wicket-banner" role="alert">{banner}</div>
      )}

      {debug && (
        <aside className="debug-panel" aria-label="Latency debug">
          <strong>Delivery latency</strong>
          <span>socket: {status}{latencyMs != null ? ` · RTT ${latencyMs} ms` : ''}</span>
          {lat.length > 0 ? (
            <span>
              last {lat[lat.length - 1]} ms · p95 {[...lat].sort((a, b) => a - b)[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))]} ms · n={lat.length}
            </span>
          ) : <span>waiting for a live ball…</span>}
          <span className="muted">Includes clock difference between server and this device.</span>
        </aside>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
