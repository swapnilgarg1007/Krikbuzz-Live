/**
 * Integration tests against a real Postgres (DATABASE_URL), driving the
 * services directly with hand-made deliveries so edge cases are deterministic.
 * Skipped when SKIP_DB is set. CI runs them with a Postgres service container.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { purgeTestData } from '../src/services/testdata.js';
import { migrate, pool, q } from '../src/db.js';
import { insertBall, getMatchState, newCycle } from '../src/services/balls.js';
import { bowl, createMatch, ensureDemoMatch } from '../src/services/runner.js';
import { onEvent } from '../src/bus.js';
import { placePrediction, registerPredictionHooks, myPredictions, leaderboard } from '../src/services/predictions.js';
import { signup } from '../src/auth.js';
import { removeEndedSubscriptions, saveSubscription, wicketNotification } from '../src/services/push.js';
import { chatChanged, recentChat } from '../src/services/chat.js';
import type { SimBall } from '../src/cricket/simulator.js';

const run = process.env.SKIP_DB ? describe.skip : describe;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fan = async () => (await signup(`db${Date.now()}${Math.random()}@contract.test`, 'secret123', 'DB Fan'))!;

function ball(p: Partial<SimBall>): SimBall {
  return {
    innings: 1,
    over: 0,
    ballInOver: 1,
    legal: true,
    battingTeam: 'Mumbai Mavericks',
    batter: 'A',
    nonStriker: 'B',
    bowler: 'C',
    runsBat: 0,
    extras: 0,
    extraType: null,
    wicket: false,
    wicketKind: null,
    dismissed: null,
    ...p,
  };
}

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 3000) {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await sleep(50);
    v = await fn();
  }
  return v;
}

run('database: predictions lifecycle', () => {
  beforeAll(async () => {
    await migrate();
    registerPredictionHooks();
  });
  afterAll(async () => {
    await purgeTestData();
  });

  it('an old account with an abusive name is shown by its number, in chat and on the leaderboard', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 5);
    const u = (await signup(`old${Date.now()}@contract.test`, 'secret123', 'fuck you'))!;
    expect(u.name).toBe(`Fan ${u.id}`);
    await q('INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3)', [id, u.id, 'What a match!']);
    await placePrediction(u.id, id, 1, 0, '6-10');
    expect((await recentChat(id)).map((m) => m.name)).toEqual([`Fan ${u.id}`]);
    await q("INSERT INTO chat_messages (match_id, user_id, text, created_at) VALUES ($1, $2, 'Last week', now() - interval '4 days')", [
      id,
      u.id,
    ]);
    chatChanged(id, 0);
    expect((await recentChat(id)).map((m) => m.text)).toEqual(['What a match!']); // the room is about now
    expect((await leaderboard(id)).map((r) => r.name)).toEqual([`Fan ${u.id}`]);
  });

  it('scores a completed over, voids overs never bowled, and rejects predictions for a finished innings', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 5);
    const [a, b, c] = [await fan(), await fan(), await fan()];
    await placePrediction(a.id, id, 1, 0, '6-10'); // over 0 will make 8 runs: exact → 10
    await placePrediction(b.id, id, 1, 0, '11+'); // adjacent → 3

    // Over 0: 4, 4, W, W, W, W = 8 runs, 4 wickets (6 legal balls)
    for (const [i, r] of [4, 4, 0, 0, 0, 0].entries()) {
      await insertBall(
        id,
        ball({ over: 0, ballInOver: i + 1, runsBat: r, ...(i >= 2 ? { wicket: true, wicketKind: 'bowled', dismissed: `P${i}` } : {}) }),
      );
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

    const pa = await until(
      () => myPredictions(a.id, id),
      (p) => p[0]?.points !== null,
    );
    const pb = await myPredictions(b.id, id);
    const pc = await until(
      () => myPredictions(c.id, id),
      (p) => p[0]?.voided === true,
    );
    expect(pa[0].points).toBe(10);
    expect(pb[0].points).toBe(3);
    expect(pc[0]).toMatchObject({ voided: true, points: null });

    const lb = await leaderboard(id);
    expect(lb.map((r) => r.points)).toEqual([10, 3, 0]);
    expect([await leaderboard(id, 1), await leaderboard(id, 2)]).toEqual([lb, []]); // one match by itself
    expect(lb.find((r) => r.userId === c.id)!.predictions).toBe(0); // voided ones don't count

    await expect(placePrediction(c.id, id, 1, 4, '0-5')).rejects.toMatchObject({ status: 409 });
    await expect(placePrediction(c.id, id, 2, 0, '0-5')).resolves.toMatchObject({ innings: 2, over: 0 });
  });

  it('keeps every ball until the table is full, then drops the oldest match for each new one, and never the last few', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 5),
      stored = async () =>
        (await pool.query('SELECT DISTINCT cycle FROM balls WHERE match_id = $1 ORDER BY cycle', [id])).rows.map((r) => r.cycle);
    const play = async (bytes: number, keep = 3) => {
      const c = await newCycle(id, keep, bytes);
      await insertBall(id, ball({ innings: 1 }));
      return c;
    };
    const lots = 1e12,
      first = await play(lots);
    for (let i = 0; i < 7; i++) await play(lots);
    expect(await stored()).toEqual(Array.from({ length: 8 }, (_, i) => first + i)); // far more than `keep`: there is room
    await play(0);
    await until(stored, (c) => c[0] === first + 2); // full: the two oldest go
    for (let i = 0; i < 5; i++) {
      await play(0);
      await sleep(30);
    }
    const left = await until(stored, (c) => c.length <= 4);
    expect(left.length).toBeGreaterThanOrEqual(3);
    expect(left.at(-1)).toBe(first + 13); // the newest always stay
  });

  it('the first over of the next demo match: open in the second innings, locked by its first ball, scored in the new match', async () => {
    await ensureDemoMatch();
    const cycle = await newCycle('demo', 30);
    const [a, b] = [await fan(), await fan()];
    await insertBall('demo', ball({ innings: 1 }));
    // First innings: the next match isn't open yet.
    await expect(placePrediction(a.id, 'demo', 1, 0, '6-10', cycle + 1)).rejects.toMatchObject({ status: 409 });
    await insertBall('demo', ball({ innings: 2, battingTeam: 'Chennai Chargers' }));
    expect((await getMatchState('demo'))!.nextMatchOver).toEqual({ cycle: cycle + 1, innings: 1, over: 0 });
    await expect(placePrediction(a.id, 'demo', 1, 0, '6-10', cycle + 1)).resolves.toMatchObject({ cycle: cycle + 1 });
    await expect(placePrediction(a.id, 'demo', 1, 0, '11+', cycle + 1)).rejects.toMatchObject({ status: 409 }); // one per over
    await expect(placePrediction(b.id, 'demo', 1, 1, '11+', cycle + 1)).rejects.toMatchObject({ status: 409 }); // first over only
    await expect(placePrediction(b.id, 'demo', 1, 0, '11+', cycle + 2)).rejects.toMatchObject({ status: 409 });
    // Without `cycle`, innings 1 over 0 still means THIS match, and that over has started.
    await expect(placePrediction(b.id, 'demo', 1, 0, '6-10')).rejects.toMatchObject({ status: 409 });

    expect(await newCycle('demo', 30)).toBe(cycle + 1);
    await insertBall('demo', ball({ innings: 1, over: 0, ballInOver: 1, runsBat: 4 }));
    await expect(placePrediction(b.id, 'demo', 1, 0, '6-10', cycle + 1)).rejects.toMatchObject({ status: 409 });
    for (let i = 2; i <= 6; i++) await insertBall('demo', ball({ innings: 1, over: 0, ballInOver: i, runsBat: i === 2 ? 4 : 0 }));
    const mine = await until(
      () => myPredictions(a.id, 'demo'),
      (p) => p[0]?.points !== null,
    );
    expect(mine).toEqual([{ cycle: cycle + 1, innings: 1, over: 0, bucket: '6-10', points: 10, voided: false }]);
  });

  it('no pick gets in after the first ball of its over, however close they are', async () => {
    // The database itself checks: a pick stored when its over already has a ball is refused with this error.
    await q(`CREATE OR REPLACE FUNCTION too_late() RETURNS trigger AS $$ BEGIN
      IF EXISTS (SELECT 1 FROM balls b WHERE b.match_id = NEW.match_id AND b.cycle = NEW.cycle AND b.innings = NEW.innings AND b.over >= NEW.over) THEN RAISE EXCEPTION 'pick after the first ball'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await q('CREATE OR REPLACE TRIGGER too_late BEFORE INSERT ON predictions FOR EACH ROW EXECUTE FUNCTION too_late()');
    try {
      const fans = await Promise.all(Array.from({ length: 12 }, fan));
      const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 20);
      let saved = 0,
        locked = 0;
      for (let over = 0; over < 16; over++) {
        const picks = fans.map(async (f, i) => {
          await sleep((i * 7 + over) % 11);
          return placePrediction(f.id, id, 1, over, '6-10');
        });
        const first = sleep(4 + (over % 5)).then(() => insertBall(id, ball({ over, ballInOver: 1 })));
        for (const r of await Promise.allSettled(picks)) {
          if (r.status === 'fulfilled') {
            saved++;
            expect(r.value).toMatchObject({ over, bucket: '6-10', points: null });
          } else {
            locked++;
            expect(r.reason).toMatchObject({ status: 409, message: expect.stringMatching(/already started/) });
          }
        }
        await first;
        for (let i = 2; i <= 6; i++) await insertBall(id, ball({ over, ballInOver: i }));
      }
      expect(saved).toBeGreaterThan(20);
      expect(locked).toBeGreaterThan(20); // both really happened
      expect(Number((await q('SELECT count(*) AS n FROM predictions WHERE match_id = $1', [id])).rows[0].n)).toBe(saved);
    } finally {
      await q('DROP TRIGGER IF EXISTS too_late ON predictions');
      await q('DROP FUNCTION IF EXISTS too_late()');
    }
  }, 30_000);

  it('a hundred fans predicting at once: each gets their own pick, a double tap counts once, a deleted account spoils nothing', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 5),
      buckets = ['0-5', '6-10', '11+'] as const;
    const fans = (
      await q(
        `INSERT INTO users (email, name, password_hash) SELECT $1 || g || '@contract.test', 'Crowd ' || g, 'x' FROM generate_series(1, 100) g RETURNING id`,
        [`crowd${Date.now()}`],
      )
    ).rows.map((r) => r.id as number);
    await q('DELETE FROM users WHERE id = $1', [fans[50]]);
    const r = await Promise.allSettled(
      fans.flatMap((f, i) => [placePrediction(f, id, 1, 0, buckets[i % 3]), placePrediction(f, id, 1, 0, buckets[(i + 1) % 3])]),
    );
    for (let i = 0; i < 100; i++) {
      const [a, b] = [r[2 * i], r[2 * i + 1]];
      if (i !== 50) expect(a).toMatchObject({ status: 'fulfilled', value: { bucket: buckets[i % 3], over: 0, points: null } });
      expect(b).toMatchObject({ status: 'rejected', reason: { status: 409 } });
    }
    const [mine, board] = [await Promise.all(fans.map((f) => myPredictions(f, id))), await leaderboard(id, undefined, 200)];
    mine.forEach((p, i) => expect(p.map((x) => x.bucket)).toEqual(i === 50 ? [] : [buckets[i % 3]]));
    expect(board).toHaveLength(99);
    expect(board.map((b) => b.rank)).toEqual(Array.from({ length: 99 }, (_, i) => i + 1));
  });

  it('balls stored at the same moment are published in order, so no fan drops one', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 20);
    const seen: number[] = [];
    onEvent((e) => {
      if (e.matchId === id && e.payload.type === 'ball') seen.push(e.payload.seq as number);
    });
    await Promise.all(Array.from({ length: 40 }, (_, i) => insertBall(id, ball({ over: Math.floor(i / 6), ballInOver: (i % 6) + 1 }))));
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('wicket alerts last for the match being played and the next, unless a page renews them', async () => {
    await q(`INSERT INTO matches (id, title, team_a, team_b, cycle) VALUES ('alerts', 't', 'Mumbai Mavericks', 'Chennai Chargers', 7)`);
    const sub = (n: string) => ({
      endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
      keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
    });
    const wanted = async () =>
      (
        await q(
          "SELECT endpoint FROM push_subscriptions p JOIN matches m ON m.id = p.match_id WHERE m.id = 'alerts' AND p.until_cycle >= m.cycle ORDER BY 1",
        )
      ).rows.map((r) => r.endpoint.slice(-1));
    const next = () => q("UPDATE matches SET cycle = cycle + 1 WHERE id = 'alerts'");
    await saveSubscription(sub('a'), 'alerts', null);
    await saveSubscription(sub('b'), 'alerts', null);
    expect(await wanted()).toEqual(['a', 'b']);
    await next();
    await saveSubscription(sub('a'), 'alerts', null);
    expect(await wanted()).toEqual(['a', 'b']); // the next match; a's page is open
    await next();
    expect(await wanted()).toEqual(['a']);
    await removeEndedSubscriptions();
    expect((await q("SELECT 1 FROM push_subscriptions WHERE match_id = 'alerts'")).rowCount).toBe(1);
    await next();
    expect(await wanted()).toEqual([]);
    await expect(saveSubscription(sub('c'), 'no-such-match', null)).rejects.toThrow('unknown match');
    await q("DELETE FROM push_subscriptions WHERE match_id = 'alerts'");
    await q("DELETE FROM matches WHERE id = 'alerts'");
  });

  it('a wicket alert names the wicket and leads to the match, not to the home page', () => {
    expect(
      wicketNotification({
        matchId: 'demo',
        seq: 52,
        battingTeam: 'Mumbai Mavericks',
        dismissed: 'Kabir Shah',
        wicketKind: 'lbw',
        bowler: 'Vignesh Murali',
        over: 8,
        ballInOver: 4,
      }),
    ).toEqual({
      title: 'WICKET! Mumbai Mavericks',
      body: 'Kabir Shah lbw b Vignesh Murali (8.4)',
      tag: 'wicket-demo-52',
      url: '/#/match/demo/live',
    });
  });

  it('a ball worked out for one match is never stored in the next', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 2);
    for (let i = 0; i < 5; i++) await bowl(id);
    await q('UPDATE matches SET cycle = cycle + 1 WHERE id = $1', [id]); // another server starts the next match; no ball, so the sequence number says nothing
    const first = (await bowl(id))!.ball;
    expect(first).toMatchObject({ seq: 6, cycle: 2, innings: 1, over: 0, ballInOver: first.legal ? 1 : 0 }); // it may be a wide
    for (let i = 0; i < 40 && (await bowl(id)); i++);
    const per = (
      await q('SELECT cycle, innings, count(*) FILTER (WHERE legal)::int AS n FROM balls WHERE match_id = $1 GROUP BY 1, 2', [id])
    ).rows;
    expect(per.every((r) => r.n <= 12)).toBe(true);
    expect(per.find((r) => r.cycle === 2 && r.innings === 1)).toBeTruthy();
  });

  it('sequence numbers are gap-free and strictly increasing under concurrent inserts', async () => {
    const id = await createMatch('Mumbai Mavericks', 'Chennai Chargers', 20);
    await Promise.all(Array.from({ length: 25 }, (_, i) => insertBall(id, ball({ over: Math.floor(i / 6), ballInOver: (i % 6) + 1 }))));
    const seqs = (await q('SELECT seq FROM balls WHERE match_id=$1 ORDER BY seq', [id])).rows.map((r) => Number(r.seq));
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });
});
