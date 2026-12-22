import { useState } from 'react';
import { teamShortCode, plural } from '../../utils/cricket';
import { IconScorecard, IconSparkles } from '../ui/Icons';
import { EmptyState, TeamCrest } from '../ui/Primitives';

export function ScorecardView({
  state,
  summaries,
}: {
  state: any;
  summaries?: any[];
}) {
  const inningsList: any[] = state.innings ?? [];
  const [selected, setSelected] = useState<number>(inningsList[inningsList.length - 1]?.innings ?? 1);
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
  const maxOverRuns = Math.max(10, ...(inn.overRuns ?? []).map((o: any) => o.runs));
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

      {summary && (
        <div className="summary-box">
          <div className="row-between">
            <h3 className="card-title">
              <IconSparkles size={15} />
              Innings {summary.innings} summary
            </h3>
            <span className="ai-tag">AI · from match data</span>
          </div>
          <p className="small secondary mt-2">{summary.text}</p>
          {summary.highlights?.length > 0 && (
            <ul className="summary-highlights">
              {summary.highlights.map((h: string) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Batting Scorecard */}
      <section className="card" aria-label="Batting scorecard">
        <div className="card-head">
          <h2 className="card-title"><TeamCrest name={inn.battingTeam} size="sm" /> {inn.battingTeam} batting</h2>
          <span className="mono small fw-700">
            {inn.runs}/{inn.wickets} <span className="muted">({inn.overs} ov · RR {inn.runRate})</span>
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
                          {b.name}{b.name === inn.striker && !state.result && !b.out ? '*' : ''}
                        </div>
                        <div className="xs muted">{b.out ? b.howOut : 'not out'}</div>
                      </th>
                      <td className="fw-700">{b.runs}</td>
                      <td className="muted">{b.balls}</td>
                      <td className="muted">{b.fours}</td>
                      <td className="muted">{b.sixes}</td>
                      <td className="mono">{b.strikeRate}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No batting figures yet" />
        )}

        <div className="extras-strip mt-3">
          <span>
            Extras <strong className="mono" style={{ color: 'var(--text-primary)' }}>{inn.extras?.total ?? 0}</strong>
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
                    <td className="mono muted">{b.economy}</td>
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
                <strong>{w.wicketNumber}-{w.score}</strong>{' '}
                <span>{w.batter}</span>{' '}
                <span className="mono muted">({w.overLabel})</span>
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
                <div key={`${idx}-${p.batters.join('-')}`} className="pred-row" style={{ display: 'grid', gap: 6, justifyContent: 'stretch', alignItems: 'stretch' }}>
                  <div className="row-between">
                    <span className="small">
                      {p.batters[0]} &amp; {p.batters[1]}
                      {p.active && !state.result && (
                        <span className="pill blue" style={{ marginLeft: 8, minHeight: 18, padding: '1px 6px', fontSize: 9 }}>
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

      {/* Over-by-over chart */}
      {inn.overRuns?.length > 0 && (
        <section className="card" aria-label="Runs per over breakdown">
          <div className="card-head">
            <h2 className="card-title">Runs Per Over</h2>
            <span className="xs muted">Innings {inn.innings}</span>
          </div>
          <div className="over-chart">
            {inn.overRuns.map((o: any) => {
              const pct = Math.max(10, Math.round((o.runs / maxOverRuns) * 100));
              return (
                <div key={o.over} className="over-chart-col" title={`Over ${o.over + 1}: ${plural(o.runs, 'run')}, ${plural(o.wickets, 'wicket')}`}>
                  <span className="over-chart-val">{o.runs}</span>
                  <div
                    className={`over-chart-bar${o.wickets > 0 ? ' wicket' : o.runs >= 11 ? ' big' : ''}`}
                    style={{ height: `${Math.round(pct * 0.72)}%` }}
                  />
                  <span className="over-chart-lbl">Ov {o.over + 1}</span>
                </div>
              );
            })}
          </div>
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
              { label: 'Total Runs', a: i1.runs, b: i2.runs },
              { label: 'Run Rate', a: i1.runRate, b: i2.runRate },
              { label: 'Fours', a: i1.fours, b: i2.fours },
              { label: 'Sixes', a: i1.sixes, b: i2.sixes },
              { label: 'Extras', a: i1.extras?.total ?? 0, b: i2.extras?.total ?? 0 },
            ].map((m) => {
              const max = Math.max(1, m.a, m.b);
              return (
                <div key={m.label} className="compare-row">
                  <div className="compare-head">
                    <span className="accent fw-700">{m.a}</span>
                    <span className="muted" style={{ fontFamily: 'var(--font-sans)' }}>{m.label}</span>
                    <span className="fw-700" style={{ color: 'var(--accent-2)' }}>{m.b}</span>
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
