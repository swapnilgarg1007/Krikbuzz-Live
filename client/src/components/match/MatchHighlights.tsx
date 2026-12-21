import { ballNumber, computePartnerships, plural } from '../../utils/cricket';
import { OverMomentum } from '../scoreboard/OverMomentum';

/**
 * Live tab summary under the scoreboard: one stats strip (last over,
 * partnership, top scorer), key moments, and runs per over. Ask and Predict
 * are reached from the navigation, so they aren't repeated here.
 */
export function MatchHighlights({ state, balls }: { state: any; balls: any[] }) {
  const cur = state.innings[state.innings.length - 1];
  const lastCompleted = [...(cur.overRuns ?? [])].reverse().find((o: any) => o.complete);
  const partnerships = computePartnerships(balls, cur.innings, state.cycle);
  const pship = partnerships.find((p) => p.active) ?? null;
  // No top scorer until someone has actually scored (avoids "0 (0) Rohan Desai*" at the start).
  const topBatter = [...(cur.batters ?? [])].filter((b: any) => b.runs > 0).sort((a: any, b: any) => b.runs - a.runs || a.balls - b.balls)[0];
  const moments = [...balls]
    .filter((b) => b.cycle === state.cycle && (b.wicket || b.runsBat === 4 || b.runsBat === 6))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 8);

  return (
    <section className="stack-md" aria-label="Match highlights">
      <div className="highlights-grid">
        <div className="highlight-tile">
          <span className="card-kicker">Last over</span>
          <div className="highlight-val">{lastCompleted ? plural(lastCompleted.runs, 'run') : '–'}</div>
          <span className="xs muted">
            {lastCompleted
              ? `Over ${lastCompleted.over + 1}${lastCompleted.wickets ? ` · ${plural(lastCompleted.wickets, 'wicket')}` : ''}`
              : 'First over in progress'}
          </span>
        </div>
        <div className="highlight-tile">
          <span className="card-kicker">Partnership</span>
          <div className="highlight-val">{pship ? `${pship.runs} (${pship.balls})` : '–'}</div>
          <span className="xs muted truncate">
            {pship ? `${pship.batters[0].split(' ')[0]} & ${pship.batters[1].split(' ')[0]}` : 'New batter in'}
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
                <span>{b.wicket ? `Wicket · ${(b.dismissed ?? b.batter).split(' ')[0]}` : `${b.runsBat === 6 ? 'Six' : 'Four'} · ${b.batter.split(' ')[0]}`}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {(cur.overRuns?.length ?? 0) > 0 && <OverMomentum overRuns={cur.overRuns} />}
    </section>
  );
}
