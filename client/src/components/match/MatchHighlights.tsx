import { ballNumber, plural } from '../../utils/cricket';
import type { Ball, MatchState } from '../../cricket';
import { ChaseChart } from '../scoreboard/ChaseChart';
import { OverChart } from '../scoreboard/OverChart';

/** As the commentary calls them. No two players share one. */
const lastName = (name: string) => name.split(' ').at(-1);

/**
 * Live tab summary under the scoreboard: one stats strip (last over, dot balls,
 * top scorer), key moments, and runs per over, or in a chase both innings as they
 * grew. Nothing the scoreboard already shows, and Ask and Predict are reached from the navigation.
 */
export function MatchHighlights({ state, balls }: { state: MatchState; balls: Ball[] }) {
  const cur = state.innings[state.innings.length - 1];
  const lastCompleted = [...(cur.overRuns ?? [])].reverse().find((o: any) => o.complete);
  // Legal balls that brought nothing, counted as "Ask the match" counts them.
  const dots = balls.filter((b) => b.cycle === state.cycle && b.innings === cur.innings && b.legal && b.runsBat + b.extras === 0).length;
  // No top scorer until someone has actually scored (avoids "0 (0) Rohan Desai*" at the start).
  const topBatter = [...(cur.batters ?? [])]
    .filter((b: any) => b.runs > 0)
    .sort((a: any, b: any) => b.runs - a.runs || a.balls - b.balls)[0];
  const moments = [...balls]
    .filter((b) => b.cycle === state.cycle && (b.wicket || b.runsBat === 4 || b.runsBat === 6))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 8);

  if (!balls.length) return null; // the tiles would only show dashes

  return (
    <section className="highlights" aria-label="Match highlights">
      <div className="highlights-grid">
        <div className="highlight-tile">
          <span className="card-kicker">Last over</span>
          <div className="highlight-val">{lastCompleted ? plural(lastCompleted.runs, 'run') : '–'}</div>
          <span className="xs muted">
            {lastCompleted
              ? `Over ${lastCompleted.over + 1}${lastCompleted.wickets ? ` · ${plural(lastCompleted.wickets, 'wicket')}` : ''}`
              : 'No over is complete yet'}
          </span>
        </div>
        <div className="highlight-tile">
          <span className="card-kicker">Dot balls</span>
          <div className="highlight-val">{cur.legalBalls ? dots : '–'}</div>
          <span className="xs muted truncate">
            {cur.legalBalls ? `${Math.round((100 * dots) / cur.legalBalls)}% of ${plural(cur.legalBalls, 'ball')}` : 'No ball yet'}
          </span>
        </div>
        <div className="highlight-tile">
          <span className="card-kicker">Top scorer</span>
          <div className="highlight-val">{topBatter ? `${topBatter.runs} (${topBatter.balls})` : '–'}</div>
          <span className="xs muted truncate">{topBatter ? `${topBatter.name}${topBatter.out ? '' : '*'}` : '–'}</span>
        </div>
      </div>

      {moments.length > 0 && (
        <div className="moments" aria-label="Key moments">
          <span className="card-kicker">Key moments</span>
          <ol className="moments-row" tabIndex={0} aria-label="Wickets and boundaries, newest first">
            {moments.map((b) => (
              <li key={b.seq} className={`moment ${b.wicket ? 'wicket' : b.runsBat === 6 ? 'six' : 'four'}`}>
                <span className="mono">{ballNumber(b)}</span>
                <span>
                  {b.wicket
                    ? `Wicket · ${lastName(b.dismissed ?? b.batter)}`
                    : `${b.runsBat === 6 ? 'Six' : 'Four'} · ${lastName(b.batter)}`}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {cur.innings === 2 ? (
        <ChaseChart state={state} balls={balls} />
      ) : (
        <OverChart overRuns={cur.overRuns} team={cur.battingTeam} overs={state.oversPerInnings} />
      )}
    </section>
  );
}
