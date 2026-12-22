import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useAuth } from './hooks/useAuth';
import { useLiveMatch, type LiveEvent } from './hooks/useLiveMatch';
import { usePredictions } from './hooks/usePredictions';
import { matchHash, useRoute } from './hooks/useRoute';
import { ballNumber, plural, teamShortCode } from './utils/cricket';
import { HomePage } from './components/home/HomePage';
import { SiteFooter } from './components/layout/SiteFooter';
import { TopNav, type NavTab } from './components/layout/TopNav';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { MatchSwitcher } from './components/layout/MatchSwitcher';
import { ScoreboardHero, type Moment } from './components/scoreboard/ScoreboardHero';
import { StickyMiniScore } from './components/scoreboard/StickyMiniScore';
import { CommentaryFeed } from './components/commentary/CommentaryFeed';
import { LastMatch } from './components/match/LastMatch';
import { MatchHighlights } from './components/match/MatchHighlights';
import { ScorecardView } from './components/match/ScorecardView';
import { SideRail } from './components/match/SideRail';
import { PredictionsPanel } from './components/predictions/PredictionsPanel';
import { LeaderboardPanel } from './components/leaderboard/LeaderboardPanel';
import { ChatPanel } from './components/chat/ChatPanel';
import { AskPanel } from './components/ai/AskPanel';
import { AdminPanel } from './components/admin/AdminPanel';
import { AuthDialog } from './components/auth/AuthDialog';
import { DebugPanel } from './components/ui/DebugPanel';
import { ErrorState, Skeleton } from './components/ui/Primitives';

const TITLES: Record<NavTab, string> = { live: 'Match centre', scorecard: 'Scorecard', predict: 'Predictions', leaderboard: 'Leaderboard', ask: 'Ask the match', chat: 'Fan chat', admin: 'Admin' };
/** ?debug=1 shows how long each ball took to arrive. */
const debug = typeof window !== 'undefined' && /[?&]debug=1/.test(window.location.href);

export default function App() {
  const auth = useAuth();
  const { route, go } = useRoute();
  const [matches, setMatches] = useState<any[]>([]);
  const [question, setQuestion] = useState<string | undefined>(undefined);

  const isAdmin = auth.user?.role === 'admin';
  const loadMatches = useCallback(() => api('/matches').then((r) => setMatches(r.matches ?? [])).catch(() => {}), []);
  // Fans only ever see the demo match, so only an admin needs the list.
  useEffect(() => { if (isAdmin) loadMatches(); else setMatches([]); }, [isAdmin, loadMatches]);

  const home = route.view === 'home';
  const matchId = home ? 'demo' : route.matchId;
  const tab: NavTab | 'home' = home ? 'home' : route.tab;
  const openTab = useCallback((t: NavTab, id = matchId) => go(matchHash(id, t)), [go, matchId]);

  // Non-admins can't stay on the admin tab after logging out.
  useEffect(() => { if (tab === 'admin' && !isAdmin) openTab('live'); }, [tab, isAdmin, openTab]);
  useEffect(() => { document.title = tab === 'home' ? 'Krikbuzz Live' : `${TITLES[tab]} · Krikbuzz Live`; }, [tab]);

  return (
    <div className="app-shell">
      {/* One live connection for every page: going from Home to the match centre doesn't reload anything. */}
      <MatchPages
        key={matchId}
        matchId={matchId}
        matches={matches}
        tab={tab}
        auth={auth}
        question={question}
        onSelectMatch={(id) => openTab('live', id)}
        onMatchCreated={(id) => { loadMatches().then(() => openTab('live', id)); }}
        onSelectTab={openTab}
        onHome={() => go('#/')}
        onAsk={(q) => { setQuestion(q); openTab('ask'); }}
      />
      {auth.authOpen && !auth.user && <AuthDialog notice={auth.notice} onClose={auth.closeAuth} onAuth={auth.loginSuccess} />}
    </div>
  );
}

function MatchPages({ matchId, matches, tab, auth, question, onSelectMatch, onMatchCreated, onSelectTab, onHome, onAsk }: {
  matchId: string;
  matches: any[];
  tab: NavTab | 'home';
  auth: ReturnType<typeof useAuth>;
  question?: string;
  onSelectMatch: (id: string) => void;
  onMatchCreated: (id: string) => void;
  onSelectTab: (tab: NavTab) => void;
  onHome: () => void;
  onAsk: (question: string) => void;
}) {
  const [toast, setToast] = useState('');
  const [moment, setMoment] = useState<Moment | null>(null);
  const [banner, setBanner] = useState('');
  const [said, setSaid] = useState(''); // for screen readers: wickets, boundaries and overs, not every ball
  const [unread, setUnread] = useState(0);
  const [showMini, setShowMini] = useState(false);
  const [delays, setDelays] = useState<number[]>([]);
  const heroRef = useRef<HTMLDivElement>(null);
  const timers = useRef<Record<string, number>>({});
  const forAWhile = useCallback((key: string, ms: number, end: () => void) => { clearTimeout(timers.current[key]); timers.current[key] = window.setTimeout(end, ms); }, []);
  useEffect(() => () => { for (const t of Object.values(timers.current)) clearTimeout(t); }, []);
  const flash = useCallback((text: string) => { setToast(text); forAWhile('toast', 3500, () => setToast('')); }, [forAWhile]);

  const tabRef = useRef(tab);
  tabRef.current = tab;
  const clockRef = useRef(0);
  const scoredRef = useRef<ReturnType<typeof usePredictions>['scored']>(() => null);
  const onEvent = useCallback((e: LiveEvent) => {
    if (e.type === 'chat') { if (tabRef.current !== 'chat') setUnread((n) => n + 1); return; }
    if (e.type === 'new_match') { flash('New match starting!'); return; }
    if (e.type === 'over_scored') {
      const won = scoredRef.current(e);
      const text = `Over ${e.over + 1}: ${plural(e.runs, 'run')}`;
      flash(won ? `${text}. You picked ${won.bucket}: ${won.points ? `+${won.points} points` : 'no points'}` : text);
      setSaid(text);
      return;
    }
    const b = e.ball;
    if (debug && b.sentAt && !b.replay && !b.polled) setDelays((d) => [...d.slice(-49), Math.max(0, Math.round(Date.now() - clockRef.current - b.sentAt!))]);
    if (b.replay) return; // a ball we missed: show it, don't celebrate it
    const kind = b.wicket ? 'wicket' : b.runsBat === 6 ? 'six' : b.runsBat === 4 ? 'four' : null;
    if (!kind) return;
    const out = b.dismissed ?? b.batter;
    setMoment({ kind, name: kind === 'wicket' ? out : b.batter });
    forAWhile('moment', 2200, () => setMoment(null));
    setSaid(kind === 'wicket' ? `Wicket. ${out}, ${b.wicketKind ?? 'out'}.` : `${kind === 'six' ? 'Six' : 'Four'} by ${b.batter}.`);
    if (kind !== 'wicket') return;
    setBanner(`Wicket! ${out}, ${b.wicketKind ?? 'out'} · ${ballNumber(b)}`);
    forAWhile('banner', 3500, () => setBanner(''));
    try { navigator.vibrate?.(200); } catch { /* not supported */ }
  }, [flash, forAWhile]);

  const live = useLiveMatch(matchId, auth.user?.id ?? null, onEvent);
  clockRef.current = live.clockAheadMs;
  const { data } = live;
  const s = data?.state;
  const predictions = usePredictions(matchId, auth.user, s);
  scoredRef.current = predictions.scored;

  useEffect(() => { if (tab === 'chat') setUnread(0); }, [tab]);
  useEffect(() => {
    const onScroll = () => setShowMini(!!heroRef.current && heroRef.current.getBoundingClientRect().bottom < 70);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [tab, !!data]);

  const cur = s?.innings[s.innings.length - 1];
  const heading = s ? `${s.teams.join(' v ')}: ${tab === 'home' ? '' : TITLES[tab].toLowerCase()}` : 'Match centre';

  return (
    <>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <TopNav activeTab={tab} onSelectTab={onSelectTab} onHome={onHome} user={auth.user} onOpenAuth={auth.openAuth} onLogout={auth.logout} unreadChat={unread} />
      {tab !== 'home' && <StickyMiniScore state={s} status={live.status} visible={showMini} />}
      <p className="sr-only" aria-live="polite">{said && cur ? `${said} ${teamShortCode(cur.battingTeam)} ${cur.runs} for ${cur.wickets}.` : ''}</p>

      {tab === 'home' ? (
        <main className="main-content" id="main" tabIndex={-1}>
          <HomePage live={live} onOpen={(t = 'live') => onSelectTab(t)} onAsk={onAsk} />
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
                <button type="button" className="btn" onClick={() => onSelectMatch('demo')}>Open the live match</button>
              </div>
            ) : !data || !s ? (
              live.error ? <ErrorState msg={live.error} retry={live.reload} /> : <Skeleton />
            ) : (
              <>
                <div ref={heroRef}>
                  <ScoreboardHero data={data} balls={live.balls} status={live.status} moment={moment} compact={tab !== 'live'} lastUpdateAt={live.lastUpdateAt} onRetry={live.retry} />
                </div>
                <div className="centre-grid">
                  <div className="centre-main tab-panel" key={tab}>
                    {tab === 'live' && (
                      <>
                        {data.lastMatch && s.currentInnings === 1 && data.lastMatch.cycle === s.cycle - 1 && <LastMatch last={data.lastMatch} />}
                        <MatchHighlights state={s} balls={live.balls} />
                        <CommentaryFeed balls={live.balls} lines={live.lines} summaries={data.summaries} state={s} />
                      </>
                    )}
                    {tab === 'scorecard' && <ScorecardView state={s} summaries={data.summaries} />}
                    {tab === 'predict' && (
                      <>
                        <PredictionsPanel state={s} user={auth.user} requireLogin={auth.openAuth} predictions={predictions} />
                        <div>
                          <LeaderboardPanel board={live.board} user={auth.user} compact />
                          <button type="button" className="text-link mt-3" onClick={() => onSelectTab('leaderboard')}>Full leaderboard</button>
                        </div>
                      </>
                    )}
                    {tab === 'leaderboard' && <LeaderboardPanel board={live.board} user={auth.user} />}
                    {tab === 'ask' && <AskPanel matchId={matchId} state={s} initialQuestion={question} />}
                    {tab === 'chat' && <ChatPanel matchId={matchId} chat={live.chat} user={auth.user} requireLogin={auth.openAuth} />}
                    {tab === 'admin' && auth.user?.role === 'admin' && <AdminPanel matchId={matchId} onMatchCreated={onMatchCreated} />}
                  </div>
                  <SideRail tab={tab} matchId={matchId} state={s} user={auth.user} board={live.board} chat={live.chat} predictions={predictions} requireLogin={auth.openAuth} onNavigate={onSelectTab} />
                </div>
              </>
            )}
          </main>
        </>
      )}

      <SiteFooter onOpen={onSelectTab} onHome={onHome} hideOnMobile={tab === 'chat'} />
      <MobileBottomNav activeTab={tab} onSelectTab={onSelectTab} onHome={onHome} unreadChat={unread} />

      {/* The scoreboard shows its own WICKET; this one is for when it's out of sight. */}
      {banner && (showMini || tab === 'home') && <div className="wicket-banner" aria-hidden="true">{banner}</div>}
      {debug && <DebugPanel status={live.status} roundTripMs={live.latencyMs} clockAheadMs={live.clockAheadMs} delays={delays} />}
      {toast && <div className={`toast${tab === 'chat' ? ' on-chat' : ''}`} aria-hidden="true">{toast}</div>}
    </>
  );
}
