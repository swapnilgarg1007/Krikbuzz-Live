/**
 * Integration tests against a real Postgres (DATABASE_URL), driving the
 * services directly with hand-made deliveries so edge cases are deterministic.
 * Skipped when SKIP_DB is set. CI runs them with a Postgres service container.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { purgeTestData } from '../src/services/testdata.js';
import { migrate, q } from '../src/db.js';
import { insertBall, getMatchState } from '../src/services/balls.js';
import { createMatch } from '../src/services/runner.js';
import { placePrediction, registerPredictionHooks, myPredictions, leaderboard } from '../src/services/predictions.js';
import { signup } from '../src/auth.js';
import type { SimBall } from '../src/cricket/simulator.js';

const run = process.env.SKIP_DB ? describe.skip : describe;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fan = async () => (await signup(`db${Date.now()}${Math.random()}@t.dev`, 'secret123', 'DB Fan'))!;

function ball(p: Partial<SimBall>): SimBall {
  return {
    innings: 1, over: 0, ballInOver: 1, legal: true, battingTeam: 'Mumbai Mavericks', batter: 'A', nonStriker: 'B', bowler: 'C',
    runsBat: 0, extras: 0, extraType: null, wicket: false, wicketKind: null, dismissed: null, ...p,
  };
}

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 3000) {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) { await sleep(50); v = await fn(); }
  return v;
}

run('database: predictions lifecycle', () => {
  beforeAll(async () => { await migrate(); registerPredictionHooks(); });
  afterAll(async () => { await purgeTestData(); });

  it('scores a completed over, voids overs never bowled, and rejects predictions for a finished innings', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 5);
    const [a, b, c] = [await fan(), await fan(), await fan()];
    await placePrediction(a.id, id, 1, 0, '6-10'); // over 0 will make 8 runs: exact → 10
    await placePrediction(b.id, id, 1, 0, '11+'); // adjacent → 3

    // Over 0: 4, 4, W, W, W, W = 8 runs, 4 wickets (6 legal balls)
    for (const [i, r] of [4, 4, 0, 0, 0, 0].entries()) {
      await insertBall(id, ball({ over: 0, ballInOver: i + 1, runsBat: r, ...(i >= 2 ? { wicket: true, wicketKind: 'bowled', dismissed: `P${i}` } : {}) }));
    }
    // Over 1 starts with a wicket; c predicts the next over (over 2) while over 1 is in progress...
    await insertBall(id, ball({ over: 1, ballInOver: 1, wicket: true, wicketKind: 'bowled', dismissed: 'Q0' }));
    await placePrediction(c.id, id, 1, 2, '0-5');
    // ...then the innings ends (all out) on the last ball of over 1, so over 2 is never bowled → void
    for (let i = 1; i < 6; i++) {
      await insertBall(id, ball({ over: 1, ballInOver: i + 1, wicket: true, wicketKind: 'bowled', dismissed: `Q${i}` }));
    }
    const st = await getMatchState(id);
    expect(st!.innings[0].wickets).toBe(10);
    expect(st!.innings[0].runs).toBe(8);

    const pa = await until(() => myPredictions(a.id, id), (p) => p[0]?.points !== null);
    const pb = await myPredictions(b.id, id);
    const pc = await until(() => myPredictions(c.id, id), (p) => p[0]?.voided === true);
    expect(pa[0].points).toBe(10);
    expect(pb[0].points).toBe(3);
    expect(pc[0]).toMatchObject({ voided: true, points: null });

    const lb = await leaderboard(id);
    expect(lb.map((r) => r.points)).toEqual([10, 3, 0]);
    expect(lb.find((r) => r.userId === c.id)!.predictions).toBe(0); // voided ones don't count

    await expect(placePrediction(c.id, id, 1, 4, '0-5')).rejects.toMatchObject({ status: 409 });
    await expect(placePrediction(c.id, id, 2, 0, '0-5')).resolves.toMatchObject({ innings: 2, over: 0 });
  });

  it('sequence numbers are gap-free and strictly increasing under concurrent inserts', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 20);
    await Promise.all(Array.from({ length: 25 }, (_, i) => insertBall(id, ball({ over: Math.floor(i / 6), ballInOver: (i % 6) + 1 }))));
    const seqs = (await q('SELECT seq FROM balls WHERE match_id=$1 ORDER BY seq', [id])).rows.map((r) => Number(r.seq));
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });
});
