import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api';
import { useAsk } from './hooks/useAsk';
import { useAuth } from './hooks/useAuth';
import { useChatBox } from './hooks/useChatBox';
import { useLiveMatch, type LiveEvent } from './hooks/useLiveMatch';
import { usePredictions } from './hooks/usePredictions';
import { matchHash, useRoute } from './hooks/useRoute';
import { missedText } from './live';
import type { MatchRow } from './cricket';
import { ballNumber, plural } from './utils/cricket';
import { HomePage } from './components/home/HomePage';
import { SiteFooter } from './components/layout/SiteFooter';
import type { NavTab } from './components/layout/nav';
import { TopNav } from './components/layout/TopNav';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { MatchSwitcher } from './components/layout/MatchSwitcher';
import { ScoreboardHero } from './components/scoreboard/ScoreboardHero';
import type { Moment } from './components/scoreboard/ScoreFace';
import { StickyMiniScore } from './components/scoreboard/StickyMiniScore';
import { CommentaryFeed } from './components/commentary/CommentaryFeed';
import { LastMatch } from './components/match/LastMatch';
import { MatchHighlights } from './components/match/MatchHighlights';
import { ScorecardView } from './components/match/ScorecardView';
import { SideRail } from './components/match/SideRail';
import { PredictionsPanel } from './components/predictions/PredictionsPanel';
import { LeaderboardPanel } from './components/leaderboard/LeaderboardPanel';
import { ChatPanel } from './components/chat/ChatPanel';
import { AiPage } from './components/ai/AiPage';
import { AskPanel } from './components/ai/AskPanel';
import { AdminPanel } from './components/admin/AdminPanel';
import { AskStrip } from './components/ai/AskStrip';
import { AuthDialog } from './components/auth/AuthDialog';
import { Announcer, type News } from './components/ui/Announcer';
import { DebugPanel } from './components/ui/DebugPanel';
import { ErrorState, Skeleton } from './components/ui/Primitives';

const TITLES: Record<NavTab, string> = {
  live: 'Match centre',
  scorecard: 'Scorecard',
  predict: 'Predictions',
  leaderboard: 'Leaderboard',
  ask: 'Ask the match',
  chat: 'Fan chat',
  admin: 'Admin',
};
/** ?debug=1 shows how long each ball took to arrive. */
const debug = typeof window !== 'undefined' && /[?&]debug=1/.test(window.location.href);
const NO_MATCHES: MatchRow[] = [];
type Tab = NavTab | 'home' | 'ai';

export default function App() {
  const auth = useAuth();
  const { route, go } = useRoute();
  const [matches, setMatches] = useState<MatchRow[]>([]);

  const isAdmin = auth.user?.role === 'admin';
  const loadMatches = useCallback(
    () =>
      api('/matches')
        .then((r) => setMatches(r.matches ?? []))
        .catch(() => {}),
    [],
  );
  // Fans only ever see the demo match, so only an admin needs the list.
  useEffect(() => {
    if (isAdmin) loadMatches();
  }, [isAdmin, loadMatches]);

  const matchId = route.view === 'match' ? route.matchId : 'demo';
  const tab: Tab = route.view === 'match' ? route.tab : route.view;
  const openTab = useCallback((t: NavTab, id = matchId) => go(matchHash(id, t)), [go, matchId]);

  // Non-admins can't stay on the admin tab after logging out.
  useEffect(() => {
    if (tab === 'admin' && !isAdmin) openTab('live');
  }, [tab, isAdmin, openTab]);
  useEffect(() => {
    document.title = tab === 'home' ? 'Krikbuzz Live' : `${tab === 'ai' ? 'How the AI is checked' : TITLES[tab]} · Krikbuzz Live`;
  }, [tab]);

  return (
    <div className="app-shell">
      {/* One live connection for every page: going from Home to the match centre doesn't reload anything. */}
      <MatchPages
        key={matchId}
        matchId={matchId}
        matches={isAdmin ? matches : NO_MATCHES}
        tab={tab}
        auth={auth}
        onSelectMatch={(id) => openTab('live', id)}
        onMatchCreated={(id) => {
          loadMatches().then(() => openTab('live', id));
        }}
        onSelectTab={openTab}
      />
      {auth.authOpen && !auth.user && (
        <AuthDialog notice={auth.notice} join={auth.join} onClose={auth.closeAuth} onAuth={auth.loginSuccess} />
      )}
    </div>
  );
}

const isMatchTab = (t: Tab): t is NavTab => t !== 'home' && t !== 'ai';

function MatchPages({
  matchId,
  matches,
  tab,
  auth,
  onSelectMatch,
  onMatchCreated,
  onSelectTab,
}: {
  matchId: string;
  matches: MatchRow[];
  tab: Tab;
  auth: ReturnType<typeof useAuth>;
  onSelectMatch: (id: string) => void;
  onMatchCreated: (id: string) => void;
  onSelectTab: (tab: NavTab) => void;
}) {
  const linkTo = useCallback((page: NavTab | 'home') => (page === 'home' ? '#/' : matchHash(matchId, page)), [matchId]);
  const [toasts, setToasts] = useState<{ text: string; ms: number }[]>([]); // the first one is on show
  const [moment, setMoment] = useState<Moment | null>(null);
  const [banner, setBanner] = useState('');
  const [news, setNews] = useState<News | null>(null); // for screen readers
  const [unread, setUnread] = useState(0);
  const [showMini, setShowMini] = useState(false);
  const [delays, setDelays] = useState<number[]>([]);
  const heroRef = useRef<HTMLDivElement>(null);
  const timers = useRef<Record<string, number>>({});
  const forAWhile = useCallback((key: string, ms: number, end: () => void) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = window.setTimeout(end, ms);
  }, []);
  useEffect(
    () => () => {
      for (const t of Object.values(timers.current)) clearTimeout(t);
    },
    [],
  );
  const flash = useCallback((text: string, ms = 3500) => setToasts((q) => [...q, { text, ms }]), []);
  const toast = toasts[0];
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToasts((q) => q.slice(1)), toast.ms);
    return () => clearTimeout(t);
  }, [toast]);

  // What the handler below has to know at the moment something happens. It is filled in after every render.
  const now = useRef<{ tab: typeof tab; clockAheadMs: number; result?: string | null; picks?: ReturnType<typeof usePredictions> }>({
    tab,
    clockAheadMs: 0,
  });
  const onEvent = useCallback(
    (e: LiveEvent) => {
      if (e.type === 'chat') {
        if (now.current.tab !== 'chat') setUnread((n) => n + 1);
        return;
      }
      if (e.type === 'new_match') {
        const { result } = now.current;
        flash(`${result ? `${result}. ` : ''}New match starting!`, 6000);
        return;
      }
      if (e.type === 'missed') {
        if (e.balls.length < 2) return;
        const text = missedText(e.balls, now.current.picks?.mine);
        flash(text, 8000);
        setNews({ text, seq: e.balls[e.balls.length - 1].seq });
        return;
      }
      if (e.type === 'over_scored') {
        const won = now.current.picks?.scored(e);
        const text = `Over ${e.over + 1}: ${plural(e.runs, 'run')}`;
        if (won) flash(`${text}. You picked ${won.bucket}: ${won.points ? `+${won.points} points` : 'no points'}`); // for the others it is on the page already
        setNews({ text: `${text}.`, seq: 0 });
        return;
      }
      const b = e.ball;
      if (debug && b.sentAt && !b.replay && !b.polled)
        setDelays((d) => [...d.slice(-49), Math.max(0, Math.round(Date.now() - now.current.clockAheadMs - b.sentAt!))]);
      if (b.replay) return; // a ball we missed: show it, don't celebrate it
      const kind = b.wicket ? 'wicket' : b.runsBat === 6 ? 'six' : b.runsBat === 4 ? 'four' : null;
      if (!kind) return;
      const out = b.dismissed ?? b.batter;
      setMoment({ kind, name: kind === 'wicket' ? out : b.batter });
      forAWhile('moment', 2200, () => setMoment(null));
      setNews({
        text: kind === 'wicket' ? `Wicket. ${out}, ${b.wicketKind ?? 'out'}.` : `${kind === 'six' ? 'Six' : 'Four'} by ${b.batter}.`,
        seq: b.seq,
      });
      if (kind !== 'wicket') return;
      setBanner(`Wicket! ${out}, ${b.wicketKind ?? 'out'} · ${ballNumber(b)}`);
      forAWhile('banner', 3500, () => setBanner(''));
      // Browsers refuse (and complain about) a vibration before the fan has touched the page.
      if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(200);
    },
    [flash, forAWhile],
  );

  const live = useLiveMatch(matchId, auth.user?.id ?? null, onEvent);
  const { data } = live;
  const s = data?.state;
  const predictions = usePredictions(matchId, auth.user, s);
  // What the fan has typed, sent and asked is kept here, above the tabs.
  const chatBox = useChatBox(matchId, auth.user, live.chat, live.addChat);
  const thread = useAsk(matchId);
  useLayoutEffect(() => {
    now.current = { tab, clockAheadMs: live.clockAheadMs, result: s?.result, picks: predictions };
  });

  // Everything in the chat has been read when the fan leaves it.
  useEffect(() => (tab === 'chat' ? () => setUnread(0) : undefined), [tab]);
  const unreadChat = tab === 'chat' ? 0 : unread;
  const opened = !!data;
  useEffect(() => {
    const onScroll = () => setShowMini(!!heroRef.current && heroRef.current.getBoundingClientRect().bottom < 70);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [tab, opened]);

  const heading = s ? `${s.teams.join(' v ')}: ${isMatchTab(tab) ? TITLES[tab].toLowerCase() : ''}` : 'Match centre';

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <TopNav activeTab={tab} linkTo={linkTo} user={auth.user} onOpenAuth={auth.openAuth} onLogout={auth.logout} unreadChat={unreadChat} />
      {isMatchTab(tab) && <StickyMiniScore state={s} status={live.status} visible={showMini} />}
      <Announcer news={news} state={s} />

      {tab === 'home' ? (
        <main className="main-content" id="main" tabIndex={-1}>
          <HomePage
            live={live}
            onOpen={(t = 'live') => onSelectTab(t)}
            onAsk={(q) => {
              void thread.ask(q);
              onSelectTab('ask');
            }}
          />
        </main>
      ) : tab === 'ai' ? (
        <main className="main-content" id="main" tabIndex={-1}>
          <AiPage onOpen={onSelectTab} />
        </main>
      ) : (
        <>
          <MatchSwitcher matches={matches} matchId={matchId} onSelect={onSelectMatch} />
          <main className={`main-content${showMini ? ' has-mini' : ''}`} id="main" tabIndex={-1}>
            <h1 className="sr-only">{heading}</h1>
            {live.notFound ? (
              <div className="not-found">
                <h2>Match not found</h2>
                <p>This match doesn&apos;t exist, or it was a test match that has been removed.</p>
                <button type="button" className="btn" onClick={() => onSelectMatch('demo')}>
                  Open the live match
                </button>
              </div>
            ) : !data || !s ? (
              live.error ? (
                <ErrorState msg={live.error} retry={live.reload} />
              ) : (
                <Skeleton board={tab === 'live' ? 'live' : 'small'} />
              )
            ) : (
              <>
                <div ref={heroRef}>
                  <ScoreboardHero
                    data={data}
                    balls={live.balls}
                    lines={live.lines}
                    status={live.status}
                    moment={moment}
                    compact={tab !== 'live'}
                    lastUpdateAt={live.lastUpdateAt}
                    onRetry={live.retry}
                  />
                </div>
                <div className="centre-grid">
                  <div className="centre-main tab-panel" key={tab}>
                    {tab === 'live' && (
                      <>
                        <AskStrip state={s} thread={thread} onMore={() => onSelectTab('ask')} />
                        <MatchHighlights state={s} balls={live.balls} />
                        {data.lastMatch && s.currentInnings === 1 && data.lastMatch.cycle === s.cycle - 1 && (
                          <LastMatch last={data.lastMatch} />
                        )}
                        <CommentaryFeed balls={live.balls} lines={live.lines} summaries={data.summaries} state={s} />
                      </>
                    )}
                    {tab === 'scorecard' && <ScorecardView state={s} summaries={data.summaries} />}
                    {tab === 'predict' && (
                      <>
                        <PredictionsPanel state={s} user={auth.user} requireLogin={auth.askToJoin} predictions={predictions} />
                        <div>
                          <LeaderboardPanel board={live.board} state={live.boardState} user={auth.user} compact />
                          <button type="button" className="text-link mt-3" onClick={() => onSelectTab('leaderboard')}>
                            Full leaderboard
                          </button>
                        </div>
                      </>
                    )}
                    {tab === 'leaderboard' && (
                      <LeaderboardPanel
                        board={live.board}
                        state={live.boardState}
                        user={auth.user}
                        match={{ id: matchId, cycle: s.cycle }}
                      />
                    )}
                    {tab === 'ask' && <AskPanel state={s} thread={thread} />}
                    {tab === 'chat' && (
                      <ChatPanel chat={live.chat} state={live.chatState} box={chatBox} user={auth.user} requireLogin={auth.askToJoin} />
                    )}
                    {tab === 'admin' && auth.user?.role === 'admin' && <AdminPanel matchId={matchId} onMatchCreated={onMatchCreated} />}
                  </div>
                  <SideRail
                    tab={tab}
                    state={s}
                    user={auth.user}
                    live={live}
                    chatBox={chatBox}
                    predictions={predictions}
                    requireLogin={auth.askToJoin}
                    onNavigate={onSelectTab}
                  />
                </div>
              </>
            )}
          </main>
        </>
      )}

      <SiteFooter linkTo={linkTo} hideOnMobile={tab === 'chat'} />
      <MobileBottomNav activeTab={tab} linkTo={linkTo} unreadChat={unreadChat} />

      {/* The scoreboard shows its own WICKET; this one is for when it's out of sight. */}
      {banner && (showMini || !isMatchTab(tab)) && (
        <div className={`wicket-banner${tab === 'chat' ? ' on-chat' : ''}`} aria-hidden="true">
          {banner}
        </div>
      )}
      {debug && <DebugPanel status={live.status} roundTripMs={live.latencyMs} clockAheadMs={live.clockAheadMs} delays={delays} />}
      {toast && (
        <div className={`toast${tab === 'chat' ? ' on-chat' : ''}`} aria-hidden="true">
          {toast.text}
        </div>
      )}
    </>
  );
}
