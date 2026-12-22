import { buildMatchState } from '../cricket/scorecard.js';
import { getSummaries, type Summary } from '../ai/summary.js';
import { getCycleBalls } from './balls.js';

/** What a fan who arrives after the finish would want to know about the match that just ended. */
export interface LastMatch {
  cycle: number;
  result: string;
  innings: { team: string; runs: number; wickets: number; overs: string }[];
  topScorer: { name: string; team: string; runs: number; balls: number } | null;
  bestBowler: { name: string; team: string; wickets: number; runs: number; overs: string } | null;
  summaries: Summary[];
}

let cached: LastMatch | null = null;

/** The demo's previous match, worked out from its stored balls. Other matches don't repeat. */
export async function getLastMatch(m: { id: string; cycle: number; team_a: string; team_b: string; overs_per_innings: number }): Promise<LastMatch | null> {
  const cycle = m.cycle - 1;
  if (m.id !== 'demo' || cycle < 1) return null;
  // The second summary is written a moment after the last ball, so keep looking until it's there.
  if (cached?.cycle === cycle && cached.summaries.length >= 2) return cached;
  const s = buildMatchState(m.id, cycle, [m.team_a, m.team_b], m.overs_per_innings, await getCycleBalls(m.id, cycle), 0);
  if (!s.result) return null;
  const bat = s.innings.flatMap((i) => i.batters.map((b) => ({ name: b.name, team: i.battingTeam, runs: b.runs, balls: b.balls })))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = s.innings.flatMap((i) => i.bowlers.map((b) => ({ name: b.name, team: s.teams.find((t) => t !== i.battingTeam)!, wickets: b.wickets, runs: b.runs, overs: b.overs })))
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  cached = {
    cycle, result: s.result,
    innings: s.innings.map((i) => ({ team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs })),
    topScorer: bat?.runs ? bat : null, bestBowler: bowl?.wickets ? bowl : null,
    summaries: await getSummaries(m.id, cycle),
  };
  return cached;
}
