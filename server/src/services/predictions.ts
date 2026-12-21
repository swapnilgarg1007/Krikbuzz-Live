import { pool, q } from '../db.js';
import { publish } from '../bus.js';
import { bucketFor, predictionPoints } from '../cricket/scorecard.js';
import type { Ball, Bucket } from '../cricket/types.js';
import { getMatchState, onBallStored } from './balls.js';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export class PredictionError extends Error { constructor(public status: number, msg: string) { super(msg); } }

/**
 * Place a prediction for an over that has not started yet.
 * The match row is read FOR SHARE: insertBall() updates that row, so a ball
 * and a prediction for the same moment are serialised — no prediction can
 * slip in after the first ball of its over is stored.
 */
export async function placePrediction(userId: number, matchId: string, innings: number, over: number, bucket: Bucket) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const m = (await c.query('SELECT cycle, overs_per_innings FROM matches WHERE id = $1 FOR SHARE', [matchId])).rows[0];
    if (!m) throw new PredictionError(404, 'Match not found');
    if (![1, 2].includes(innings)) throw new PredictionError(400, 'innings must be 1 or 2');
    if (over < 0 || over >= m.overs_per_innings) throw new PredictionError(400, `over must be between 0 and ${m.overs_per_innings - 1}`);
    const last = (await c.query(
      'SELECT innings, over FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq DESC LIMIT 1', [matchId, m.cycle])).rows[0];
    if (last && (last.innings > innings || (last.innings === innings && last.over >= over))) {
      throw new PredictionError(409, 'Predictions for this over are locked: the over has already started');
    }
    const state = await getMatchState(matchId);
    if (state?.result) throw new PredictionError(409, 'Match is over');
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

export async function myPredictions(userId: number, matchId: string) {
  const r = await q(
    `SELECT p.* FROM predictions p JOIN matches m ON m.id = p.match_id AND m.cycle = p.cycle
     WHERE p.user_id = $1 AND p.match_id = $2 ORDER BY innings, over`, [userId, matchId]);
  return r.rows.map((p) => ({ innings: p.innings, over: p.over, bucket: p.bucket, points: p.points }));
}

export async function leaderboard(matchId: string, limit = 20) {
  const r = await q(
    `SELECT u.id, u.name, COALESCE(SUM(p.points),0)::int AS points, COUNT(p.id)::int AS predictions,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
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

/** After each ball: is an over finished (6 legal balls, or innings ended early)? */
export function registerPredictionHooks() {
  onBallStored(async (ball: Ball) => {
    const overComplete = ball.legal && ball.ballInOver === 6;
    let inningsEndedEarly = false;
    if (!overComplete) {
      const s = await getMatchState(ball.matchId);
      const inn = s?.innings.find((i) => i.innings === ball.innings);
      inningsEndedEarly = !!s && (!!s.result || (inn?.wickets ?? 0) >= 10);
    }
    if (overComplete || inningsEndedEarly) await scoreOver(ball.matchId, ball.cycle, ball.innings, ball.over);
  });
}
