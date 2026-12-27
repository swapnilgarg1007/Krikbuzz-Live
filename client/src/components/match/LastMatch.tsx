import type { LastMatch as Last, Summary } from '../../cricket';
import { plural, sideVars, teamShortCode } from '../../utils/cricket';
import { IconSparkles, IconTrophy } from '../ui/Icons';

/** Only text the AI wrote is labelled AI; the highlights are always worked out by code. */
export function SummaryLabel({ source }: { source: Summary['source'] }) {
  return source === 'ai' ? (
    <span className="ai-tag">
      <IconSparkles size={10} /> AI summary
    </span>
  ) : (
    <span className="xs muted">Automatic summary</span>
  );
}

export function SummaryBox({
  summary,
  title,
  team,
  level = 2,
}: {
  summary: Summary;
  title: string;
  /** The side that batted. */
  team: string | undefined;
  level?: 2 | 3;
}) {
  const H = `h${level}` as 'h2' | 'h3';
  return (
    <article className="summary-box" style={team ? sideVars(team) : undefined}>
      <div className="row-between">
        <H className="summary-title">{title}</H>
        <SummaryLabel source={summary.source} />
      </div>
      <p className="small secondary mt-2">{summary.text}</p>
      {summary.highlights.length > 0 && (
        <ul className="summary-highlights">
          {summary.highlights.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** The match that has just finished, on show until the next one's second innings, so nobody misses how it ended. */
export function LastMatch({ last }: { last: Last }) {
  return (
    <section className="last-match" aria-labelledby="last-title">
      <h2 id="last-title" className="card-kicker">
        Last match
      </h2>
      <p className="last-result">
        <IconTrophy size={16} /> {last.result}
      </p>
      <p className="small secondary">
        {last.innings.map((i) => `${teamShortCode(i.team)} ${i.runs}/${i.wickets} (${i.overs})`).join(' · ')}
      </p>
      <dl className="last-facts">
        {last.topScorer && (
          <div>
            <dt>Top scorer</dt>
            <dd>
              {last.topScorer.name} <b>{last.topScorer.runs}</b> ({last.topScorer.balls})
            </dd>
          </div>
        )}
        {last.bestBowler && (
          <div>
            <dt>Best bowling</dt>
            <dd>
              {last.bestBowler.name}{' '}
              <b>
                {last.bestBowler.wickets}/{last.bestBowler.runs}
              </b>{' '}
              ({last.bestBowler.overs})
            </dd>
          </div>
        )}
      </dl>
      {last.summaries.length > 0 && (
        <details>
          <summary>{plural(last.summaries.length, 'innings summary').replace('summarys', 'summaries')}</summary>
          <div className="stack-md mt-3">
            {last.summaries.map((x) => (
              <SummaryBox
                key={x.innings}
                level={3}
                team={last.innings[x.innings - 1]?.team}
                summary={x}
                title={`Innings ${x.innings}: ${last.innings[x.innings - 1]?.team ?? ''}`}
              />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
