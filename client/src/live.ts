import { buildMatchState, type Ball, type MatchState } from './cricket';

/** Balls kept in memory while watching: more than any one match has. */
export const KEEP_BALLS = 600;

/** Add balls that aren't there yet, keeping them in order. Returns the same array if nothing is new. */
export function addBalls(have: Ball[], more: Ball[]): Ball[] {
  const known = new Set(have.map((b) => b.seq));
  const fresh = more.filter((b) => !known.has(b.seq) && known.add(b.seq));
  if (!fresh.length) return have;
  return [...have, ...fresh].sort((a, b) => a.seq - b.seq).slice(-KEEP_BALLS);
}

/**
 * The match after the newest ball we have, or null when we can't be certain of it: a ball
 * is missing, we don't have the match from its start, or the score the server sent with
 * the ball is not the one we get. The page then keeps the server's last word instead.
 */
export function stateFromBalls(server: MatchState, balls: Ball[]): MatchState | null {
  const last = balls[balls.length - 1];
  if (!last || last.cycle < server.cycle) return null;
  const mine = balls.filter((b) => b.cycle === last.cycle);
  const first = mine[0];
  if (last.seq - first.seq + 1 !== mine.length) return null;
  const before = balls[balls.length - mine.length - 1];
  const fromTheStart = (server.cycle === last.cycle && server.firstSeq === first.seq) || first.seq === 1 || (before?.seq === first.seq - 1 && before.cycle < last.cycle);
  if (!fromTheStart) return null;
  const state = buildMatchState(server.matchId, last.cycle, server.teams, server.oversPerInnings, mine, last.seq);
  const cur = state.innings[state.innings.length - 1], said = last.score;
  if (said && (said.innings !== cur.innings || said.runs !== cur.runs || said.wickets !== cur.wickets || said.overs !== cur.overs)) return null;
  return state;
}
