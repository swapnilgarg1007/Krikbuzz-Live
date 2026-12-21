import {
  batterStats,
  bowlerStats,
  computePartnerships,
  teamShortCode,
} from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { IconTrophy, IconUsers } from '../ui/Icons';
import { PushToggle, StatusPill, TeamCrest } from '../ui/Primitives';
import { OverTimeline } from './OverTimeline';

/**
 * Broadcast-style score panel. Both teams are rows (batting team first), one
 * status line says what the match needs, and the crease is a small table.
 * `compact` keeps only the score and the current over, for every tab except Live.
 */
export function ScoreboardHero({
  data,
  balls,
  status,
  latencyMs,
  lastEventType,
  compact = false,
  lastUpdateAt,
  onRetry,
}: {
  data: any;
  balls: any[];
  status: ConnStatus;
  latencyMs: number | null;
  lastEventType: 'none' | 'four' | 'six' | 'wicket';
  compact?: boolean;
  lastUpdateAt?: number;
  onRetry?: () => void;
}) {
  const s = data.state;
  const cur = s.innings[s.innings.length - 1];
  const bowlingTeam = s.teams.find((t: string) => t !== cur.battingTeam) ?? s.teams[1];
  const ballsLeft = Math.max(0, s.oversPerInnings * 6 - cur.legalBalls);
  const runsNeeded = s.target !== null ? Math.max(0, s.target - cur.runs) : null;

  const striker = batterStats(cur, cur.striker);
  const nonStriker = batterStats(cur, cur.nonStriker);
  const bowler = bowlerStats(cur, cur.currentBowler);
  const partnerships = computePartnerships(balls, cur.innings, s.cycle);
  const pship = partnerships.find((p) => p.active) ?? null;

  // Team rows: batting side first, then the other side (score or "yet to bat").
  const rows = s.teams
    .map((team: string) => ({ team, inn: s.innings.find((i: any) => i.battingTeam === team) ?? null }))
    .sort((a: any, b: any) => (a.team === cur.battingTeam ? -1 : b.team === cur.battingTeam ? 1 : 0));

  const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '—');
  const statusLine = s.result
    ? null
    : cur.innings === 2 && runsNeeded !== null
      ? `${teamShortCode(cur.battingTeam)} need ${runsNeeded} run${runsNeeded === 1 ? '' : 's'} from ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'}`
      : `${teamShortCode(cur.battingTeam)} batting first · ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left in the innings`;

  const eventClass =
    lastEventType === 'wicket' ? 'event-wicket' : lastEventType === 'six' ? 'event-six' : lastEventType === 'four' ? 'event-four' : '';

  return (
    <section className={`sb ${compact ? 'sb-compact' : ''} ${eventClass}`} aria-label="Live match scoreboard">
      <div className="sb-top">
        <div className="sb-meta">
          <StatusPill status={status} latencyMs={latencyMs} lastUpdateAt={lastUpdateAt} onRetry={onRetry} />
          <span className="sb-meta-text">
            {s.oversPerInnings}-over match · Innings {cur.innings} of 2
          </span>
          {!compact && (data.viewers ?? 0) >= 2 && (
            <span className="sb-meta-text row-center">
              <IconUsers size={13} />
              <span className="tabular">{data.viewers ?? 0} watching</span>
            </span>
          )}
        </div>
        {!compact && <PushToggle matchId={data.match?.id ?? 'demo'} />}
      </div>

      <div className="sb-teams" aria-live="polite" aria-atomic="true">
        {rows.map(({ team, inn }: any) => {
          const batting = team === cur.battingTeam && !s.result;
          return (
            <div key={team} className={`sb-team${batting ? ' batting' : ''}`}>
              <TeamCrest name={team} batting={batting} size={compact ? "md" : "lg"} />
              <div className="sb-team-name">
                <span className="sb-team-full">{team}</span>
                <span className="sb-team-code">{teamShortCode(team)}</span>
              </div>
              <div className="sb-team-score">
                {inn ? (
                  <>
                    <span key={batting ? `${inn.runs}-${inn.wickets}` : undefined} className="sb-runs">
                      {inn.runs}/{inn.wickets}
                    </span>
                    <span className="sb-overs">({inn.overs}{batting ? ` / ${s.oversPerInnings}` : ''} ov)</span>
                  </>
                ) : (
                  <span className="sb-yet">Yet to bat</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {s.result ? (
        <div className="sb-result" role="status">
          <IconTrophy size={16} />
          <span>{s.result}</span>
        </div>
      ) : (
        <div className="sb-status">
          <span className="sb-status-line">{statusLine}</span>
          <span className="sb-stats">
            <span>CRR <b>{fmt(cur.runRate)}</b></span>
            {s.target !== null && <span>Target <b>{s.target}</b></span>}
            {s.requiredRunRate !== null && <span>RRR <b>{fmt(s.requiredRunRate)}</b></span>}
            {!compact && pship && <span>P&apos;ship <b>{pship.runs}</b> ({pship.balls}b)</span>}
          </span>
        </div>
      )}

      {!compact && !s.result && (striker || nonStriker || bowler) && (
        <div className="sb-crease">
          <table className="sb-table" aria-label="Batters at the crease">
            <thead>
              <tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr>
            </thead>
            <tbody>
              {[striker, nonStriker].filter(Boolean).map((b: any) => (
                <tr key={b.name} className={b.name === cur.striker ? 'on-strike' : undefined}>
                  <th scope="row">
                    {b.name}
                    {b.name === cur.striker && <span className="sr-only"> (on strike)</span>}
                    {b.name === cur.striker && <span className="strike-mark" aria-hidden="true">*</span>}
                  </th>
                  <td className="strong">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {bowler && (
            <table className="sb-table" aria-label="Current bowler">
              <thead>
                <tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{bowler.name}</th>
                  <td>{bowler.overs}</td><td>{bowler.runs}</td><td className="strong">{bowler.wickets}</td><td>{bowler.economy}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="sb-over">
        <OverTimeline balls={balls} curInnings={cur} />
      </div>
      <span className="sr-only">Bowling: {bowlingTeam}</span>
    </section>
  );
}
