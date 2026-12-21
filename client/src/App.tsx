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
import { ballLabel } from './utils/cricket';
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

function notifyWicket(b: any) {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) {
    return;
  }
  const body = `${b.dismissed ?? b.batter} ${b.wicketKind ?? 'out'}${b.wicketKind === 'run out' ? '' : ` b ${b.bowler}`} (${b.over}.${b.ballInOver})`;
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
  const [allBalls, setAllBalls] = useState<any[]>([]);
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [commentarySources, setCommentarySources] = useState<Record<number, string | null>>({});
  const [chat, setChat] = useState<any[]>([]);
  const [board, setBoard] = useState<any[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [toast, setToast] = useState('');
  const [showMini, setShowMini] = useState(false);
  const [lastEventType, setLastEventType] = useState<'none' | 'four' | 'six' | 'wicket'>('none');

  const refetchTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const eventTimer = useRef<number | undefined>(undefined);
  const heroWrapRef = useRef<HTMLDivElement>(null);

  const loadState = useCallback(async () => {
    try {
      const d = await api(`/matches/${matchId}`);
      setData(d);
      setLoadErr('');
      return d;
    } catch (e: any) {
      setLoadErr(e?.message ?? 'Network error.');
      return null;
    }
  }, [matchId]);

  const loadBalls = useCallback(async (lastSeq: number) => {
    // Load up to the last ~200 balls for accurate partnerships, FOW, score-after-ball and current over timeline
    const since = Math.max(0, lastSeq - 240);
    const r = await api(`/matches/${matchId}/balls?since=${since}`).catch(() => ({ balls: [] }));
    const balls = r.balls ?? [];
    setAllBalls(balls);
    const cMap: Record<number, string> = {};
    const sMap: Record<number, string | null> = {};
    for (const b of balls) {
      if (b.commentary) cMap[b.seq] = b.commentary;
      if (b.commentarySource) sMap[b.seq] = b.commentarySource;
    }
    setCommentary(cMap);
    setCommentarySources(sMap);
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
            return next.slice(-300);
          });
          if (m.commentary) setCommentary((c) => ({ ...c, [m.seq]: m.commentary }));
          if (m.commentarySource) setCommentarySources((s) => ({ ...s, [m.seq]: m.commentarySource }));
          if (!m.replay) {
            pulseEvent(m);
            if (m.wicket) notifyWicket(m);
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
          flash(`Over ${m.over + 1} complete: ${m.runs} runs (${m.bucket})`);
          scheduleRefetch();
          break;
        case 'innings_summary':
          scheduleRefetch();
          break;
        case 'new_match':
          setAllBalls([]);
          setCommentary({});
          setCommentarySources({});
          flash('New match starting!');
          scheduleRefetch();
          break;
      }
    },
    [flash, pulseEvent, scheduleRefetch],
  );

  const { status, latencyMs } = useMatchSocketMeta(
    matchId,
    data ? data.state.lastSeq : null,
    onMessage,
  );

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
        status={status}
        latencyMs={latencyMs}
        unreadChat={unreadChat}
      />

      <StickyMiniScore state={data?.state} status={status} visible={showMini} />

      {auth.user?.role === 'admin' && (
        <MatchSwitcher matches={matches} matchId={matchId} onSelect={onSelectMatch} />
      )}

      <main className="main-content" id="main">
        {!data ? (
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
              />
            </div>

            <div className="centre-grid">
              <div
                className="centre-main tab-panel"
                aria-label={tab === 'live' ? 'Live match' : tab}
              >
                {tab === 'live' && (
                  <>
                    <MatchHighlights
                      state={data.state}
                      balls={cycleBalls}
                      board={board}
                      onNavigate={onSelectTab}
                    />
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
                    balls={cycleBalls}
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
              />
            </div>
          </>
        )}
      </main>

      <SiteFooter onOpen={onSelectTab} onHome={onHome} />

      <MobileBottomNav activeTab={tab} onSelectTab={onSelectTab} onHome={onHome} unreadChat={unreadChat} />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
