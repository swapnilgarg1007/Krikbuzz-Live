import type { Ball, MatchState, Summary } from '../../cricket';
import type { Line } from '../../hooks/useLiveMatch';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ballOutcomeText, ballVariant, computeRunningScores, ballNumber, plural } from '../../utils/cricket';
import { IconActivity, IconArrowUp, IconSparkles } from '../ui/Icons';
import { SummaryBox } from '../match/LastMatch';
import { BallChip, EmptyState } from '../ui/Primitives';

type Filter = 'all' | 'boundaries' | 'wickets';

const LATEST = 80;

/** One ball. Only the rows that change are drawn again when the next ball comes: the page lists up to 80. */
const FeedRow = memo(function FeedRow({ ball: b, text, ai, score, latest, overRuns, overWickets = 0 }: {
  ball: Ball; text?: string; ai: boolean; score?: string; latest: boolean;
  /** Set on the last ball of an over: what the over brought. */
  overRuns?: number; overWickets?: number;
}) {
  const variant = ballVariant(b);
  const innings = b.innings === 1 ? '1st' : '2nd';
  return (
    <li className="stack-sm">
      {overRuns !== undefined && (
        <div className="over-banner" role="separator">
          <strong>End of Over {b.over + 1} · {innings} Innings</strong>
          <span className="mono">{plural(overRuns, 'run')}{overWickets > 0 ? ` · ${plural(overWickets, 'wicket')}` : ''}</span>
        </div>
      )}
      <article className={`feed-item${variant === 'wicket' || variant === 'six' || variant === 'four' ? ` ${variant}` : ''}`}>
        <BallChip ball={b} latest={latest} />
        <div style={{ minWidth: 0 }}>
          <div className="feed-meta">
            <span className="feed-over">{ballNumber(b)}</span>
            <span className="muted">{innings} inns</span>
            <span><strong className="secondary">{b.bowler}</strong> to <strong className="secondary">{b.batter}</strong></span>
            {score && <span className="feed-score">{score}</span>}
            {b.wicket && <span className="pill live">{ballOutcomeText(b)}</span>}
            {!b.wicket && b.runsBat === 6 && <span className="pill lime">Six</span>}
            {!b.wicket && b.runsBat === 4 && <span className="pill lime">Four</span>}
            {ai && <span className="ai-tag"><IconSparkles size={10} /> AI</span>}
          </div>
          <p className="feed-text">{text || <span className="muted small">{ballOutcomeText(b)} — awaiting commentary…</span>}</p>
        </div>
      </article>
    </li>
  );
});

export function CommentaryFeed({ balls, lines, summaries, state }: { balls: Ball[]; lines: Record<number, Line>; summaries: Summary[]; state: MatchState }) {
  const [filter, setFilter] = useState<Filter>('all');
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
    // Wickets and boundaries are picked from the whole match, not just the latest balls.
    if (filter === 'wickets') return feed.filter((b) => b.wicket);
    if (filter === 'boundaries') return feed.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    return feed.slice(0, LATEST);
  }, [feed, filter]);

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
  };

  return (
    <div className="stack-md" ref={topRef}>
      {summaries.map((x) => <SummaryBox key={x.innings} summary={x} title={`Innings ${x.innings} summary`} />)}

      <div className="feed-toolbar">
        <div className="row-center">
          <h2 className="card-title">Ball-by-Ball Commentary</h2>
          <span className="xs muted mono">{filtered.length}</span>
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
              onClick={() => setFilter(id)}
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
          {filtered.map((b, i) => {
            const newer = filtered[i - 1];
            const over = filter === 'all' && newer && (newer.over !== b.over || newer.innings !== b.innings) ? overSummaryMap.get(`${b.innings}-${b.over}`) : undefined;
            const line = lines[b.seq];
            return <FeedRow key={b.seq} ball={b} text={line?.text} ai={line?.source === 'ai'} score={runningScores[b.seq]} latest={i === 0 && filter === 'all'}
              overRuns={over?.runs} overWickets={over?.wickets} />;
          })}
        </ol>
      )}

      {scrolledDown && (
        <button
          type="button"
          className="jump-latest-btn"
          onClick={jumpLatest}
          aria-label="Jump to latest delivery"
        >
          <IconArrowUp size={14} />
          Latest ball
        </button>
      )}
    </div>
  );
}
