import { computePartnerships } from '../../utils/cricket';
import { IconSparkles, IconTarget, IconTrophy, IconZap } from '../ui/Icons';
import type { NavTab } from '../layout/TopNav';
import { OverMomentum } from '../scoreboard/OverMomentum';

export function MatchHighlights({
  state,
  balls,
  board,
  onNavigate,
}: {
  state: any;
  balls: any[];
  board: any[];
  onNavigate: (tab: NavTab) => void;
}) {
  const cur = state.innings[state.innings.length - 1];
  const lastCompleted = [...(cur.overRuns ?? [])].reverse().find((o: any) => o.complete) ?? cur.overRuns?.[cur.overRuns.length - 1];
  const partnerships = computePartnerships(balls, cur.innings, state.cycle);
  const currentPship = partnerships.find((p) => p.active) ?? partnerships[partnerships.length - 1];
  const topBatter = [...(cur.batters ?? [])].sort((a: any, b: any) => b.runs - a.runs)[0];
  const recentEvents = [...balls]
    .filter((b) => b.cycle === state.cycle && (b.wicket || b.runsBat === 4 || b.runsBat === 6))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 4);

  return (
    <div className="stack-md">
      <div className="highlights-grid" aria-label="Match highlights">
        <div className="highlight-tile">
          <span className="card-kicker">Last over</span>
          <div className="highlight-val">
            {lastCompleted ? `${lastCompleted.runs} runs` : '—'}
          </div>
          <span className="xs muted">
            {lastCompleted
              ? `Over ${lastCompleted.over + 1}${lastCompleted.wickets ? ` · ${lastCompleted.wickets} wkt` : ''}`
              : 'No over bowled yet'}
          </span>
        </div>

        <div className="highlight-tile">
          <span className="card-kicker">Partnership</span>
          <div className="highlight-val">
            {currentPship ? `${currentPship.runs} (${currentPship.balls}b)` : '—'}
          </div>
          <span className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {currentPship ? `${currentPship.batters[0].split(' ')[0]} & ${currentPship.batters[1].split(' ')[0]}` : 'Waiting for crease'}
          </span>
        </div>

        <div className="highlight-tile">
          <span className="card-kicker">Top scorer</span>
          <div className="highlight-val">
            {topBatter ? `${topBatter.runs} (${topBatter.balls})` : '—'}
          </div>
          <span className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {topBatter ? `${topBatter.name}${topBatter.out ? '' : '*'}` : 'Awaiting runs'}
          </span>
        </div>
      </div>

      {recentEvents.length > 0 && (
        <div className="card compact">
          <div className="row-wrap">
            <span className="card-kicker" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <IconZap size={12} /> Key moments
            </span>
            {recentEvents.map((b) => (
              <span
                key={b.seq}
                className={`pill ${b.wicket ? 'live' : b.runsBat === 6 ? 'orange' : 'blue'}`}
              >
                <span className="mono">{b.over}.{b.ballInOver}</span>
                {b.wicket ? `W · ${(b.dismissed ?? b.batter).split(' ')[0]}` : `${b.runsBat} · ${b.batter.split(' ')[0]}`}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Compact Engagement Entry Points on Home/Mobile */}
      {(cur.overRuns?.length ?? 0) > 0 && (
        <div className="highlight-tile">
          <OverMomentum overRuns={cur.overRuns} />
        </div>
      )}

      <div className="preview-grid">
        <button
          type="button"
          className="card compact"
          style={{ textAlign: 'left', cursor: 'pointer', display: 'grid', gap: 4 }}
          onClick={() => onNavigate('ask')}
        >
          <span className="row-between">
            <span className="row-center small fw-700" style={{ color: 'var(--accent-text)' }}>
              <IconSparkles size={15} /> Ask the Match AI
            </span>
            <span className="pill blue" style={{ minHeight: 20, fontSize: 10 }}>Grounded</span>
          </span>
          <span className="xs muted">
            Ask about scores, players and overs. Answers come only from this match&apos;s stored balls.
          </span>
        </button>

        <button
          type="button"
          className="card compact"
          style={{ textAlign: 'left', cursor: 'pointer', display: 'grid', gap: 4 }}
          onClick={() => onNavigate(state.nextOver ? 'predict' : 'leaderboard')}
        >
          <span className="row-between">
            <span className="row-center small fw-700" style={{ color: 'var(--accent-2)' }}>
              {state.nextOver ? <IconTarget size={15} /> : <IconTrophy size={15} />}
              {state.nextOver ? `Predict Over ${state.nextOver.over + 1}` : 'Live Leaderboard'}
            </span>
            <span className="xs mono muted">
              {board.length} player{board.length === 1 ? '' : 's'}
            </span>
          </span>
          <span className="xs muted">
            {state.nextOver
              ? 'Pick the run bucket before the first ball locks. 10 pts exact, 3 pts adjacent.'
              : board[0]
                ? `Leader: ${board[0].name} with ${board[0].points} pts.`
                : 'Be the first fan on the live prediction board.'}
          </span>
        </button>
      </div>
    </div>
  );
}
