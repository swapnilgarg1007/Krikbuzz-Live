import { buildMatchState } from '../cricket/scorecard.js';
import type { Summary } from '../ai/summary.js';
import type { LiveMatch } from './live.js';

/** What a fan who arrives after the finish would want to know about the match that just ended. */
export interface LastMatch {
  cycle: number;
  result: string;
  innings: { team: string; runs: number; wickets: number; overs: string }[];
  topScorer: { name: string; team: string; runs: number; balls: number } | null;
  bestBowler: { name: string; team: string; wickets: number; runs: number; overs: string } | null;
  summaries: Summary[];
}

/** The demo's previous match, worked out from its balls. Other matches don't repeat. */
export function getLastMatch(m: LiveMatch): LastMatch | null {
  const cycle = m.cycle - 1;
  if (m.id !== 'demo' || cycle < 1) return null;
  const s = buildMatchState(m.id, cycle, m.teams, m.oversPerInnings, m.ballsOf(cycle), 0);
  if (!s.result) return null;
  const bat = s.innings
    .flatMap((i) => i.batters.map((b) => ({ name: b.name, team: i.battingTeam, runs: b.runs, balls: b.balls })))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = s.innings
    .flatMap((i) =>
      i.bowlers.map((b) => ({
        name: b.name,
        team: s.teams.find((t) => t !== i.battingTeam)!,
        wickets: b.wickets,
        runs: b.runs,
        overs: b.overs,
      })),
    )
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  return {
    cycle,
    result: s.result,
    innings: s.innings.map((i) => ({ team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs })),
    topScorer: bat?.runs ? bat : null,
    bestBowler: bowl?.wickets ? bowl : null,
    summaries: m.summariesOf(cycle),
  };
}
