import { realUser } from './testdata.js';
import { q } from '../db.js';
import { publish } from '../bus.js';
import {
  bucketFor,
  buildMatchState,
  inningsOver,
  nextMatchOver,
  overOutcome,
  predictionPoints,
  type MatchState,
} from '../cricket/scorecard.js';
import type { Ball, Bucket } from '../cricket/types.js';
import { getCycleBalls, getMatchState, onBallStored } from './balls.js';
import { doubt, getMatch } from './live.js';
import { shownName } from './names.js';
import { Shared, grouped } from './shared.js';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export class PredictionError extends Error {
  constructor(
    public status: number,
    msg: string,
  ) {
    super(msg);
  }
}

const LOCKED = 'Predictions for this over are locked: the over has already started';

/**
 * Which match (cycle) this pick is for, or an error that says why the over isn't open.
 *
 * `cycle` is which match of the looping demo the fan means (default: the one being
 * played). The next match starts seconds after this one ends, so its first over opens
 * during the second innings: send { cycle: current + 1, innings: 1, over: 0 }.
 * A request that leaves `cycle` out can never land in the wrong match.
 */
export function openFor(
  state: MatchState,
  last: Pick<Ball, 'innings' | 'over'> | undefined,
  innings: number,
  over: number,
  cycle = state.cycle,
): number {
  if (cycle === state.cycle + 1 && nextMatchOver(state)) {
    if (innings !== 1 || over !== 0) throw new PredictionError(409, 'Only the first over of the next match is open: innings 1, over 0');
    return cycle;
  }
  if (cycle !== state.cycle)
    throw new PredictionError(
      409,
      cycle < state.cycle ? 'That match is over' : "The next match opens for predictions during this match's second innings",
    );
  if (state.result) throw new PredictionError(409, 'Match is over');
  if (![1, 2].includes(innings)) throw new PredictionError(400, 'innings must be 1 or 2');
  if (over < 0 || over >= state.oversPerInnings)
    throw new PredictionError(400, `over must be between 0 and ${state.oversPerInnings - 1} (overs are 0-based: 0 is the first over)`);
  const inn = state.innings.find((i) => i.innings === innings);
  if (inn && inn.legalBalls + inn.wickets > 0 && inningsOver(inn, state.oversPerInnings))
    throw new PredictionError(409, `Innings ${innings} is over`);
  if (last && (last.innings > innings || (last.innings === innings && last.over >= over))) throw new PredictionError(409, LOCKED);
  // Fans predict the NEXT over only (the brief: "before each over ... for the next over").
  const nx = state.nextOver;
  if (nx && (innings > nx.innings || (innings === nx.innings && over > nx.over))) {
    throw new PredictionError(
      409,
      `You can only predict the next over: innings ${nx.innings}, over ${nx.over} (0-based, shown as over ${nx.over + 1})`,
    );
  }
  return cycle;
}

/** A pick, and the match as it stood when we found its over open. */
interface NewPick {
  userId: number;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  seen: { cycle: number; seq: number };
}
interface Saved {
  id: number;
  user_id: number;
  match_id: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
}

/**
 * Save picks, all or nothing against the ball feed: they only go in if the match is still
 * at the ball we looked at. The match row is locked FOR SHARE for the length of this one
 * statement, and storing a ball updates that row, so no pick can slip in after the first
 * ball of its over, and a crowd of picks can't hold a ball up.
 */
async function savePicks(picks: NewPick[]): Promise<(Saved | 'taken' | 'moved on')[]> {
  const out = new Map<NewPick, Saved | 'taken' | 'moved on'>(),
    groups = new Map<string, NewPick[]>();
  for (const p of picks) {
    const k = `${p.matchId} ${p.seen.cycle} ${p.seen.seq}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const group of groups.values()) {
    const { matchId, seen } = group[0],
      key = (p: { userId: number; cycle: number; innings: number; over: number }) => `${p.userId} ${p.cycle} ${p.innings} ${p.over}`;
    const first = new Map<string, NewPick>(); // a double tap: the first one counts
    for (const p of group) if (!first.has(key(p))) first.set(key(p), p);
    const rows = [...first.values()];
    const r = (
      await q(
        `
      WITH m AS (SELECT id FROM matches WHERE id = $1 AND cycle = $2 AND last_seq = $3 FOR SHARE),
      saved AS (
        INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket)
        SELECT u.id, m.id, p.cycle, p.innings, p.over, p.bucket FROM m
          CROSS JOIN unnest($4::int[], $5::int[], $6::int[], $7::int[], $8::text[]) AS p(user_id, cycle, innings, over, bucket)
          JOIN users u ON u.id = p.user_id
        ON CONFLICT (user_id, match_id, cycle, innings, over) DO NOTHING
        RETURNING id, user_id, match_id, cycle, innings, over, bucket, points)
      SELECT (SELECT count(*) FROM m)::int AS still, (SELECT coalesce(json_agg(saved), '[]') FROM saved) AS saved`,
        [
          matchId,
          seen.cycle,
          seen.seq,
          rows.map((p) => p.userId),
          rows.map((p) => p.cycle),
          rows.map((p) => p.innings),
          rows.map((p) => p.over),
          rows.map((p) => p.bucket),
        ],
      )
    ).rows[0];
    const saved = new Map<string, Saved>(r.saved.map((s: Saved) => [key({ ...s, userId: s.user_id }), s]));
    for (const p of group) out.set(p, !r.still ? 'moved on' : (first.get(key(p)) === p && saved.get(key(p))) || 'taken');
    if (saved.size) boards.forget(matchId);
  }
  return picks.map((p) => out.get(p)!);
}
const save = grouped(savePicks);

/** Place a prediction for an over that has not started yet. */
export async function placePrediction(userId: number, matchId: string, innings: number, over: number, bucket: Bucket, cycle?: number) {
  for (let attempt = 1; ; attempt++) {
    const m = await getMatch(matchId);
    if (!m) throw new PredictionError(404, 'Match not found');
    const seen = { cycle: m.cycle, seq: m.lastSeq },
      last = m.balls.at(-1);
    const target = openFor(m.state, last?.cycle === m.cycle ? last : undefined, innings, over, cycle);
    const r = await save({ userId, matchId, cycle: target, innings, over, bucket, seen });
    if (r === 'taken') throw new PredictionError(409, 'You already predicted this over');
    if (r !== 'moved on')
      return { id: r.id, matchId, cycle: r.cycle, innings: r.innings, over: r.over, bucket: r.bucket, points: r.points };
    // A ball was bowled in the meantime. Look again: the over may still be open.
    if (attempt === 5) throw new PredictionError(409, LOCKED);
    if (m.lastSeq === seen.seq && m.cycle === seen.cycle) doubt(matchId);
  }
}

export interface MyPick {
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  voided: boolean;
}
/** This match's predictions, plus one already placed for the next match. */
const picksOf = grouped(async (asks: { userId: number; matchId: string }[]): Promise<MyPick[][]> => {
  const r = await q(
    `SELECT p.* FROM predictions p JOIN matches m ON m.id = p.match_id AND p.cycle >= m.cycle
     WHERE p.user_id = ANY($1::int[]) AND p.match_id = ANY($2::text[]) ORDER BY p.cycle, innings, over`,
    [asks.map((a) => a.userId), asks.map((a) => a.matchId)],
  );
  const mine = new Map<string, MyPick[]>();
  for (const p of r.rows) {
    const k = `${p.user_id} ${p.match_id}`;
    mine.set(k, [
      ...(mine.get(k) ?? []),
      { cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, points: p.points, voided: p.voided },
    ]);
  }
  return asks.map((a) => mine.get(`${a.userId} ${a.matchId}`) ?? []);
});
export const myPredictions = (userId: number, matchId: string) => picksOf({ userId, matchId });

export interface BoardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  predictions: number;
  exact: number;
}

/** Points, then exact picks, then who predicted first. */
const BOARD = `
  SELECT u.id, u.name, u.role, COALESCE(SUM(p.points),0)::int AS points, COUNT(p.id) FILTER (WHERE NOT p.voided)::int AS predictions,
         COUNT(*) FILTER (WHERE p.points = 10)::int AS exact,
         ROW_NUMBER() OVER (ORDER BY COALESCE(SUM(p.points),0) DESC, COUNT(*) FILTER (WHERE p.points = 10) DESC, MIN(p.created_at), u.id)::int AS rank
  FROM predictions p JOIN users u ON u.id = p.user_id
  WHERE p.match_id = $1 AND ($2::int IS NULL OR p.cycle = $2) AND ($1 <> 'demo' OR ${realUser('u')})
  GROUP BY u.id, u.name, u.role`;
interface BoardLine {
  id: number;
  name: string;
  role: string;
  points: number;
  predictions: number;
  exact: number;
  rank: number;
}
const toRow = (r: BoardLine): BoardRow => ({
  rank: r.rank,
  userId: r.id,
  name: shownName(r),
  points: r.points,
  predictions: r.predictions,
  exact: r.exact,
});

/**
 * Everybody's line, worked out once for all who look at the same time. Names are only checked
 * for the lines that are shown (names.ts reads them like the chat filter does): with thousands
 * of fans, checking them all would stop the server for a second.
 */
const boards = new Shared<BoardLine[]>(3_000, async (key) => {
  const [matchId, cycle] = key.split(' ');
  return (await q(`${BOARD} ORDER BY rank`, [matchId, cycle ? Number(cycle) : null])).rows;
});
/** All matches of the demo together, or one of them, where somebody who has just come can be first. */
const boardOf = (matchId: string, cycle?: number) => boards.get(cycle === undefined ? matchId : `${matchId} ${cycle}`);
/** Picks were made or scored, here or on another server. */
export const boardChanged = (matchId: string) => boards.forget(matchId);

export const leaderboard = async (matchId: string, cycle?: number, limit = 20) =>
  (await boardOf(matchId, cycle)).slice(0, limit).map(toRow);

/** One fan's own line, wherever they stand, and how many fans there are. */
export async function standing(matchId: string, userId: number | null, cycle?: number) {
  const board = await boardOf(matchId, cycle),
    mine = board.find((r) => r.id === userId);
  return { me: mine ? toRow(mine) : null, fans: board.length };
}

/** Points for every open prediction on a finished over, in one statement. Idempotent (only points IS NULL). */
async function givePoints(matchId: string, cycle: number, innings: number, over: number, runs: number) {
  const r = await q(
    `UPDATE predictions SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
     WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND points IS NULL AND NOT voided`,
    [matchId, cycle, innings, over, ...BUCKETS.map((b) => predictionPoints(b, runs))],
  );
  return r.rowCount ?? 0;
}

/** Score a finished over and tell everyone. */
export async function scoreOver(matchId: string, cycle: number, innings: number, over: number) {
  const runs = Number(
    (
      await q('SELECT COALESCE(SUM(runs_bat + extras),0) AS runs FROM balls WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4', [
        matchId,
        cycle,
        innings,
        over,
      ])
    ).rows[0].runs,
  );
  const scored = await givePoints(matchId, cycle, innings, over, runs);
  boardChanged(matchId);
  publish({ matchId, payload: { type: 'over_scored', cycle, innings, over, runs, bucket: bucketFor(runs), scored } });
  if (scored) await publishBoard(matchId);
}

const publishBoard = async (matchId: string) =>
  publish({ matchId, payload: { type: 'leaderboard', leaderboard: await leaderboard(matchId) } });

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
     WHERE p.points IS NULL AND NOT p.voided AND p.cycle <= m.cycle AND ($1::text IS NULL OR p.match_id = $1)`,
    [matchId ?? null],
  );
  const groups = new Map<string, any[]>();
  for (const r of open.rows) {
    const k = `${r.match_id} ${r.cycle}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  let scored = 0,
    voided = 0;
  for (const rows of groups.values()) {
    const { match_id, cycle } = rows[0];
    const m = await getMatch(match_id);
    if (!m) continue;
    const s = buildMatchState(match_id, cycle, m.teams, m.oversPerInnings, await getCycleBalls(match_id, cycle), 0);
    let changed = false;
    for (const { innings, over } of rows) {
      const o = overOutcome(s, innings, over, cycle < m.cycle);
      if (o === 'not bowled') {
        const r = await q(
          'UPDATE predictions SET voided = true WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND points IS NULL AND NOT voided',
          [match_id, cycle, innings, over],
        );
        voided += r.rowCount ?? 0;
        changed ||= !!r.rowCount;
      } else if (o) {
        const n = await givePoints(match_id, cycle, innings, over, o.runs);
        scored += n;
        changed ||= n > 0;
      }
    }
    if (changed) {
      boardChanged(match_id);
      await publishBoard(match_id);
    }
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
