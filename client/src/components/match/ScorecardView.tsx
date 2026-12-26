import { useState } from 'react';
import { battingOrder, type MatchState, type Summary } from '../../cricket';
import { OverChart } from '../scoreboard/OverChart';
import { SummaryBox } from './LastMatch';
import { teamShortCode, plural, rate } from '../../utils/cricket';
import { IconScorecard } from '../ui/Icons';
import { EmptyState, TeamCrest } from '../ui/Primitives';

export function ScorecardView({ state, summaries }: { state: MatchState; summaries: Summary[] }) {
  const inningsList = state.innings;
  const [selected, setSelected] = useState<number | null>(null); // null: follow the innings being played
  const inn = inningsList.find((x) => x.innings === selected) ?? inningsList[inningsList.length - 1];

  if (!inn) {
    return (
      <div className="card">
        <EmptyState icon={<IconScorecard size={18} />} title="Scorecard not available yet" />
      </div>
    );
  }

  // Built by the server from every ball, in the same reply as the total, so they always agree.
  const fow: any[] = inn.fallOfWickets ?? [];
  const partnerships: any[] = inn.partnerships ?? [];
  const summary = summaries?.find((s: any) => s.innings === inn.innings);
  const waiting = battingOrder(inn.battingTeam).filter((n) => !inn.batters.some((b) => b.name === n));
  const closed = !!state.result || inn.innings < state.currentInnings || inn.wickets >= 10 || inn.legalBalls >= state.oversPerInnings * 6;
  const i1 = inningsList[0];
  const i2 = inningsList[1];

  return (
    <div className="stack-md">
      {inningsList.length > 1 && (
        <div className="innings-switch" role="tablist" aria-label="Select innings">
          {inningsList.map((i) => (
            <button
              key={i.innings}
              type="button"
              role="tab"
              aria-selected={inn.innings === i.innings}
              className={`tab${inn.innings === i.innings ? ' active' : ''}`}
              onClick={() => setSelected(i.innings)}
            >
              {teamShortCode(i.battingTeam)} {i.runs}/{i.wickets} ({i.overs})
            </button>
          ))}
        </div>
      )}

      {summary && <SummaryBox summary={summary} title={`Innings ${summary.innings} summary`} />}

      {/* Batting Scorecard */}
      <section className="card" aria-label="Batting scorecard">
        <div className="card-head">
          <h2 className="card-title">
            <TeamCrest name={inn.battingTeam} size="sm" /> {inn.battingTeam} batting
          </h2>
          <span className="mono small fw-700 inn-total">
            {inn.runs}/{inn.wickets}{' '}
            <span className="muted">
              ({inn.overs} ov · RR {rate(inn.runRate)})
            </span>
          </span>
        </div>

        {inn.batters?.length ? (
          <div className="table-wrap">
            <table className="data-table batting">
              <caption className="sr-only">Batting scorecard for {inn.battingTeam}</caption>
              <thead>
                <tr>
                  <th scope="col">Batter</th>
                  <th scope="col">R</th>
                  <th scope="col">B</th>
                  <th scope="col">4s</th>
                  <th scope="col">6s</th>
                  <th scope="col">SR</th>
                </tr>
              </thead>
              <tbody>
                {inn.batters.map((b: any) => {
                  const isCrease = !state.result && !b.out && (b.name === inn.striker || b.name === inn.nonStriker);
                  return (
                    <tr key={b.name} className={isCrease ? 'on-crease' : undefined}>
                      <th scope="row">
                        <div className="fw-600" style={{ color: isCrease ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                          {b.name}
                          {b.name === inn.striker && !state.result && !b.out ? '*' : ''}
                        </div>
                        <div className="xs muted">{b.out ? b.howOut : 'not out'}</div>
                      </th>
                      <td className="fw-700">{b.runs}</td>
                      <td className="muted">{b.balls}</td>
                      <td className="muted">{b.fours}</td>
                      <td className="muted">{b.sixes}</td>
                      <td className="mono">{rate(b.strikeRate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No batting figures yet" />
        )}

        {inn.batters.length > 0 && waiting.length > 0 && (
          <p className="small muted yet-to-bat">
            <strong className="secondary">{closed ? 'Did not bat' : 'Yet to bat'}:</strong> {waiting.join(', ')}
          </p>
        )}

        <div className="extras-strip mt-3">
          <span>
            Extras{' '}
            <strong className="mono" style={{ color: 'var(--text-primary)' }}>
              {inn.extras?.total ?? 0}
            </strong>
          </span>
          <span className="mono muted">
            wd {inn.extras?.wd ?? 0} · nb {inn.extras?.nb ?? 0} · b {inn.extras?.b ?? 0} · lb {inn.extras?.lb ?? 0}
          </span>
        </div>
      </section>

      {/* Bowling Figures */}
      <section className="card" aria-label="Bowling figures">
        <div className="card-head">
          <h2 className="card-title">
            <TeamCrest name={state.teams.find((t: string) => t !== inn.battingTeam) ?? ''} size="sm" />
            {state.teams.find((t: string) => t !== inn.battingTeam)} bowling
          </h2>
          <span className="xs muted mono">{plural(inn.bowlers?.length ?? 0, 'bowler')}</span>
        </div>
        {inn.bowlers?.length ? (
          <div className="table-wrap">
            <table className="data-table bowling">
              <caption className="sr-only">Bowling figures in innings {inn.innings}</caption>
              <thead>
                <tr>
                  <th scope="col">Bowler</th>
                  <th scope="col">O</th>
                  <th scope="col">R</th>
                  <th scope="col">W</th>
                  <th scope="col">Econ</th>
                </tr>
              </thead>
              <tbody>
                {inn.bowlers.map((b: any) => (
                  <tr key={b.name} className={!state.result && b.name === inn.currentBowler ? 'on-crease' : undefined}>
                    <th scope="row" className="fw-600" style={{ color: 'var(--text-primary)' }}>
                      {b.name}
                    </th>
                    <td className="mono">{b.overs}</td>
                    <td>{b.runs}</td>
                    <td className="fw-700" style={{ color: b.wickets > 0 ? 'var(--accent)' : 'var(--text-primary)' }}>
                      {b.wickets}
                    </td>
                    <td className="mono muted">{rate(b.economy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No bowling figures yet" />
        )}
      </section>

      {/* Fall of Wickets */}
      {fow.length > 0 && (
        <section className="card" aria-label="Fall of wickets">
          <div className="card-head">
            <h2 className="card-title">Fall of Wickets</h2>
            <span className="xs muted mono">{fow.length}</span>
          </div>
          <div className="fow-list">
            {fow.map((w) => (
              <div key={w.wicketNumber} className="fow-chip">
                <strong>
                  {w.wicketNumber}-{w.score}
                </strong>{' '}
                <span>{w.batter}</span> <span className="mono muted">({w.overLabel})</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Partnerships */}
      {partnerships.length > 0 && (
        <section className="card" aria-label="Partnerships">
          <div className="card-head">
            <h2 className="card-title">Partnerships</h2>
            <span className="xs muted">Derived from stored deliveries</span>
          </div>
          <div className="stack-xs">
            {partnerships.map((p, idx) => {
              const maxP = Math.max(10, ...partnerships.map((x) => x.runs));
              const pct = Math.min(100, Math.max(4, Math.round((p.runs / maxP) * 100)));
              return (
                <div
                  key={`${idx}-${p.batters.join('-')}`}
                  className="pred-row"
                  style={{ display: 'grid', gap: 6, justifyContent: 'stretch', alignItems: 'stretch' }}
                >
                  <div className="row-between">
                    <span className="small">
                      {p.batters[0]} &amp; {p.batters[1]}
                      {p.active && !state.result && (
                        <span className="pill blue" style={{ marginLeft: 8, padding: '1px 6px' }}>
                          Active
                        </span>
                      )}
                    </span>
                    <span className="mono fw-700 small">
                      {p.runs} <span className="muted">({p.balls}b)</span>
                    </span>
                  </div>
                  <div className="track">
                    <div className={`track-fill${p.active ? '' : ' orange'}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {inn.overRuns.length > 0 && (
        <section className="card" aria-label="Runs per over">
          <OverChart overRuns={inn.overRuns} team={inn.battingTeam} overs={state.oversPerInnings} />
        </section>
      )}

      {/* Team Comparison when both innings have started */}
      {i1 && i2 && (
        <section className="card" aria-label="Team comparison">
          <div className="card-head">
            <h2 className="card-title">Team Comparison</h2>
            <span className="xs muted mono">
              {teamShortCode(i1.battingTeam)} vs {teamShortCode(i2.battingTeam)}
            </span>
          </div>
          <div className="stack-md">
            {[
              { label: 'Total Runs', a: i1.runs, b: i2.runs, show: String },
              { label: 'Run Rate', a: i1.runRate, b: i2.runRate, show: rate },
              { label: 'Fours', a: i1.fours, b: i2.fours, show: String },
              { label: 'Sixes', a: i1.sixes, b: i2.sixes, show: String },
              { label: 'Extras', a: i1.extras?.total ?? 0, b: i2.extras?.total ?? 0, show: String },
            ].map((m) => {
              const max = Math.max(1, m.a, m.b);
              return (
                <div key={m.label} className="compare-row">
                  <div className="compare-head">
                    <span className="accent fw-700">{m.show(m.a)}</span>
                    <span className="muted" style={{ fontFamily: 'var(--font-sans)' }}>
                      {m.label}
                    </span>
                    <span className="fw-700" style={{ color: 'var(--accent-2)' }}>
                      {m.show(m.b)}
                    </span>
                  </div>
                  <div className="compare-track">
                    <div className="compare-left">
                      <div style={{ width: `${Math.round((m.a / max) * 100)}%` }} />
                    </div>
                    <div className="compare-right">
                      <div style={{ width: `${Math.round((m.b / max) * 100)}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
