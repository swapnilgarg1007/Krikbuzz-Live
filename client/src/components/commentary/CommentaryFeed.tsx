import { useEffect, useMemo, useRef, useState } from 'react';
import { ballOutcomeText, ballVariant, computeRunningScores } from '../../utils/cricket';
import { IconActivity, IconArrowUp, IconSparkles } from '../ui/Icons';
import { BallChip, EmptyState } from '../ui/Primitives';

type Filter = 'all' | 'boundaries' | 'wickets';

export function CommentaryFeed({
  feed,
  allBalls,
  commentary,
  commentarySources,
  summaries,
  curState,
  onNewSeen,
}: {
  feed: any[];
  allBalls: any[];
  commentary: Record<number, string>;
  commentarySources: Record<number, string | null>;
  summaries: any[];
  curState: any;
  onNewSeen?: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [scrolledDown, setScrolledDown] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolledDown(y > 520);
      if (y <= 140) onNewSeen?.();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [onNewSeen]);

  const runningScores = useMemo(
    () => computeRunningScores(allBalls, curState?.cycle),
    [allBalls, curState?.cycle],
  );

  const filtered = useMemo(() => {
    if (filter === 'wickets') return feed.filter((b) => b.wicket);
    if (filter === 'boundaries') return feed.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    return feed;
  }, [feed, filter]);

  const overSummaryMap = useMemo(() => {
    const m = new Map<string, { runs: number; wickets: number; complete: boolean }>();
    for (const inn of curState?.innings ?? []) {
      for (const o of inn.overRuns ?? []) {
        m.set(`${inn.innings}-${o.over}`, { runs: o.runs, wickets: o.wickets, complete: o.complete });
      }
    }
    return m;
  }, [curState]);

  const jumpLatest = () => {
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFilter('all');
  };

  return (
    <div className="stack-md" ref={topRef}>
      {summaries?.length > 0 && (
        <div className="stack-sm">
          {summaries.map((s: any) => (
            <article key={s.innings} className="summary-box">
              <div className="row-between">
                <h3 className="card-title" style={{ color: 'var(--accent)' }}>
                  <IconSparkles size={16} />
                  Innings {s.innings} AI Summary
                </h3>
                <span className="pill blue">Grounded</span>
              </div>
              <p className="small secondary mt-2" style={{ lineHeight: 1.55 }}>{s.text}</p>
              {s.highlights?.length > 0 && (
                <ul className="summary-highlights">
                  {s.highlights.map((h: string) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}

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
            const prev = filtered[i - 1];
            const showOverHeader =
              filter === 'all' &&
              i > 0 &&
              prev &&
              (prev.over !== b.over || prev.innings !== b.innings);
            const ovInfo = overSummaryMap.get(`${b.innings}-${b.over}`);
            const variant = ballVariant(b);
            const isAi = commentarySources[b.seq] === 'ai';
            const text = commentary[b.seq];
            const scoreAfter = runningScores[b.seq];

            return (
              <li key={b.seq} className="stack-sm">
                {showOverHeader && ovInfo && (
                  <div className="over-banner" role="separator">
                    <strong>
                      End of Over {b.over + 1} · {b.innings === 1 ? '1st' : '2nd'} Innings
                    </strong>
                    <span className="mono">
                      {ovInfo.runs} run{ovInfo.runs === 1 ? '' : 's'}
                      {ovInfo.wickets > 0 ? ` · ${ovInfo.wickets} wkt` : ''}
                    </span>
                  </div>
                )}

                <article
                  className={`feed-item${
                    variant === 'wicket'
                      ? ' wicket'
                      : variant === 'six'
                        ? ' six'
                        : variant === 'four'
                          ? ' four'
                          : ''
                  }`}
                >
                  <BallChip ball={b} latest={i === 0 && filter === 'all'} />
                  <div style={{ minWidth: 0 }}>
                    <div className="feed-meta">
                      <span className="feed-over">
                        {b.over}.{b.ballInOver}
                      </span>
                      <span className="muted">
                        {b.innings === 1 ? '1st' : '2nd'} inns
                      </span>
                      <span>
                        <strong className="secondary">{b.bowler}</strong> to{' '}
                        <strong className="secondary">{b.batter}</strong>
                      </span>
                      {scoreAfter && <span className="feed-score">{scoreAfter}</span>}
                      {b.wicket && <span className="pill live">{ballOutcomeText(b)}</span>}
                      {!b.wicket && b.runsBat === 6 && <span className="pill orange">Six</span>}
                      {!b.wicket && b.runsBat === 4 && <span className="pill blue">Four</span>}
                      {isAi && (
                        <span className="pill blue" style={{ minHeight: 20, padding: '1px 7px', fontSize: 10 }}>
                          <IconSparkles size={10} /> AI
                        </span>
                      )}
                    </div>
                    <p className="feed-text">
                      {text ? (
                        text
                      ) : (
                        <span className="muted small">
                          {ballOutcomeText(b)} — awaiting commentary…
                        </span>
                      )}
                    </p>
                  </div>
                </article>
              </li>
            );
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
