import { neededRate, type Ball, type MatchData } from '../../cricket';
import type { Line } from '../../hooks/useLiveMatch';
import { ballNumber, plural, rate, sideVars, teamShortCode, verdict } from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { IconSparkles, IconUsers } from '../ui/Icons';
import { PushToggle, StatusPill } from '../ui/Primitives';
import { OverTimeline } from './OverTimeline';
import { Duel, ScoreFace, type Moment } from './ScoreFace';

/**
 * The scoreboard, a band from one edge of the screen to the other: the two teams with the score between them, under
 * them who bats, this over and who bowls, then what the match needs and the newest line of commentary. `compact`
 * leaves out the players and the line, for every tab except Live.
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
  /** Stands under the score for a couple of seconds. */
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

  const pship = cur.partnerships.find((p) => p.active) ?? null;
  /** The newest ball that has its line: that comes a second after the ball. */
  const told = compact ? undefined : balls.findLast((b) => lines[b.seq]);
  const stats = (
    <span className="sb-stats">
      {s.requiredRunRate !== null && (
        <span>
          Required <b>{neededRate(s.requiredRunRate, rate)}</b>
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
    <section
      className={`sb band${compact ? ' sb-compact' : ''}${moment ? ` event-${moment.kind}` : ''}`}
      style={sideVars(verdict(s.result).winner ?? cur.battingTeam)}
      aria-label="Live match scoreboard"
    >
      <div className="sb-head">
        <div className="sb-top">
          <div className="sb-meta">
            <StatusPill status={status} finished={!!s.result} lastUpdateAt={lastUpdateAt} onRetry={onRetry} />
            <span className="sb-meta-text">Simulated {s.oversPerInnings}-over match</span>
            {!compact && data.viewers >= 2 && (
              <span className="sb-meta-text row-center">
                <IconUsers size={13} />
                <span className="tabular">{data.viewers} watching</span>
              </span>
            )}
          </div>
          <div className="sb-corner">
            <span className="sb-innings">
              Innings {cur.innings}
              <span className="wide-only"> of 2</span>
            </span>
            {!compact && <PushToggle matchId={data.match.id} cycle={s.cycle} />}
          </div>
        </div>
        <ScoreFace state={s} moment={moment} small={compact} />
      </div>

      <div className="sb-play">
        {!compact && <Duel state={s} balls={balls} />}
        <OverTimeline balls={balls} curInnings={cur} />
      </div>

      {!s.result && (
        <div className="sb-now">
          {chasing ? (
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
                  <span
                    className="sb-progress-at"
                    style={{ transform: `translateX(${Math.min(100, (cur.legalBalls / maxBalls) * 100)}%)` }}
                  >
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
              <span className="sb-status-line">{plural(ballsLeft, 'ball')} left in the innings</span>
              {stats}
            </div>
          )}
        </div>
      )}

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
