import { buildMatchState, type Ball, type MatchState } from './cricket';
import { plural } from './utils/cricket';

/** Balls kept in memory while watching: more than any one match has. */
export const KEEP_BALLS = 600;

/** Add balls that aren't there yet, keeping them in order. Returns the same array if nothing is new. */
export function addBalls(have: Ball[], more: Ball[]): Ball[] {
  const known = new Set(have.map((b) => b.seq));
  const fresh = more.filter((b) => !known.has(b.seq) && known.add(b.seq));
  if (!fresh.length) return have;
  return [...have, ...fresh].sort((a, b) => a.seq - b.seq).slice(-KEEP_BALLS);
}

/** A line of commentary. The lines of matches long gone are dropped, or a page that stays open all day would carry thousands of them. */
export function addLine<L>(have: Record<number, L>, seq: number, line: L): Record<number, L> {
  const next = { ...have, [seq]: line },
    seqs = Object.keys(next); // whole numbers come in order, the oldest first
  if (seqs.length > 2 * KEEP_BALLS) for (const old of seqs.slice(0, KEEP_BALLS)) delete next[Number(old)];
  return next;
}

/** Add chat messages that aren't there yet, oldest first. Returns the same array if nothing is new. */
export function addMessages<M extends { id: number }>(have: M[], more: M[]): M[] {
  const known = new Set(have.map((m) => m.id));
  const fresh = more.filter((m) => !known.has(m.id) && known.add(m.id));
  return fresh.length ? [...have, ...fresh].sort((a, b) => a.id - b.id).slice(-100) : have;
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
  const fromTheStart =
    (server.cycle === last.cycle && server.firstSeq === first.seq) ||
    first.seq === 1 ||
    (before?.seq === first.seq - 1 && before.cycle < last.cycle);
  if (!fromTheStart) return null;
  const state = buildMatchState(server.matchId, last.cycle, server.teams, server.oversPerInnings, mine, last.seq);
  const cur = state.innings[state.innings.length - 1],
    said = last.score;
  if (said && (said.innings !== cur.innings || said.runs !== cur.runs || said.wickets !== cur.wickets || said.overs !== cur.overs))
    return null;
  return state;
}

interface Pick {
  cycle: number;
  innings: number;
  over: number;
  points: number | null;
}
/** What happened while the fan was away: "You missed 14 balls: 1 wicket, 2 fours. Your pick on over 5: +10 points." */
export function missedText(balls: Ball[], picks: Pick[] = []): string {
  const count = (test: (b: (typeof balls)[number]) => boolean) => balls.filter(test).length;
  const wickets = count((b) => b.wicket),
    sixes = count((b) => b.runsBat === 6),
    fours = count((b) => b.runsBat === 4);
  const big = [wickets && plural(wickets, 'wicket'), sixes && plural(sixes, 'six'), fours && plural(fours, 'four')]
    .filter(Boolean)
    .join(', ');
  const newMatch = balls.length > 0 && balls[0].cycle !== balls[balls.length - 1].cycle;
  const settled = picks.filter(
    (p) => p.points !== null && balls.some((b) => b.cycle === p.cycle && b.innings === p.innings && b.over === p.over),
  );
  const points = settled.reduce((n, p) => n + p.points!, 0);
  return (
    `You missed ${plural(balls.length, 'ball')}: ${
      big ||
      `${plural(
        balls.reduce((n, b) => n + b.runsBat + b.extras, 0),
        'run',
      )}, no wicket`
    }.${newMatch ? ' A new match has started.' : ''}` +
    (settled.length
      ? ` Your ${settled.length > 1 ? `${settled.length} picks` : `pick on over ${settled[0].over + 1}`}: ${points ? `+${points} points` : 'no points'}.`
      : '')
  );
}
