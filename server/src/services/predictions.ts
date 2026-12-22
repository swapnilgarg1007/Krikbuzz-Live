import { realUser } from './testdata.js';
import { pool, q } from '../db.js';
import { publish } from '../bus.js';
import { bucketFor, buildMatchState, inningsOver, nextMatchOver, predictionPoints } from '../cricket/scorecard.js';
import type { Ball, Bucket } from '../cricket/types.js';
import { getCycleBalls, getMatch, getMatchState, onBallStored } from './balls.js';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export class PredictionError extends Error { constructor(public status: number, msg: string) { super(msg); } }

/**
 * Place a prediction for an over that has not started yet.
 * The match row is read FOR SHARE: insertBall() updates that row, so a ball
 * and a prediction for the same moment are serialised — no prediction can
 * slip in after the first ball of its over is stored.
 *
 * `cycle` is which match of the looping demo the fan means (default: the one being
 * played). The next match starts seconds after this one ends, so its first over
 * opens during the second innings: send { cycle: current + 1, innings: 1, over: 0 }.
 * A request that leaves `cycle` out can never land in the wrong match.
 */
export async function placePrediction(userId: number, matchId: string, innings: number, over: number, bucket: Bucket, cycle?: number) {
  // Read derived state BEFORE taking a transaction connection: doing it inside
  // would hold one pool connection while waiting for another (pool deadlock
  // under concurrent requests with a small pool).
  const state = await getMatchState(matchId);
  const nextMatch = state && cycle === state.cycle + 1 ? nextMatchOver(state) : null;
  if (nextMatch) return placeForNextMatch(userId, matchId, innings, over, bucket, cycle!);
  if (state && cycle !== undefined && cycle !== state.cycle) {
    throw new PredictionError(409, cycle < state.cycle ? 'That match is over' : "The next match opens for predictions during this match's second innings");
  }
  if (state?.result) throw new PredictionError(409, 'Match is over');
  const inn = state?.innings.find((i) => i.innings === innings);
  if (state && inn && inn.legalBalls + inn.wickets > 0 && inningsOver(inn, state.oversPerInnings)) {
    throw new PredictionError(409, `Innings ${innings} is over`);
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const m = (await c.query('SELECT cycle, overs_per_innings FROM matches WHERE id = $1 FOR SHARE', [matchId])).rows[0];
    if (!m) throw new PredictionError(404, 'Match not found');
    if (cycle !== undefined && cycle !== m.cycle) throw new PredictionError(409, 'That match has just ended');
    if (![1, 2].includes(innings)) throw new PredictionError(400, 'innings must be 1 or 2');
    if (over < 0 || over >= m.overs_per_innings) throw new PredictionError(400, `over must be between 0 and ${m.overs_per_innings - 1} (overs are 0-based: 0 is the first over)`);
    const last = (await c.query(
      'SELECT innings, over FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq DESC LIMIT 1', [matchId, m.cycle])).rows[0];
    if (last && (last.innings > innings || (last.innings === innings && last.over >= over))) {
      throw new PredictionError(409, 'Predictions for this over are locked: the over has already started');
    }
    // Fans predict the NEXT over only (the brief: "before each over ... for the next over").
    const nx = state?.nextOver;
    if (nx && (innings > nx.innings || (innings === nx.innings && over > nx.over))) {
      throw new PredictionError(409, `You can only predict the next over: innings ${nx.innings}, over ${nx.over} (0-based, shown as over ${nx.over + 1})`);
    }
    const r = await c.query(
      `INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id, match_id, cycle, innings, over) DO NOTHING RETURNING *`,
      [userId, matchId, m.cycle, innings, over, bucket]);
    if (!r.rowCount) throw new PredictionError(409, 'You already predicted this over');
    await c.query('COMMIT');
    const p = r.rows[0];
    c.release();
    return { id: p.id, matchId, cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points };
  } catch (e) {
    c.release(!(await c.query('ROLLBACK').then(() => true, () => false))); // a broken connection isn't reused
    throw e;
  }
}

/** The first over of the demo's next match. Locked, like any over, by its first ball. */
async function placeForNextMatch(userId: number, matchId: string, innings: number, over: number, bucket: Bucket, cycle: number) {
  if (innings !== 1 || over !== 0) throw new PredictionError(409, 'Only the first over of the next match is open: innings 1, over 0');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const m = (await c.query('SELECT cycle FROM matches WHERE id = $1 FOR SHARE', [matchId])).rows[0];
    // The new match may have started since the state was read: then its first ball decides.
    const started = await c.query('SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $2 LIMIT 1', [matchId, cycle]);
    if (!m || m.cycle > cycle || started.rowCount) throw new PredictionError(409, 'Predictions for this over are locked: the over has already started');
    const r = await c.query(
      `INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket) VALUES ($1,$2,$3,1,0,$4)
       ON CONFLICT (user_id, match_id, cycle, innings, over) DO NOTHING RETURNING *`, [userId, matchId, cycle, bucket]);
    if (!r.rowCount) throw new PredictionError(409, 'You already predicted this over');
    await c.query('COMMIT');
    const p = r.rows[0];
    c.release();
    return { id: p.id, matchId, cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points };
  } catch (e) {
    c.release(!(await c.query('ROLLBACK').then(() => true, () => false))); // a broken connection isn't reused
    throw e;
  }
}

/** This match's predictions, plus one already placed for the next match. */
export async function myPredictions(userId: number, matchId: string) {
  const r = await q(
    `SELECT p.* FROM predictions p JOIN matches m ON m.id = p.match_id AND p.cycle >= m.cycle
     WHERE p.user_id = $1 AND p.match_id = $2 ORDER BY p.cycle, innings, over`, [userId, matchId]);
  return r.rows.map((p) => ({ cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points, voided: p.voided }));
}

export interface BoardRow { rank: number; userId: number; name: string; points: number; predictions: number; exact: number }

/** Points, then exact picks, then who predicted first. */
const BOARD = `
  SELECT u.id, u.name, COALESCE(SUM(p.points),0)::int AS points, COUNT(p.id) FILTER (WHERE NOT p.voided)::int AS predictions,
         COUNT(*) FILTER (WHERE p.points = 10)::int AS exact,
         ROW_NUMBER() OVER (ORDER BY COALESCE(SUM(p.points),0) DESC, COUNT(*) FILTER (WHERE p.points = 10) DESC, MIN(p.created_at), u.id)::int AS rank
  FROM predictions p JOIN users u ON u.id = p.user_id
  WHERE p.match_id = $1 AND ($1 <> 'demo' OR ${realUser('u')})
  GROUP BY u.id, u.name`;
const toRow = (r: any): BoardRow => ({ rank: r.rank, userId: r.id, name: r.name, points: r.points, predictions: r.predictions, exact: r.exact });

export async function leaderboard(matchId: string, limit = 20): Promise<BoardRow[]> {
  return (await q(`${BOARD} ORDER BY rank LIMIT $2`, [matchId, limit])).rows.map(toRow);
}

/** One fan's own line, wherever they stand, and how many fans there are. */
export async function standing(matchId: string, userId: number | null) {
  const r = await q(`WITH board AS (${BOARD}) SELECT board.*, (SELECT COUNT(*)::int FROM board) AS total FROM board WHERE id = $2
    UNION ALL SELECT NULL,NULL,NULL,NULL,NULL,NULL,(SELECT COUNT(*)::int FROM board)`, [matchId, userId ?? 0]);
  const mine = r.rows.find((x) => x.id !== null);
  return { me: mine ? toRow(mine) : null, fans: r.rows[0]?.total ?? 0 };
}

/** Points for every open prediction on a finished over, in one statement. Idempotent (only points IS NULL). */
async function givePoints(matchId: string, cycle: number, innings: number, over: number, runs: number) {
  const r = await q(
    `UPDATE predictions SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
     WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND points IS NULL AND NOT voided`,
    [matchId, cycle, innings, over, ...BUCKETS.map((b) => predictionPoints(b, runs))]);
  return r.rowCount ?? 0;
}

/** Score a finished over and tell everyone. */
export async function scoreOver(matchId: string, cycle: number, innings: number, over: number) {
  const runs = Number((await q(
    'SELECT COALESCE(SUM(runs_bat + extras),0) AS runs FROM balls WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4',
    [matchId, cycle, innings, over])).rows[0].runs);
  const scored = await givePoints(matchId, cycle, innings, over, runs);
  publish({ matchId, payload: { type: 'over_scored', cycle, innings, over, runs, bucket: bucketFor(runs), scored } });
  if (scored) await publishBoard(matchId);
}

const publishBoard = async (matchId: string) => publish({ matchId, payload: { type: 'leaderboard', leaderboard: await leaderboard(matchId) } });

/**
 * Settle every prediction whose over can no longer change:
 *  - the over was bowled: it gets its points;
 *  - the over will never be bowled (all out, chase finished, or the match is over):
 *    it is voided instead of staying "pending" for ever. Voided ones score nothing
 *    and don't count on the leaderboard.
 *
 * The hook below does this as the match goes along. It also runs on every start, so an
 * over that finished just before the server stopped still gets its points.
 */
export async function settleOpen(matchId?: string) {
  const open = await q(
    `SELECT DISTINCT p.match_id, p.cycle, p.innings, p.over FROM predictions p JOIN matches m ON m.id = p.match_id
     WHERE p.points IS NULL AND NOT p.voided AND p.cycle <= m.cycle AND ($1::text IS NULL OR p.match_id = $1)`, [matchId ?? null]);
  const groups = new Map<string, any[]>();
  for (const r of open.rows) { const k = `${r.match_id} ${r.cycle}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  let scored = 0, voided = 0;
  for (const rows of groups.values()) {
    const { match_id, cycle } = rows[0];
    const m = await getMatch(match_id);
    if (!m) continue;
    const s = buildMatchState(match_id, cycle, [m.team_a, m.team_b], m.overs_per_innings, await getCycleBalls(match_id, cycle), 0);
    let changed = false;
    for (const { innings, over } of rows) {
      const inn = s.innings.find((i) => i.innings === innings);
      const o = inn?.overRuns.find((x) => x.over === over);
      const closed = cycle < m.cycle || !!s.result || s.currentInnings > innings || (!!inn && inningsOver(inn, s.oversPerInnings));
      if (o && (o.complete || closed)) { const n = await givePoints(match_id, cycle, innings, over, o.runs); scored += n; changed ||= n > 0; }
      else if (!o && closed) {
        const r = await q('UPDATE predictions SET voided = true WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND points IS NULL AND NOT voided', [match_id, cycle, innings, over]);
        voided += r.rowCount ?? 0; changed ||= !!r.rowCount;
      }
    }
    if (changed) await publishBoard(match_id);
  }
  if (!matchId && (scored || voided)) console.log(`[predictions] settled after a restart: ${scored} scored, ${voided} voided`);
  return { scored, voided };
}

/** After each ball: is an over finished (6 legal balls, or the innings ended early)? */
export function registerPredictionHooks() {
  onBallStored(async (ball: Ball) => {
    const s = await getMatchState(ball.matchId);
    const inn = s?.cycle === ball.cycle ? s.innings.find((i) => i.innings === ball.innings) : undefined;
    const inningsEnded = !!s && !!inn && (inningsOver(inn, s.oversPerInnings) || (ball.innings === 2 && !!s.result));
    if (!(ball.legal && ball.ballInOver === 6) && !inningsEnded) return;
    await scoreOver(ball.matchId, ball.cycle, ball.innings, ball.over);
    await settleOpen(ball.matchId); // overs that will never be bowled, and any missed earlier
  });
}
