import { howOut, type Ball, type MatchState, type Summary } from '../../cricket';
import type { Line } from '../../hooks/useLiveMatch';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ballOutcomeText, ballVariant, computeRunningScores, ballNumber, plural, sideVars, teamShortCode } from '../../utils/cricket';
import { IconActivity, IconArrowUp, IconSparkles } from '../ui/Icons';
import { SummaryBox } from '../match/LastMatch';
import { BallChip, EmptyState } from '../ui/Primitives';

type Filter = 'all' | 'boundaries' | 'wickets';

/** Balls listed at first, and how many more each time a fan asks for older ones. */
const LATEST = 20,
  OLDER = 40;

/** One ball. Only the rows that change are drawn again when the next ball comes. */
const FeedRow = memo(function FeedRow({
  ball: b,
  text,
  ai,
  score,
  latest,
  overRuns,
  overWickets = 0,
}: {
  ball: Ball;
  text?: string;
  ai: boolean;
  score?: string;
  latest: boolean;
  /** Set on the last ball of an over: what the over brought. */
  overRuns?: number;
  overWickets?: number;
}) {
  const variant = ballVariant(b);
  const big = variant === 'wicket' || variant === 'six' || variant === 'four';
  return (
    <li className="stack-sm">
      {overRuns !== undefined && (
        <div className="over-banner" role="separator">
          <strong>End of over {b.over + 1}</strong>
          <span>
            {plural(overRuns, 'run')}
            {overWickets > 0 ? `, ${plural(overWickets, 'wicket')}` : ''}
          </span>
          {score && (
            <strong className="over-total">
              {teamShortCode(b.battingTeam)} {score}
            </strong>
          )}
        </div>
      )}
      <article className={`feed-item${big ? ` ${variant}` : ''}`} style={big ? sideVars(b.battingTeam) : undefined}>
        <BallChip ball={b} latest={latest} />
        <div className="feed-body">
          <div className="feed-meta">
            <span className="feed-over">{ballNumber(b)}</span>
            <span className="feed-who">
              <strong className="secondary">{b.bowler}</strong> to <strong className="secondary">{b.batter}</strong>
            </span>
            {score && <span className="feed-score">{score}</span>}
          </div>
          {b.wicket && (
            <p className="feed-out">
              {b.dismissed ?? b.batter} <span>{howOut(b)}</span>
            </p>
          )}
          <p className="feed-text">
            {text || <span className="muted">{ballOutcomeText(b)}. The commentary is on its way…</span>}
            {ai && (
              <>
                {'\u00a0'}
                <span className="ai-tag">
                  <IconSparkles size={10} /> AI
                </span>
              </>
            )}
          </p>
        </div>
      </article>
    </li>
  );
});

export function CommentaryFeed({
  balls,
  lines,
  summaries,
  state,
}: {
  balls: Ball[];
  lines: Record<number, Line>;
  summaries: Summary[];
  state: MatchState;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(LATEST);
  const [scrolledDown, setScrolledDown] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onScroll = () => setScrolledDown(window.scrollY > 520);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const feed = useMemo(() => [...balls].reverse(), [balls]);
  const runningScores = useMemo(() => computeRunningScores(balls), [balls]);

  const filtered = useMemo(() => {
    if (filter === 'wickets') return feed.filter((b) => b.wicket);
    if (filter === 'boundaries') return feed.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    return feed;
  }, [feed, filter]);
  const rows = filtered.slice(0, shown),
    older = filtered.length - rows.length;

  const overSummaryMap = useMemo(() => {
    const m = new Map<string, { runs: number; wickets: number; complete: boolean }>();
    for (const inn of state.innings) {
      for (const o of inn.overRuns) {
        m.set(`${inn.innings}-${o.over}`, { runs: o.runs, wickets: o.wickets, complete: o.complete });
      }
    }
    return m;
  }, [state]);

  const jumpLatest = () => {
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFilter('all');
    setShown(LATEST);
  };

  return (
    <>
      {summaries.map((x) => (
        <SummaryBox key={x.innings} summary={x} team={state.innings[x.innings - 1]?.battingTeam} title={`Innings ${x.innings} summary`} />
      ))}
      <section className="feed" aria-label="Commentary" ref={topRef}>
        <div className="feed-toolbar">
          <div className="row-center">
            <h2 className="card-title">Ball-by-ball commentary</h2>
            <span className="xs muted mono" title={`${plural(filtered.length, 'ball')} in this match`}>
              {filtered.length}
            </span>
          </div>
          <div className="filter-chips" role="group" aria-label="Filter commentary">
            {(
              [
                ['all', 'All balls'],
                ['boundaries', 'Boundaries'],
                ['wickets', 'Wickets'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`filter-chip${filter === id ? ' active' : ''}`}
                aria-pressed={filter === id}
                onClick={() => {
                  setFilter(id);
                  setShown(LATEST);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<IconActivity size={18} />}
              title={filter === 'all' ? 'Waiting for the first delivery' : `No ${filter} yet`}
              description={
                filter === 'all'
                  ? 'Live deliveries will appear here in real time as they are bowled.'
                  : 'Try switching back to All balls to see the full stream.'
              }
            />
          </div>
        ) : (
          <ol className="feed-list" aria-label="Live ball-by-ball commentary">
            {rows.map((b, i) => {
              const newer = rows[i - 1];
              const over =
                filter === 'all' && newer && (newer.over !== b.over || newer.innings !== b.innings)
                  ? overSummaryMap.get(`${b.innings}-${b.over}`)
                  : undefined;
              const line = lines[b.seq];
              return (
                <FeedRow
                  key={b.seq}
                  ball={b}
                  text={line?.text}
                  ai={line?.source === 'ai'}
                  score={runningScores[b.seq]}
                  latest={i === 0 && filter === 'all'}
                  overRuns={over?.runs}
                  overWickets={over?.wickets}
                />
              );
            })}
          </ol>
        )}
        {older > 0 && (
          <button type="button" className="btn ghost older-btn" onClick={() => setShown((n) => n + OLDER)}>
            Show older balls ({older})
          </button>
        )}

        {scrolledDown && (
          <button type="button" className="jump-latest-btn" onClick={jumpLatest} aria-label="Jump to latest delivery">
            <IconArrowUp size={14} />
            Latest ball
          </button>
        )}
      </section>
    </>
  );
}
