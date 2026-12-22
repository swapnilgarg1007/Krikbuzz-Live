import { realUser } from './testdata.js';
import { pool, q } from '../db.js';
import { publish } from '../bus.js';
import { bucketFor, inningsOver, nextMatchOver, predictionPoints } from '../cricket/scorecard.js';
import type { Ball, Bucket } from '../cricket/types.js';
import { getMatchState, onBallStored } from './balls.js';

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
    return { id: p.id, matchId, cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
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
    return { id: p.id, matchId, cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** This match's predictions, plus one already placed for the next match. */
export async function myPredictions(userId: number, matchId: string) {
  const r = await q(
    `SELECT p.* FROM predictions p JOIN matches m ON m.id = p.match_id AND p.cycle >= m.cycle
     WHERE p.user_id = $1 AND p.match_id = $2 ORDER BY p.cycle, innings, over`, [userId, matchId]);
  return r.rows.map((p) => ({ cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points, voided: p.voided }));
}

export async function leaderboard(matchId: string, limit = 20) {
  const r = await q(
    `SELECT u.id, u.name, COALESCE(SUM(p.points),0)::int AS points, COUNT(p.id) FILTER (WHERE NOT p.voided)::int AS predictions,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND ($1 <> 'demo' OR ${realUser('u')})
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact DESC, MIN(p.created_at) ASC
     LIMIT $2`, [matchId, limit]);
  return r.rows.map((row, i) => ({ rank: i + 1, userId: row.id, name: row.name, points: row.points, predictions: row.predictions, exact: row.exact }));
}

/** Score every open prediction for a finished over. Idempotent (only points IS NULL). */
export async function scoreOver(matchId: string, cycle: number, innings: number, over: number) {
  const runs = Number((await q(
    'SELECT COALESCE(SUM(runs_bat + extras),0) AS runs FROM balls WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4',
    [matchId, cycle, innings, over])).rows[0].runs);
  const open = await q('SELECT id, bucket FROM predictions WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND points IS NULL',
    [matchId, cycle, innings, over]);
  for (const p of open.rows) {
    await q('UPDATE predictions SET points = $2 WHERE id = $1 AND points IS NULL', [p.id, predictionPoints(p.bucket, runs)]);
  }
  publish({ matchId, payload: { type: 'over_scored', innings, over, runs, bucket: bucketFor(runs), scored: open.rowCount } });
  if (open.rowCount) publish({ matchId, payload: { type: 'leaderboard', leaderboard: await leaderboard(matchId) } });
}

/**
 * Overs that will never be bowled (the innings ended early: all out, or the
 * chase finished) can't be scored, so their open predictions are voided
 * instead of staying "pending" forever. Voided predictions score nothing and
 * don't count on the leaderboard.
 */
export async function voidUnbowled(matchId: string, cycle: number, innings: number, afterOver: number) {
  const r = await q(
    `UPDATE predictions SET voided = true WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over > $4 AND points IS NULL AND NOT voided`,
    [matchId, cycle, innings, afterOver]);
  return r.rowCount ?? 0;
}

/** Void everything still open in an old cycle (the demo loops into a new match). */
export async function voidCycle(matchId: string, cycle: number) {
  await q('UPDATE predictions SET voided = true WHERE match_id=$1 AND cycle=$2 AND points IS NULL AND NOT voided', [matchId, cycle]);
}

/** After each ball: is an over finished (6 legal balls, or innings ended early)? */
export function registerPredictionHooks() {
  onBallStored(async (ball: Ball) => {
    const overComplete = ball.legal && ball.ballInOver === 6;
    const s = await getMatchState(ball.matchId);
    const inn = s?.innings.find((i) => i.innings === ball.innings);
    const inningsEnded = !!s && !!inn && (inningsOver(inn, s.oversPerInnings) || (ball.innings === 2 && !!s.result));
    if (overComplete || inningsEnded) await scoreOver(ball.matchId, ball.cycle, ball.innings, ball.over);
    if (inningsEnded) {
      const voided = await voidUnbowled(ball.matchId, ball.cycle, ball.innings, ball.over);
      if (ball.innings === 2 || s?.result) await voidCycle(ball.matchId, ball.cycle);
      if (voided) publish({ matchId: ball.matchId, payload: { type: 'leaderboard', leaderboard: await leaderboard(ball.matchId) } });
    }
  });
}
