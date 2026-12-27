/** A second scorer, written from the laws of cricket and not from scorecard.ts. It gets the raw balls only, and both must agree on everything. */
import { expect, it } from 'vitest';
import { MatchSimulator } from '../src/cricket/simulator.js';
import { buildMatchState } from '../src/cricket/scorecard.js';
it('300 matches, scored a second time from the raw balls', () => {
  const T: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
  const bad: Record<string, string[]> = {};
  const flag = (k: string, d: string) => {
    (bad[k] ??= []).length < 4 && bad[k].push(d);
  };
  let N = 0,
    ballsN = 0;
  const seen: Record<string, number> = {};
  const r2 = (n: number) => Math.round(n * 100) / 100;
  for (let k = 1; k <= 300; k++) {
    const overs = [1, 2, 5, 10, 20][k % 5];
    let y = (k * 7919) % 2147483647;
    const sim = new MatchSimulator(T, overs, () => {
      y = (y * 48271) % 2147483647;
      return y / 2147483647;
    });
    const bs: any[] = [];
    let b;
    while ((b = sim.next())) bs.push({ matchId: 'm', seq: bs.length + 1, cycle: 1, createdAt: '', ...b });
    if (bs.length > 800) flag('too long', '' + k);
    const s: any = buildMatchState('m', 1, T, overs, bs, bs.length);
    N++;
    ballsN += bs.length;
    const tot = [0, 0];
    for (const inn of [1, 2]) {
      const xs = bs.filter((b) => b.innings === inn),
        c = s.innings.find((i: any) => i.innings === inn);
      if (!xs.length) {
        if (c) flag('innings from nothing', '' + k);
        continue;
      }
      let runs = 0,
        w = 0,
        legal = 0;
      const bat: any = {},
        bowl: any = {},
        order: string[] = [],
        over: any = {};
      let striker = xs[0].batter,
        non = xs[0].nonStriker;
      const out = new Set();
      let prevOver = 0,
        ballIn = 0,
        lastBowler = '',
        stand = { r: 0, b: 0 };
      const B = (n: string) => (bat[n] ??= (order.push(n), { r: 0, b: 0, f: 0, s: 0 })),
        W = (n: string) => (bowl[n] ??= { l: 0, r: 0, w: 0 });
      B(striker);
      B(non);
      for (const [i, b] of xs.entries()) {
        const at = `${k}/${inn}/${i}`;
        seen[b.extraType ?? (b.wicket ? b.wicketKind : 'r' + b.runsBat)] =
          (seen[b.extraType ?? (b.wicket ? b.wicketKind : 'r' + b.runsBat)] ?? 0) + 1;
        if (legal === overs * 6 || w === 10) flag('ball after the end', at);
        if (inn === 2 && runs >= tot[0] + 1) flag('ball after the win', at);
        if (b.over !== Math.floor(legal / 6)) flag('over number', at + ` ${b.over} at ${legal}`);
        if (b.over !== prevOver) {
          prevOver = b.over;
          ballIn = 0;
          if (b.bowler === lastBowler) flag('two overs in a row', at);
        }
        lastBowler = b.bowler;
        if (b.legal) ballIn++;
        if (b.ballInOver !== ballIn) flag('ball number', at + ` ${b.ballInOver} not ${ballIn}`);
        if (b.legal === (b.extraType === 'wd' || b.extraType === 'nb')) flag('legal flag', at);
        if (out.has(b.batter) || out.has(b.nonStriker)) flag('batting after being out', at);
        if (b.batter === b.nonStriker) flag('same batter twice', at);
        if (new Set([striker, non].filter((n) => !out.has(n))).size === 2 && (b.batter !== striker || b.nonStriker !== non))
          flag('strike', at + ` ${b.batter} should be ${striker}`);
        if (out.has(striker)) striker = b.batter;
        if (out.has(non)) non = b.nonStriker;
        if (!bat[b.batter]) stand = { r: 0, b: 0 };
        B(b.batter);
        B(b.nonStriker);
        if (b.wicket && b.runsBat && b.wicketKind !== 'run out') flag('runs off the bat with a wicket', at);
        if (b.wicket && b.extras && !b.extraType) flag('extras of no kind', at);
        if (b.wicket && b.dismissed !== b.batter && (b.wicketKind !== 'run out' || b.dismissed !== b.nonStriker))
          flag('somebody else is out', at);
        if (b.wicket && b.extraType === 'nb' && b.wicketKind !== 'run out') flag('out off a no-ball', at + b.wicketKind);
        if (b.wicket && b.extraType === 'wd' && !['run out', 'stumped'].includes(b.wicketKind)) flag('out off a wide', at);
        runs += b.runsBat + b.extras;
        if (b.legal) legal++;
        const p = B(b.batter);
        p.r += b.runsBat;
        if (b.extraType !== 'wd') p.b++;
        if (b.runsBat === 4) p.f++;
        if (b.runsBat === 6) p.s++;
        const q = W(b.bowler);
        if (b.legal) q.l++;
        q.r += b.runsBat + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras : 0);
        if (b.wicket) {
          w++;
          out.add(b.dismissed);
          if (b.wicketKind !== 'run out') q.w++;
        }
        const o = (over[b.over] ??= { r: 0, w: 0, l: 0 });
        o.r += b.runsBat + b.extras;
        o.w += b.wicket ? 1 : 0;
        o.l += b.legal ? 1 : 0;
        const ran = b.extraType === 'wd' || b.extraType === 'nb' ? b.runsBat + (b.extras - 1) : b.runsBat + b.extras;
        if (ran % 2) [striker, non] = [non, striker];
        if (b.legal && legal % 6 === 0) [striker, non] = [non, striker];
      }
      tot[inn - 1] = runs;
      const eq = (n: string, a: any, b: any) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) flag(n, `${k}/${inn} ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
      };
      eq('total', [c.runs, c.wickets, c.legalBalls, c.overs], [runs, w, legal, `${Math.floor(legal / 6)}.${legal % 6}`]);
      eq('run rate', c.runRate, legal ? r2((runs * 6) / legal) : 0);
      for (const p of c.batters)
        eq(
          'batter',
          [p.runs, p.balls, p.fours, p.sixes, p.out],
          [bat[p.name]?.r ?? 0, bat[p.name]?.b ?? 0, bat[p.name]?.f ?? 0, bat[p.name]?.s ?? 0, out.has(p.name)],
        );
      for (const p of c.bowlers) {
        const q = bowl[p.name];
        eq('bowler', [p.runs, p.legalBalls, p.wickets, p.economy], [q.r, q.l, q.w, q.l ? r2((q.r * 6) / q.l) : p.economy]);
        if (q.l > Math.ceil(overs / 5) * 6) flag('over limit', `${k} ${p.name} ${q.l}`);
      }
      eq('sum of batters + extras', c.batters.reduce((n: number, p: any) => n + p.runs, 0) + c.extras.total, runs);
      for (const o of c.overRuns) eq('over', [o.runs, o.wickets], [over[o.over].r, over[o.over].w]);
      eq(
        'partnerships',
        c.partnerships.reduce((n: number, p: any) => n + p.runs, 0),
        runs,
      );
      eq('fow', c.fallOfWickets.length, w);
      eq(
        'fall in order',
        c.fallOfWickets.map((f: any) => f.wicketNumber),
        c.fallOfWickets.map((_: any, i: number) => i + 1),
      );
    }
    const a = tot[0],
      c2 = tot[1],
      w2 = bs.filter((b) => b.innings === 2 && b.wicket).length;
    const want =
      c2 > a
        ? `${T[1]} won by ${10 - w2} wicket${10 - w2 === 1 ? '' : 's'}`
        : c2 === a
          ? 'tied'
          : `${T[0]} won by ${a - c2} run${a - c2 === 1 ? '' : 's'}`;
    if (want === 'tied' ? !/tied/i.test(s.result) : s.result !== want) flag('result', `${k} ${s.result} vs ${want}`);
    if (s.target !== a + 1) flag('target', '' + k);
    if (k % 25 === 0)
      for (let n = 1; n <= bs.length; n++) {
        const z: any = buildMatchState('m', 1, T, overs, bs.slice(0, n), n),
          i = z.innings.at(-1);
        if (z.requiredRunRate !== null && !z.result) {
          const left = overs * 6 - i.legalBalls;
          if (left && z.requiredRunRate !== r2(((z.target - i.runs) * 6) / left))
            flag('required rate', `${k}/${n} ${z.requiredRunRate} vs ${r2(((z.target - i.runs) * 6) / left)}`);
        }
      }
  }
  expect(bad).toEqual({});
  expect(ballsN).toBeGreaterThan(20_000);
  expect(Object.keys(seen).length).toBeGreaterThanOrEqual(13); // every kind of ball came up
}, 60_000);
