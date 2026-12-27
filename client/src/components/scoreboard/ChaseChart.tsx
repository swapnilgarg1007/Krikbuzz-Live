import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Ball, MatchState } from '../../cricket';
import { aheadText, runningTotals, sideVars, teamShortCode, totalAfter, type Total } from '../../utils/cricket';

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
/** Gridlines at round numbers: two to four of them. */
const stepFor = (top: number) => [10, 20, 25, 50, 100].find((s) => top / s <= 4.5) ?? 100;

/**
 * Both innings of a chase as running totals, ball by ball, with a dot for each wicket: is the
 * chasing side ahead of where the other one was? The line above the chart says it in words, for
 * now or for the ball under the pointer (or the arrow keys).
 */
export function ChaseChart({ state, balls }: { state: MatchState; balls: Ball[] }) {
  const [picked, setPicked] = useState<number | null>(null); // legal balls into the innings
  const [first, chase] = [1, 2].map((n) => state.innings.find((i) => i.innings === n)!);
  const max = state.oversPerInnings * 6;
  const lines = [first, chase].map((inn) =>
    runningTotals(
      balls.filter((b) => b.cycle === state.cycle && b.innings === inn.innings),
      inn,
    ),
  );
  const top = Math.max(20, first.runs, chase.runs, state.target ?? 0) * 1.08,
    step = stepFor(top);
  const x = (n: number) => (100 * n) / max,
    y = (runs: number) => 100 - (100 * runs) / top;

  const at = Math.min(picked ?? chase.legalBalls, max),
    code = { first: teamShortCode(first.battingTeam), chase: teamShortCode(chase.battingTeam) };
  const said = aheadText(
    code,
    totalAfter(lines[0], at),
    at <= chase.legalBalls ? (picked === null ? chase : totalAfter(lines[1], at)) : null,
  );

  const point = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPicked(Math.max(0, Math.min(max, Math.round((max * (e.clientX - r.left)) / r.width))));
  };
  const key = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 6, ArrowDown: -6 }[e.key];
    if (e.key === 'Escape') setPicked(null);
    if (!by) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(max, at + by)));
  };
  const path = (ts: Total[]) => ts.map((t) => `${x(t.balls)},${y(t.runs)}`).join(' ');

  return (
    <figure className="worm">
      <figcaption className="row-between">
        <span className="card-kicker">The chase</span>
        <span className="worm-keys xs muted" aria-hidden="true">
          <span className="worm-key now" style={sideVars(chase.battingTeam)} /> {code.chase}{' '}
          <span className="worm-key" style={sideVars(first.battingTeam)} /> {code.first} <span className="worm-out" /> wicket
        </span>
      </figcaption>
      <p className="worm-said">
        <span className="mono xs muted">{overs(at)} overs</span> {said}
      </p>
      <div className="worm-plot">
        <div
          className="worm-area"
          tabIndex={0}
          role="slider"
          aria-label="Compare the two innings ball by ball"
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={at}
          aria-valuetext={`After ${overs(at)} overs: ${said}`}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setPicked(null)}
          onBlur={() => setPicked(null)}
          onKeyDown={key}
        >
          {Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step).map((r) => (
            <span key={r} className="worm-grid" style={{ top: `${y(r)}%` }}>
              <span>{r}</span>
            </span>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline style={sideVars(first.battingTeam)} points={path(lines[0])} />
            <polyline className="now" style={sideVars(chase.battingTeam)} points={path(lines[1])} />
          </svg>
          {lines.flatMap((ts, i) =>
            ts
              .filter((t, j) => t.wickets > (ts[j - 1]?.wickets ?? 0))
              .map((t) => <span key={`${i}-${t.wickets}`} className="worm-out" style={{ left: `${x(t.balls)}%`, top: `${y(t.runs)}%` }} />),
          )}
          <span
            className="worm-end"
            style={{ ...sideVars(chase.battingTeam), left: `${x(chase.legalBalls)}%`, top: `${y(chase.runs)}%` }}
          />
          {picked !== null && <span className="worm-at" style={{ left: `${x(at)}%` }} />}
        </div>
        <div className="worm-overs" aria-hidden="true">
          {Array.from({ length: state.oversPerInnings }, (_, i) => i + 1)
            .filter((o) => state.oversPerInnings <= 10 || o % 2 === 0)
            .map((o) => (
              <span key={o} style={{ left: `${x(o * 6)}%` }}>
                {o}
              </span>
            ))}
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>Total after each over</caption>
          <thead>
            <tr>
              <th scope="col">Over</th>
              <th scope="col">{first.battingTeam}</th>
              <th scope="col">{chase.battingTeam}</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: state.oversPerInnings }, (_, i) => i + 1).map((o) => {
              const [a, b] = lines.map((ts) => totalAfter(ts, o * 6));
              return (
                <tr key={o}>
                  <th scope="row">{o}</th>
                  <td>
                    {a.runs}/{a.wickets}
                  </td>
                  <td>{chase.legalBalls >= o * 6 ? `${b.runs}/${b.wickets}` : 'not bowled'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
