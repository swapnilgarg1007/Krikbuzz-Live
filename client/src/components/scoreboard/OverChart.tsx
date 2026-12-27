import { plural, sideVars } from '../../utils/cricket';

/** Runs in each over of an innings: one bar per over in the side's colour, and a W for each wicket in it. */
export function OverChart({
  overRuns,
  team,
  overs,
  section = false,
}: {
  overs: number;
  overRuns: { over: number; runs: number; wickets: number; complete: boolean }[];
  team: string;
  /** A part of the scorecard, with a heading like the others there. */
  section?: boolean;
}) {
  if (!overRuns?.length) return null;
  const max = Math.max(12, ...overRuns.map((o) => o.runs)); // so a quiet start doesn't look like a big over
  const wickets = overRuns.some((o) => o.wickets > 0);
  return (
    <figure className="overs-chart" style={sideVars(team)}>
      <figcaption className={section ? 'card-head' : 'row-between'}>
        {section ? <h2 className="card-title">Runs per over</h2> : <span className="card-kicker">Runs per over</span>}
        {wickets && (
          <span className="xs muted">
            <b className="overs-w" aria-hidden="true">
              W
            </b>{' '}
            a wicket fell
          </span>
        )}
      </figcaption>
      <div className="overs-bars" aria-hidden="true">
        {overRuns.map((o) => (
          <div
            key={o.over}
            className="overs-col"
            title={`Over ${o.over + 1}: ${plural(o.runs, 'run')}${o.wickets ? `, ${plural(o.wickets, 'wicket')}` : ''}${o.complete ? '' : ' so far'}`}
          >
            <span className="overs-w">{o.wickets > 2 ? `${o.wickets}W` : 'W'.repeat(o.wickets)}</span>
            <span className="overs-val">{o.runs}</span>
            <span className={`overs-bar${o.complete ? '' : ' open'}`} style={{ height: `${Math.round((o.runs / max) * 64)}px` }} />
            <span className="overs-lbl">{o.over + 1}</span>
          </div>
        ))}
        {/* Room for the overs still to come, so the bars don't change size as the innings goes on */}
        {Array.from({ length: Math.max(0, overs - overRuns.length) }, (_, i) => (
          <div key={`e${i}`} className="overs-col empty">
            <span className="overs-lbl">{overRuns.length + i + 1}</span>
          </div>
        ))}
      </div>
      <div className="sr-only">
        <table>
          <caption>Runs per over, {team}</caption>
          <thead>
            <tr>
              <th scope="col">Over</th>
              <th scope="col">Runs</th>
              <th scope="col">Wickets</th>
            </tr>
          </thead>
          <tbody>
            {overRuns.map((o) => (
              <tr key={o.over}>
                <th scope="row">{o.over + 1}</th>
                <td>{o.runs}</td>
                <td>{o.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
