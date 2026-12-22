import { pool, q } from '../db.js';
import { publish } from '../bus.js';
import { buildMatchState, type MatchState } from '../cricket/scorecard.js';
import { rowToBall, type Ball } from '../cricket/types.js';
import type { SimBall } from '../cricket/simulator.js';

export async function getMatch(id: string) {
  if (!/^[\w-]{1,64}$/.test(id)) return null; // not one of our ids (Postgres rejects some bytes outright)
  const r = await q('SELECT * FROM matches WHERE id = $1', [id]);
  return r.rows[0] ?? null;
}

export async function listMatches() {
  const r = await q('SELECT id, title, team_a, team_b, overs_per_innings, status, cycle, last_seq FROM matches ORDER BY created_at');
  return r.rows.map((m) => ({
    id: m.id, title: m.title, teams: [m.team_a, m.team_b], oversPerInnings: m.overs_per_innings,
    status: m.status, cycle: m.cycle, lastSeq: Number(m.last_seq),
  }));
}

export async function getBallsSince(matchId: string, since: number, limit = 5000): Promise<Ball[]> {
  const r = await q('SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3', [matchId, since, limit]);
  return r.rows.map(rowToBall);
}

export async function getCycleBalls(matchId: string, cycle: number): Promise<Ball[]> {
  const r = await q('SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC', [matchId, cycle]);
  return r.rows.map(rowToBall);
}

const stateCache = new Map<string, { at: number; seq: number; state: MatchState }>();

/** Full derived match state (scorecard, target, next predictable over...). */
export async function getMatchState(matchId: string): Promise<MatchState | null> {
  const m = await getMatch(matchId);
  if (!m) return null;
  const hit = stateCache.get(matchId);
  if (hit && hit.seq === Number(m.last_seq) && Date.now() - hit.at < 5000) return hit.state;
  // The match row and the balls are two reads: a ball stored in between would make the
  // score one ball newer than lastSeq says, so keep to the balls lastSeq covers.
  const balls = (await getCycleBalls(matchId, m.cycle)).filter((b) => b.seq <= Number(m.last_seq));
  const state = buildMatchState(matchId, m.cycle, [m.team_a, m.team_b], m.overs_per_innings, balls, Number(m.last_seq));
  stateCache.set(matchId, { at: Date.now(), seq: Number(m.last_seq), state });
  return state;
}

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
  tail.then(() => { if (queues.get(matchId) === tail) queues.delete(matchId); });
  return run;
}

/** The match moved on since the caller last looked: another writer stored a ball first. */
export class OutOfStep extends Error { constructor() { super('another ball was stored first'); } }

/** Store one hand-made ball (tests). The match itself is bowled by runner.ts. */
export const insertBall = (matchId: string, b: SimBall): Promise<Ball> => inOrder(matchId, () => storeAndPublish(matchId, b));

/**
 * Store a delivery with the next sequence number, then publish it. The counter lives
 * on the match row and is bumped in the same transaction as the insert, so seq is
 * strictly increasing and gap-free even with several writers.
 *
 * `after` is the last ball the caller knows about. If the match has moved on since,
 * nothing is stored (OutOfStep): a delivery worked out from an old situation can
 * never be written into the match.
 *
 * Call it inside inOrder().
 */
export async function storeAndPublish(matchId: string, b: SimBall, after?: number): Promise<Ball> {
  const c = await pool.connect();
  let ball: Ball;
  try {
    await c.query('BEGIN');
    const m = await c.query(
      'UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 AND ($2::bigint IS NULL OR last_seq = $2) RETURNING last_seq, cycle',
      [matchId, after ?? null]);
    if (!m.rowCount) throw after === undefined ? new Error('match not found') : new OutOfStep();
    const { last_seq, cycle } = m.rows[0];
    const r = await c.query(
      `INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler,
        runs_bat, extras, extra_type, wicket, wicket_kind, dismissed, fielder)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [matchId, last_seq, cycle, b.innings, b.over, b.ballInOver, b.legal, b.battingTeam, b.batter, b.nonStriker, b.bowler,
        b.runsBat, b.extras, b.extraType, b.wicket, b.wicketKind, b.dismissed, b.fielder ?? null],
    );
    await c.query('COMMIT');
    ball = rowToBall(r.rows[0]);
    c.release();
  } catch (e) {
    // ROLLBACK on a healthy connection; a broken one is thrown away, not reused.
    const clean = await c.query('ROLLBACK').then(() => true, () => false);
    c.release(!clean);
    throw e;
  }
  // Fan-out first: nothing below may delay the live feed. From here the ball exists,
  // so a failure to work out the score must not look like a failure to store it.
  const state = await getMatchState(matchId).catch(() => null);
  const cur = state?.innings[state.innings.length - 1];
  publish({
    matchId,
    payload: {
      type: 'ball', ...ball, sentAt: Date.now(),
      score: cur ? { innings: cur.innings, runs: cur.runs, wickets: cur.wickets, overs: cur.overs, runRate: cur.runRate } : null,
      target: state?.target ?? null, result: state?.result ?? null,
    },
  });
  for (const h of hooks) Promise.resolve().then(() => h(ball)).catch((e) => console.error('[hook]', e.message));
  return ball;
}

export const newCycle = (matchId: string, keepCycles: number): Promise<number> => inOrder(matchId, () => startCycle(matchId, keepCycles));

async function startCycle(matchId: string, keepCycles: number): Promise<number> {
  const r = await q('UPDATE matches SET cycle = cycle + 1 WHERE id = $1 RETURNING cycle', [matchId]);
  const cycle = r.rows[0].cycle;
  await q('DELETE FROM balls WHERE match_id = $1 AND cycle <= $2', [matchId, cycle - keepCycles]);
  stateCache.delete(matchId);
  publish({ matchId, payload: { type: 'new_match', cycle } });
  return cycle;
}

/**
 * Every ball gets a line, even if the server stopped between storing the ball and
 * writing it: balls still without one after a while get their template line.
 */
export async function fillMissingCommentary(matchId: string, lineFor: (b: Ball) => string, olderThanSec = 0) {
  const r = await q(
    `SELECT b.* FROM balls b JOIN matches m ON m.id = b.match_id AND m.cycle = b.cycle
     WHERE b.match_id = $1 AND b.commentary IS NULL AND b.created_at < now() - make_interval(secs => $2) ORDER BY b.seq`, [matchId, olderThanSec]);
  for (const b of r.rows.map(rowToBall)) await setCommentary(matchId, b.seq, lineFor(b), 'template');
  return r.rowCount ?? 0;
}

export async function setCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'template' = 'template') {
  await q('UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2', [matchId, seq, text, source]);
  publish({ matchId, payload: { type: 'commentary', seq, text, source } });
}
