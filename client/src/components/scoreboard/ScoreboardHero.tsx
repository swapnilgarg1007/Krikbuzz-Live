import {
  batterStats,
  bowlerStats,
  computePartnerships,
  teamShortCode,
} from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { IconTarget, IconTrophy, IconUsers, IconZap } from '../ui/Icons';
import { PushToggle, StatusPill, TeamCrest } from '../ui/Primitives';
import { OverTimeline } from './OverTimeline';
import { OverMomentum } from './OverMomentum';

export function ScoreboardHero({
  data,
  balls,
  status,
  latencyMs,
  lastEventType,
}: {
  data: any;
  balls: any[];
  status: ConnStatus;
  latencyMs: number | null;
  lastEventType: 'none' | 'four' | 'six' | 'wicket';
}) {
  const s = data.state;
  const cur = s.innings[s.innings.length - 1];
  const other = s.innings.length > 1 ? s.innings[0] : null;
  const bowlingTeam =
    s.teams.find((t: string) => t !== cur.battingTeam) ?? s.teams[1];
  const ballsLeft = Math.max(0, s.oversPerInnings * 6 - cur.legalBalls);
  const runsNeeded = s.target !== null ? Math.max(0, s.target - cur.runs) : null;
  const chasePct =
    s.target && cur.innings === 2
      ? Math.min(100, Math.round((cur.runs / s.target) * 100))
      : Math.min(100, Math.round((cur.legalBalls / Math.max(1, s.oversPerInnings * 6)) * 100));

  const striker = batterStats(cur, cur.striker);
  const nonStriker = batterStats(cur, cur.nonStriker);
  const bowler = bowlerStats(cur, cur.currentBowler);
  const partnerships = computePartnerships(balls, cur.innings, s.cycle);
  const activePartnership = partnerships.find((p) => p.active) ?? partnerships[partnerships.length - 1] ?? null;

  const eventClass =
    lastEventType === 'wicket'
      ? 'event-wicket'
      : lastEventType === 'six'
        ? 'event-six'
        : lastEventType === 'four'
          ? 'event-four'
          : '';

  return (
    <section className={`hero ${eventClass}`} aria-label="Live match scoreboard">
      <div className="hero-top">
        <div className="row-wrap">
          <StatusPill status={status} latencyMs={latencyMs} />
          <span className="pill">
            {s.oversPerInnings}-Over Match
          </span>
          <span className="pill orange">
            Innings {cur.innings} of 2
          </span>
          <span className="row-center xs muted">
            <IconUsers size={13} />
            <span className="tabular">{data.viewers ?? 0} watching</span>
          </span>
        </div>
        <PushToggle matchId={data.match?.id ?? 'demo'} />
      </div>

      <div className="hero-body">
        <div className="score-main" aria-live="polite" aria-atomic="true">
          <div className="team-row">
            <div className="team-identity">
              <TeamCrest name={cur.battingTeam} batting />
              <div style={{ minWidth: 0 }}>
                <div className="team-name">{cur.battingTeam}</div>
                <div className="vs-line">
                  vs {bowlingTeam} ({teamShortCode(bowlingTeam)})
                </div>
              </div>
            </div>
            {other && (
              <div style={{ textAlign: 'right' }}>
                <div className="xs muted">{teamShortCode(other.battingTeam)}</div>
                <div className="mono fw-700 small secondary">
                  {other.runs}/{other.wickets} <span className="muted">({other.overs})</span>
                </div>
              </div>
            )}
          </div>

          <div className="score-display">
            <span key={`${cur.runs}-${cur.wickets}`} className="score-num">
              {cur.runs}/{cur.wickets}
            </span>
            <span className="score-overs">
              ({cur.overs} / {s.oversPerInnings}.0 ov)
            </span>
          </div>

          <div className="metrics-row">
            <span className="metric-chip">
              CRR <strong>{cur.runRate.toFixed ? cur.runRate.toFixed(2) : cur.runRate}</strong>
            </span>
            {s.target !== null && (
              <span className="metric-chip blue">
                <IconTarget size={12} />
                Target <strong>{s.target}</strong>
              </span>
            )}
            {s.requiredRunRate !== null && !s.result && (
              <span className="metric-chip blue">
                RRR <strong>{s.requiredRunRate.toFixed ? s.requiredRunRate.toFixed(2) : s.requiredRunRate}</strong>
              </span>
            )}
            {activePartnership && (
              <span className="metric-chip">
                P&apos;ship <strong>{activePartnership.runs}</strong>
                <span className="muted">({activePartnership.balls}b)</span>
              </span>
            )}
          </div>

          {s.result ? (
            <div className="result-strip" role="status">
              <IconTrophy size={18} />
              <span>{s.result}</span>
            </div>
          ) : s.target !== null && cur.innings === 2 && runsNeeded !== null ? (
            <div className="chase-bar">
              <div className="chase-label">
                <span>
                  {teamShortCode(cur.battingTeam)} need <strong>{runsNeeded}</strong> run{runsNeeded === 1 ? '' : 's'} from{' '}
                  <strong>{ballsLeft}</strong> ball{ballsLeft === 1 ? '' : 's'}
                </span>
                <span className="mono">{chasePct}%</span>
              </div>
              <div className="track" role="progressbar" aria-valuenow={chasePct} aria-valuemin={0} aria-valuemax={100} aria-label="Chase progress">
                <div className="track-fill" style={{ width: `${chasePct}%` }} />
              </div>
            </div>
          ) : (
            <div className="chase-bar">
              <div className="chase-label">
                <span>First innings progress</span>
                <span className="mono">{cur.legalBalls} / {s.oversPerInnings * 6} legal balls</span>
              </div>
              <div className="track" role="progressbar" aria-valuenow={chasePct} aria-valuemin={0} aria-valuemax={100} aria-label="Innings progress">
                <div className="track-fill orange" style={{ width: `${chasePct}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* Active Crease Players */}
        {!s.result && (striker || nonStriker || bowler) && (
          <div className="crease-grid" aria-label="Players currently at the crease">
            {striker && (
              <div className="crease-tile striker">
                <span className="crease-role" style={{ color: 'var(--accent-text)' }}>
                  <IconZap size={11} /> On Strike
                </span>
                <div className="crease-name">{striker.name}*</div>
                <div className="crease-stat">
                  <span>{striker.runs}</span>
                  <span className="crease-sub">({striker.balls}b)</span>
                </div>
                <div className="crease-sub mono">
                  {striker.fours}×4 · {striker.sixes}×6 · SR {striker.strikeRate}
                </div>
              </div>
            )}
            {nonStriker && (
              <div className="crease-tile">
                <span className="crease-role">Non-Striker</span>
                <div className="crease-name">{nonStriker.name}</div>
                <div className="crease-stat">
                  <span>{nonStriker.runs}</span>
                  <span className="crease-sub">({nonStriker.balls}b)</span>
                </div>
                <div className="crease-sub mono">
                  {nonStriker.fours}×4 · {nonStriker.sixes}×6 · SR {nonStriker.strikeRate}
                </div>
              </div>
            )}
            {bowler && (
              <div className="crease-tile bowler">
                <span className="crease-role" style={{ color: 'var(--danger)' }}>
                  Bowling
                </span>
                <div className="crease-name">{bowler.name}</div>
                <div className="crease-stat">
                  <span>{bowler.wickets}-{bowler.runs}</span>
                  <span className="crease-sub">({bowler.overs} ov)</span>
                </div>
                <div className="crease-sub mono">
                  Econ {bowler.economy}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="hero-footer">
        <OverTimeline balls={balls} curInnings={cur} />
        <OverMomentum overRuns={cur.overRuns ?? []} />
      </div>
    </section>
  );
}
