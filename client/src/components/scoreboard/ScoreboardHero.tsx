import type { Ball, BatterLine, MatchData } from '../../cricket';
import type { Line } from '../../hooks/useLiveMatch';
import { ballNumber, batterStats, bowlerStats, plural, rate, teamShortCode } from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { IconSparkles, IconTrophy, IconUsers } from '../ui/Icons';
import { PushToggle, StatusPill, TeamCrest } from '../ui/Primitives';
import { OverTimeline } from './OverTimeline';

export interface Moment {
  kind: 'four' | 'six' | 'wicket';
  name: string;
}
const WORD = { four: 'FOUR', six: 'SIX', wicket: 'WICKET' } as const;

/**
 * Broadcast-style score panel. Both teams are rows (batting team first), one
 * status line says what the match needs, and the crease is a small table. Under
 * this over stands the newest line of commentary. `compact` keeps only the score and the current over, for every tab except Live.
 */
export function ScoreboardHero({
  data,
  balls,
  lines,
  status,
  moment,
  compact = false,
  lastUpdateAt,
  onRetry,
}: {
  data: MatchData;
  balls: Ball[];
  lines: Record<number, Line>;
  status: ConnStatus;
  /** Shown over the status line for a couple of seconds. */
  moment: Moment | null;
  compact?: boolean;
  lastUpdateAt?: number;
  onRetry?: () => void;
}) {
  const s = data.state;
  const cur = s.innings[s.innings.length - 1];
  const maxBalls = s.oversPerInnings * 6;
  const ballsLeft = Math.max(0, maxBalls - cur.legalBalls);
  const chasing = cur.innings === 2 && s.target !== null && !s.result;
  const need = s.target !== null ? Math.max(0, s.target - cur.runs) : 0;

  const crease = [batterStats(cur, cur.striker), batterStats(cur, cur.nonStriker)].filter(Boolean) as BatterLine[];
  const bowler = bowlerStats(cur, cur.currentBowler);
  const pship = cur.partnerships.find((p) => p.active) ?? null;
  /** The newest ball that has its line: that comes a second after the ball. */
  const told = compact ? undefined : balls.findLast((b) => lines[b.seq]);
  /** Came in after a wicket and hasn't faced a ball yet. */
  const isNew = (b: BatterLine) =>
    cur.wickets > 0 && b.balls === 0 && b.runs === 0 && cur.fallOfWickets.length > 0 && !cur.partnerships[0]?.batters.includes(b.name);

  // Team rows: batting side first, then the other side (score or "yet to bat").
  const rows = s.teams
    .map((team) => ({ team, inn: s.innings.find((i) => i.battingTeam === team) ?? null }))
    .sort((a, b) => (a.team === cur.battingTeam ? -1 : b.team === cur.battingTeam ? 1 : 0));

  const stats = (
    <span className="sb-stats">
      <span>
        Run rate <b>{rate(cur.runRate)}</b>
      </span>
      {s.requiredRunRate !== null && (
        <span>
          Required <b>{rate(s.requiredRunRate)}</b>
        </span>
      )}
      {s.target !== null && (
        <span>
          Target <b>{s.target}</b>
        </span>
      )}
      {!compact && pship && (
        <span>
          Partnership <b>{pship.runs}</b> ({pship.balls})
        </span>
      )}
    </span>
  );

  return (
    <section className={`sb${compact ? ' sb-compact' : ''}${moment ? ` event-${moment.kind}` : ''}`} aria-label="Live match scoreboard">
      <div className="sb-top">
        <div className="sb-meta">
          <StatusPill status={status} finished={!!s.result} lastUpdateAt={lastUpdateAt} onRetry={onRetry} />
          <span className="sb-meta-text">
            Simulated {s.oversPerInnings}-over match · Innings {cur.innings}
            <span className="wide-only"> of 2</span>
          </span>
          {!compact && data.viewers >= 2 && (
            <span className="sb-meta-text row-center">
              <IconUsers size={13} />
              <span className="tabular">{data.viewers} watching</span>
            </span>
          )}
        </div>
        {!compact && <PushToggle matchId={data.match.id} cycle={s.cycle} />}
      </div>

      <div className="sb-teams">
        {rows.map(({ team, inn }) => {
          const batting = team === cur.battingTeam && !s.result;
          const won = !!s.result?.startsWith(team);
          return (
            <div key={team} className={`sb-team${batting ? ' batting' : ''}${won ? ' won' : ''}`}>
              <TeamCrest name={team} size={compact ? 'md' : 'lg'} />
              <div className="sb-team-name">
                <span className="sb-team-full">{team}</span>
                <span className="sb-team-code">{teamShortCode(team)}</span>
              </div>
              <div className="sb-team-score">
                {inn ? (
                  <>
                    <span className="sb-runs">
                      {inn.runs}/{inn.wickets}
                    </span>
                    <span className="sb-overs">
                      ({inn.overs}
                      {batting ? ` / ${s.oversPerInnings}` : ''} ov)
                    </span>
                  </>
                ) : (
                  <span className="sb-yet">Yet to bat</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="sb-now">
        {s.result ? (
          <div className="sb-result" role="status">
            <IconTrophy size={16} />
            <span>{s.result}</span>
          </div>
        ) : chasing ? (
          <div className="sb-chase">
            <p className="sb-need">
              {teamShortCode(cur.battingTeam)} need <b>{need}</b> from <b>{ballsLeft}</b>
            </p>
            {stats}
            <div
              className="sb-progress"
              role="img"
              aria-label={`${cur.runs} of ${s.target} runs made, with ${cur.legalBalls} of ${maxBalls} balls used`}
            >
              <span className="sb-progress-track">
                <span
                  className="sb-progress-fill"
                  style={{ transform: `translateX(${Math.min(100, (cur.runs / s.target!) * 100) - 100}%)` }}
                />
              </span>
              <span className="sb-progress-over">
                <span className="sb-progress-at" style={{ transform: `translateX(${Math.min(100, (cur.legalBalls / maxBalls) * 100)}%)` }}>
                  <span className="sb-progress-mark" />
                </span>
              </span>
            </div>
            {!compact && (
              <p className="xs muted sb-progress-key">
                <span className="sb-key-fill" /> runs made <span className="sb-key-mark" /> balls used
              </p>
            )}
          </div>
        ) : (
          <div className="sb-status">
            <span className="sb-status-line">
              {teamShortCode(cur.battingTeam)} batting first · {plural(ballsLeft, 'ball')} left in the innings
            </span>
            {stats}
          </div>
        )}
        {moment && (
          <div className={`sb-moment ${moment.kind}`} aria-hidden="true">
            <strong>{WORD[moment.kind]}</strong>
            <span>{moment.name}</span>
          </div>
        )}
      </div>

      {!compact && !s.result && (crease.length > 0 || bowler) && (
        <div className="sb-crease">
          <table className="sb-table" aria-label="Batters at the crease">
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
              {crease.map((b) => (
                <tr key={b.name} className={b.name === cur.striker ? 'on-strike' : undefined}>
                  <th scope="row">
                    {b.name}
                    {b.name === cur.striker && (
                      <>
                        <span className="sr-only"> (on strike)</span>
                        <span className="strike-mark" aria-hidden="true">
                          *
                        </span>
                      </>
                    )}
                    {isNew(b) && <span className="new-batter">New batter</span>}
                  </th>
                  <td className="strong">{b.runs}</td>
                  <td>{b.balls}</td>
                  <td>{b.fours}</td>
                  <td>{b.sixes}</td>
                  <td>{rate(b.strikeRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {bowler && (
            <table className="sb-table" aria-label="Current bowler">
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
                <tr>
                  <th scope="row">{bowler.name}</th>
                  <td>{bowler.overs}</td>
                  <td>{bowler.runs}</td>
                  <td className="strong">{bowler.wickets}</td>
                  <td>{rate(bowler.economy)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="sb-over">
        <OverTimeline balls={balls} curInnings={cur} />
      </div>

      {told && (
        <div className="sb-line">
          <div className="feed-meta">
            <span className="feed-over">{ballNumber(told)}</span>
            <span className="feed-who">
              <strong className="secondary">{told.bowler}</strong> to <strong className="secondary">{told.batter}</strong>
            </span>
            {lines[told.seq].source === 'ai' && (
              <span className="ai-tag">
                <IconSparkles size={11} /> AI
              </span>
            )}
          </div>
          <p>{lines[told.seq].text}</p>
        </div>
      )}
    </section>
  );
}
