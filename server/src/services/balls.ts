import { config } from '../config.js';
import { pool } from '../db.js';
import { publish } from '../bus.js';
import type { MatchState } from '../cricket/scorecard.js';
import { rowToBall, type Ball } from '../cricket/types.js';
import type { SimBall } from '../cricket/simulator.js';
import { doubt, getMatch, knownMatch, lane, matchesChanged, peekMatch } from './live.js';
import { Shared } from './shared.js';

const everyMatch = new Shared(
  1_000,
  async () =>
    (await pool.query('SELECT id, title, team_a, team_b, overs_per_innings, status, cycle, last_seq FROM matches ORDER BY created_at'))
      .rows,
);
export async function listMatches() {
  return (await everyMatch.get()).map((m) => ({
    id: m.id,
    title: m.title,
    teams: [m.team_a, m.team_b],
    oversPerInnings: m.overs_per_innings,
    status: m.status,
    cycle: Math.max(m.cycle, peekMatch(m.id)?.cycle ?? 0),
    lastSeq: Math.max(Number(m.last_seq), peekMatch(m.id)?.lastSeq ?? 0),
  }));
}
/** This server created or deleted matches. */
export const matchListChanged = () => {
  everyMatch.forget();
  matchesChanged();
};

/** Balls in memory are sent as they are. Older ones come from the database, and turning rows into text costs time the live feed needs: small pages. */
const OLD_PAGE = 1_000;
const oldBalls = new Shared(1_000, async (key) => {
  const [matchId, since, before] = key.split(' ');
  return (
    await pool.query(
      'SELECT * FROM (SELECT * FROM balls WHERE match_id = $1 AND seq > $2 AND seq < $3 ORDER BY seq DESC LIMIT $4) b ORDER BY seq',
      [matchId, since, before, OLD_PAGE],
    )
  ).rows.map(rowToBall);
});
/**
 * The balls after `since`, oldest first and without a gap up to the newest one. Memory has the last
 * 5,000; whoever asks for more gets those first, and the older ones in pages of 1,000 with `before`.
 */
export async function getBallsSince(matchId: string, since: number, before?: number): Promise<Ball[]> {
  const m = await getMatch(matchId);
  if (before !== undefined && before <= (m?.lastSeq ?? Infinity)) return oldBalls.get(`${matchId} ${since} ${before}`);
  return m ? (m.since(Math.max(since, m.oldest - 1)) ?? []) : oldBalls.get(`${matchId} ${since} ${Number.MAX_SAFE_INTEGER}`);
}

/** The number of the oldest ball still stored: the demo's oldest matches are dropped when the database fills up. */
const oldestStored = new Shared(60_000, async (matchId) =>
  Number((await pool.query('SELECT min(seq) AS seq FROM balls WHERE match_id = $1', [matchId])).rows[0].seq ?? 1),
);
/** Are there balls between these two that a page left out? */
export const hasOlder = async (matchId: string, since: number, first: number) =>
  first > since + 1 && (await oldestStored.get(matchId)) < first;

/** All balls of one match of the demo, which may be one played long ago. */
export async function getCycleBalls(matchId: string, cycle: number): Promise<Ball[]> {
  const m = await getMatch(matchId),
    here = m?.ballsOf(cycle) ?? [];
  // Complete if we have its first ball: the one before it is another match's, or there is none.
  if (m && (cycle === m.cycle || (here.length && m.balls[0].cycle < cycle))) return here;
  return (await pool.query('SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC', [matchId, cycle])).rows.map(
    rowToBall,
  );
}

/** The scorecard, target, next predictable over... of the match being played. */
export const getMatchState = async (matchId: string): Promise<MatchState | null> => (await getMatch(matchId))?.state ?? null;

type BallHook = (ball: Ball) => void | Promise<void>;
const hooks: BallHook[] = [];
/** Side effects after a ball is stored (predictions, commentary, push). */
export const onBallStored = (fn: BallHook) => hooks.push(fn);

/**
 * One queue per match: a ball is stored AND published before the next one starts.
 * Without it, two balls stored at the same moment (the demo loop and an admin's
 * /simulate) could be published as 12, 11, and every fan would drop ball 11 as old.
 */
const queues = new Map<string, Promise<unknown>>();
export function inOrder<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(matchId) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  queues.set(matchId, tail);
  tail.then(() => {
    if (queues.get(matchId) === tail) queues.delete(matchId);
  });
  return run;
}

/** The match moved on since the caller last looked: another writer stored a ball first. */
export class OutOfStep extends Error {
  constructor() {
    super('another ball was stored first');
  }
}

/** Store one hand-made ball (tests). The match itself is bowled by runner.ts. */
export const insertBall = (matchId: string, b: SimBall): Promise<Ball> => inOrder(matchId, () => storeAndPublish(matchId, b));

/**
 * The match's counter and the ball in one statement: both are written, or neither, in one round trip.
 * It has a name, so its text goes to the database once and not with each of the 34,000 balls a day.
 */
const STORE = `
  WITH m AS (UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 AND ($2::bigint IS NULL OR last_seq = $2) AND ($18::int IS NULL OR cycle = $18) RETURNING last_seq, cycle)
  INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler,
    runs_bat, extras, extra_type, wicket, wicket_kind, dismissed, fielder)
  SELECT $1, m.last_seq, m.cycle, $3::int, $4::int, $5::int, $6::boolean, $7, $8, $9, $10, $11::int, $12::int, $13, $14::boolean, $15, $16, $17 FROM m
  RETURNING match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler,
    runs_bat, extras, extra_type, wicket, wicket_kind, dismissed, fielder, commentary, commentary_source, created_at`;

/**
 * Store a delivery with the next sequence number, then publish it. The counter lives on
 * the match row and moves in the same statement as the insert, so seq is strictly
 * increasing and gap-free even with several writers.
 *
 * `after` is the last ball the caller knows about, and `cycle` the match it was worked out for
 * (a new one starts without a ball). If either has moved on since, nothing is stored (OutOfStep): a delivery worked out from an old situation can
 * never be written into the match.
 *
 * Call it inside inOrder().
 */
export async function storeAndPublish(matchId: string, b: SimBall, after?: number, cycle?: number): Promise<Ball> {
  const match = await knownMatch(matchId); // our copy must exist before the ball does, or it would miss it
  let ball: Ball;
  try {
    const r = await lane(matchId).query({
      name: 'store-ball',
      text: STORE,
      values: [
        matchId,
        after ?? null,
        b.innings,
        b.over,
        b.ballInOver,
        b.legal,
        b.battingTeam,
        b.batter,
        b.nonStriker,
        b.bowler,
        b.runsBat,
        b.extras,
        b.extraType,
        b.wicket,
        b.wicketKind,
        b.dismissed,
        b.fielder ?? null,
        cycle ?? null,
      ],
    });
    if (!r.rowCount) throw match && after !== undefined ? new OutOfStep() : new Error('match not found');
    ball = rowToBall(r.rows[0]);
  } catch (e) {
    doubt(matchId); // another ball may have been stored, or even this one, with only the reply lost
    throw e;
  }
  // Fan-out first: nothing below may delay the live feed.
  const known = match?.add(ball),
    state = known ? match!.stateAt(ball.seq) : null;
  const cur = state?.innings[state.innings.length - 1];
  publish({
    matchId,
    payload: {
      type: 'ball',
      ...ball,
      sentAt: Date.now(),
      score: cur ? { innings: cur.innings, runs: cur.runs, wickets: cur.wickets, overs: cur.overs, runRate: cur.runRate } : null,
      target: state?.target ?? null,
      result: state?.result ?? null,
    },
  });
  for (const h of hooks)
    Promise.resolve()
      .then(() => h(ball))
      .catch((e) => console.error('[hook]', e.message));
  return ball;
}

export const newCycle = (matchId: string, keepCycles: number, keepBytes = config.keepBallsBytes): Promise<number> =>
  inOrder(matchId, () => startCycle(matchId, keepCycles, keepBytes));

/** Only once the table is full (config.keepBallsBytes) do the oldest matches go: two for each new one, so it stops growing. */
const DROP_OLDEST = `DELETE FROM balls WHERE match_id = $1 AND cycle <= $2 AND pg_total_relation_size('balls') > $3
  AND cycle <= (SELECT min(cycle) + 1 FROM balls WHERE match_id = $1)`;

async function startCycle(matchId: string, keepCycles: number, keepBytes: number): Promise<number> {
  const match = await knownMatch(matchId);
  if (!match) throw new Error('match not found');
  // Only from the match we know about: if another server has already started the next one, that is the one to play.
  const r = await lane(matchId).query('UPDATE matches SET cycle = cycle + 1 WHERE id = $1 AND cycle = $2 RETURNING cycle', [
    matchId,
    match.cycle,
  ]);
  if (!r.rowCount) {
    doubt(matchId);
    return (await getMatch(matchId))?.cycle ?? match.cycle;
  }
  const { cycle } = r.rows[0];
  match.startCycle(cycle);
  publish({ matchId, payload: { type: 'new_match', cycle } });
  pool.query(DROP_OLDEST, [matchId, cycle - keepCycles, keepBytes]).catch((e) => console.warn('[cleanup] old balls:', e.message));
  return cycle;
}

/**
 * Every ball gets a line, even if the server stopped between storing the ball and
 * writing it: balls still without one after a while get their template line.
 */
export async function fillMissingCommentary(matchId: string, lineFor: (b: Ball) => string, olderThanSec = 0) {
  const m = await getMatch(matchId),
    before = Date.now() - olderThanSec * 1000;
  const bare = m?.ballsOf(m.cycle).filter((b) => !b.commentary && Date.parse(b.createdAt ?? '') < before) ?? [];
  for (const b of bare) await setCommentary(matchId, b.seq, lineFor(b), 'template');
  return bare.length;
}

/** `db`: a line for a ball of long ago goes another way than the live balls, which must not wait behind it. */
export async function setCommentary(
  matchId: string,
  seq: number,
  text: string,
  source: 'ai' | 'template' = 'template',
  db: typeof pool = lane(matchId),
) {
  await db.query({
    name: 'ball-line',
    text: 'UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2',
    values: [matchId, seq, text, source],
  });
  peekMatch(matchId)?.comment(seq, text, source);
  publish({ matchId, payload: { type: 'commentary', seq, text, source } });
}
