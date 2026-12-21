import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as RKeyboardEvent,
} from 'react';
import { api } from './api';
import { useAuth } from './hooks/useAuth';
import { useMatchSocketMeta } from './useMatchSocket';
import { ballLabel } from './utils/cricket';
import { TopNav, PRIMARY_NAV, ADMIN_NAV_ITEM, type NavTab } from './components/layout/TopNav';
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
  const [matchId, setMatchId] = useState('demo');
  const [matches, setMatches] = useState<any[]>([]);
  const [tab, setTab] = useState<NavTab>('live');

  const loadMatches = useCallback(() => {
    return api('/matches')
      .then((r) => setMatches(r.matches ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  // Ensure non-admins cannot stay on the admin tab after logout
  useEffect(() => {
    if (tab === 'admin' && auth.user?.role !== 'admin') setTab('live');
  }, [tab, auth.user]);

  return (
    <div className="app-shell">
      <MatchCentre
        key={matchId}
        matchId={matchId}
        matches={matches}
        onSelectMatch={(id) => {
          setMatchId(id);
          setTab('live');
        }}
        onMatchCreated={(id) => {
          loadMatches().then(() => setMatchId(id));
        }}
        tab={tab}
        onSelectTab={setTab}
        auth={auth}
      />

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
  auth,
}: {
  matchId: string;
  matches: any[];
  onSelectMatch: (id: string) => void;
  onMatchCreated: (id: string) => void;
  tab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  auth: ReturnType<typeof useAuth>;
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

  const feed = useMemo(() => {
    const cycle = data?.state?.cycle;
    const list = cycle === undefined ? allBalls : allBalls.filter((b) => b.cycle === cycle);
    return [...list].sort((a, b) => b.seq - a.seq).slice(0, 80);
  }, [allBalls, data?.state?.cycle]);

  const navItems = auth.user?.role === 'admin' ? [...PRIMARY_NAV, ADMIN_NAV_ITEM] : PRIMARY_NAV;

  const onTabKey = (e: RKeyboardEvent) => {
    const i = navItems.findIndex((t) => t.id === tab);
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % navItems.length
        : e.key === 'ArrowLeft'
          ? (i - 1 + navItems.length) % navItems.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? navItems.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onSelectTab(navItems[next].id);
    document.getElementById(`mtab-${navItems[next].id}`)?.focus();
  };

  return (
    <>
      <TopNav
        activeTab={tab}
        onSelectTab={onSelectTab}
        user={auth.user}
        onOpenAuth={auth.openAuth}
        onLogout={auth.logout}
        status={status}
        latencyMs={latencyMs}
        unreadChat={unreadChat}
      />

      <StickyMiniScore state={data?.state} status={status} visible={showMini} />

      <MatchSwitcher matches={matches} matchId={matchId} onSelect={onSelectMatch} />

      <main className="main-content">
        {!data ? (
          loadErr ? <ErrorState msg={loadErr} retry={loadState} /> : <Skeleton />
        ) : (
          <>
            <div ref={heroWrapRef}>
              <ScoreboardHero
                data={data}
                balls={allBalls}
                status={status}
                latencyMs={latencyMs}
                lastEventType={lastEventType}
              />
            </div>

            {/* Horizontally scrollable match tabs on mobile/tablet */}
            <div className="section-tabs-wrap mobile-only">
              <div
                className="section-tabs"
                role="tablist"
                aria-label="Match sections"
                onKeyDown={onTabKey}
              >
                {navItems.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`mtab-${item.id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls={`panel-${item.id}`}
                      tabIndex={active ? 0 : -1}
                      className={`tab${active ? ' active' : ''}`}
                      onClick={() => onSelectTab(item.id)}
                    >
                      {item.icon({ size: 14 })}
                      <span>{item.shortLabel}</span>
                      {item.id === 'chat' && unreadChat > 0 && tab !== 'chat' && (
                        <span className="count-badge">{unreadChat > 9 ? '9+' : unreadChat}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="centre-grid">
              <div
                className="centre-main tab-panel"
                role="tabpanel"
                id={`panel-${tab}`}
                aria-labelledby={`mtab-${tab}`}
              >
                {tab === 'live' && (
                  <>
                    <MatchHighlights
                      state={data.state}
                      balls={allBalls}
                      board={board}
                      onNavigate={onSelectTab}
                    />
                    <CommentaryFeed
                      feed={feed}
                      allBalls={allBalls}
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
                    balls={allBalls}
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

                {tab === 'ask' && <AskPanel matchId={matchId} />}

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

      <footer className="app-footer">
        <span>Krikbuzz Live · Real-Time AI Cricket Match Centre</span>
        <span className="mono">
          WS /ws?matchId={matchId} · seq {data?.state?.lastSeq ?? '—'}
        </span>
      </footer>

      <MobileBottomNav activeTab={tab} onSelectTab={onSelectTab} unreadChat={unreadChat} />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
