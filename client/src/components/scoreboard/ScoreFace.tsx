import { neededRate, type Ball, type InningsCard, type MatchState } from '../../cricket';
import { batterStats, bowlerStats, rate, sideVars, teamShortCode, verdict } from '../../utils/cricket';
import { TeamCrest } from '../ui/Primitives';

export interface Moment {
  kind: 'four' | 'six' | 'wicket';
  name: string;
}
const WORD = { four: 'FOUR', six: 'SIX', wicket: 'WICKET' } as const;

/** "Mumbai" of "Mumbai Mavericks". */
const city = (team: string) => team.split(' ')[0];

/**
 * The two teams at their ends, the side that batted first on the left, and between them the score of the side that bats. That side
 * stands on a line in its colour (when it is over, the winner does), so a glance tells whose score it is. FOUR, SIX
 * or WICKET stands under the score for two seconds, in the place of the overs: nothing moves and nothing else is covered.
 */
export function ScoreFace({ state: s, moment = null, small = false }: { state: MatchState; moment?: Moment | null; small?: boolean }) {
  const cur = s.innings[s.innings.length - 1],
    { winner, by } = verdict(s.result),
    lit = s.result ? winner : cur.battingTeam;
  return (
    <div className="sf">
      {s.teams.map((team, end) => {
        const inn = s.innings.find((i) => i.battingTeam === team);
        return (
          <div key={team} className={`sf-team${team === lit ? ' lit' : ''}`} style={{ order: end * 2 }}>
            <TeamCrest name={team} size={small ? 'md' : 'xl'} />
            <span className="sf-name">
              {city(team)}
              <span className="sr-only"> {team.slice(city(team).length + 1)}</span>
            </span>
            <span className="sf-code">{teamShortCode(team)}</span>
            <span className="sf-state">
              {!s.result && team === cur.battingTeam ? (
                'Batting'
              ) : inn ? (
                <>
                  <b>
                    {inn.runs}/{inn.wickets}
                  </b>{' '}
                  <span className="sf-overs">
                    ({inn.overs}
                    <span className="sf-ov"> ov</span>)
                  </span>
                </>
              ) : (
                'Yet to bat'
              )}
            </span>
          </div>
        );
      })}
      <div className="sf-mid" role={s.result ? 'status' : undefined}>
        <span className="sb-runs">
          {cur.runs}/{cur.wickets}
        </span>
        <span className="sb-overs">{s.result ? (winner ? `${city(winner)} won` : s.result) : `${cur.overs} overs`}</span>
        <span className="sf-rate" title={s.result ? undefined : 'Current run rate'}>
          {s.result ? (by ?? '\u00a0') : `CRR ${rate(cur.runRate)}`}
        </span>
        {moment && (
          <div className="sb-moment" aria-hidden="true">
            <strong>{WORD[moment.kind]}</strong>
            <span>{moment.name}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** "A. Mehta", as scorecards write it. Small phones leave the initial out. */
function ShortName({ name }: { name: string }) {
  const [first, ...rest] = name.split(' ');
  return rest.length ? (
    <>
      <span className="duo-initial">{first[0]}. </span>
      {rest.join(' ')}
    </>
  ) : (
    name
  );
}

/** The two at the crease, in the order they came in, so that only the mark moves when they cross. */
function atTheCrease(cur: InningsCard) {
  const came = (name: string) => cur.batters.findIndex((b) => b.name === name);
  return [batterStats(cur, cur.striker), batterStats(cur, cur.nonStriker)].filter((b) => !!b).sort((a, b) => came(a.name) - came(b.name));
}

/** In the lower band of the other pages: who bats, who bowls and, in a chase, what is needed. Two short lines each. */
export function CreaseLine({ state: s, ended }: { state: MatchState; ended: string | null }) {
  const cur = s.innings[s.innings.length - 1],
    bowler = bowlerStats(cur, cur.currentBowler),
    left = Math.max(0, s.oversPerInnings * 6 - cur.legalBalls),
    chasing = cur.innings === 2 && s.target !== null;
  return (
    <div className="sb-men">
      <ul aria-label={`${teamShortCode(cur.battingTeam)} batting`} style={sideVars(cur.battingTeam)}>
        {atTheCrease(cur).map((b) => (
          <li key={b.name}>
            <span className={b.name === cur.striker ? 'now' : undefined}>
              <ShortName name={b.name} />
              {b.name === cur.striker && <span className="sr-only"> on strike</span>}
            </span>
            <b>
              {b.runs}
              {b.out ? '' : '*'}
            </b>
            <span>({b.balls})</span>
          </li>
        ))}
      </ul>
      {bowler && (
        <div>
          <p>Bowling</p>
          <p>
            <ShortName name={bowler.name} />{' '}
            <b>
              {bowler.wickets}/{bowler.runs}
            </b>{' '}
            ({bowler.overs})
          </p>
        </div>
      )}
      {chasing ? (
        <div className="sb-needs">
          <p>
            {teamShortCode(cur.battingTeam)} need <b>{Math.max(0, s.target! - cur.runs)}</b> from <b>{left}</b>
          </p>
          <p>
            Target {s.target}
            {s.requiredRunRate !== null && `, ${neededRate(s.requiredRunRate, rate)} an over`}
          </p>
        </div>
      ) : (
        ended && (
          <div className="sb-needs sb-ended">
            <p>Last match</p>
            <p>{ended}</p>
          </div>
        )
      )}
    </div>
  );
}

/**
 * Under each team what it is doing: its two batters, or its last two bowlers. A dot marks the one on strike and
 * the one with the ball. The batters stay in the order they came in, so only the dot moves when they cross.
 */
export function Duel({ state: s, balls }: { state: MatchState; balls: Ball[] }) {
  const cur = s.innings[s.innings.length - 1],
    batters = atTheCrease(cur);
  const before = balls.findLast((b) => b.cycle === s.cycle && b.innings === cur.innings && b.bowler !== cur.currentBowler)?.bowler ?? null;
  const bowlers = [bowlerStats(cur, cur.currentBowler), bowlerStats(cur, before)].filter((b) => !!b);
  if (!batters.length && !bowlers.length) return null;
  const of = (team: string) =>
    team === cur.battingTeam
      ? batters.map((b) => ({
          name: b.name,
          now: b.name === cur.striker,
          what: ' on strike',
          fig: `${b.runs}${b.out ? '' : '*'}`,
          rest: `(${b.balls})`,
        }))
      : bowlers.map((b) => ({
          name: b.name,
          now: b.name === cur.currentBowler,
          what: ' bowling now',
          fig: `${b.wickets}/${b.runs}`,
          rest: `(${b.overs})`,
        }));
  return (
    <div className="duo">
      {s.teams.map((team) => (
        <div key={team} style={sideVars(team)}>
          <p className="duo-title" id={`duo-${teamShortCode(team)}`}>
            {teamShortCode(team)} {team === cur.battingTeam ? 'batting' : 'bowling'}
          </p>
          <ul aria-labelledby={`duo-${teamShortCode(team)}`}>
            {of(team).map((p) => (
              <li key={p.name} className={p.now && !s.result ? 'now' : undefined}>
                <ShortName name={p.name} />: <b>{p.fig}</b> {p.rest}
                {p.now && !s.result && <span className="sr-only">{p.what}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
