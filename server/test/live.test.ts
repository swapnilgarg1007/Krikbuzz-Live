/** What keeps a crowd off the database: the match in memory, shared answers and grouped work. */
import { describe, expect, it } from 'vitest';
import { LiveMatch } from '../src/services/live.js';
import { Shared, grouped } from '../src/services/shared.js';
import { MatchSimulator } from '../src/cricket/simulator.js';
import { buildMatchState } from '../src/cricket/scorecard.js';
import type { Ball } from '../src/cricket/types.js';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
const row = (p = {}) => ({
  id: 'demo',
  title: 'T',
  team_a: TEAMS[0],
  team_b: TEAMS[1],
  overs_per_innings: 5,
  cycle: 1,
  last_seq: '0',
  ...p,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Matches one after the other, as the demo plays them. */
function season(n: number) {
  const all: Ball[] = [];
  for (let cycle = 1; cycle <= n; cycle++) {
    const sim = new MatchSimulator(TEAMS, 5);
    for (let b = sim.next(); b; b = sim.next()) all.push({ matchId: 'demo', seq: all.length + 1, cycle, ...b, commentary: null } as Ball);
  }
  return all;
}

describe('the match in memory', () => {
  const all = season(4);
  it('has the same score as the stored balls after every one of them, across matches', () => {
    const m = new LiveMatch(row());
    for (const b of all) {
      if (b.cycle > m.cycle) m.startCycle(b.cycle);
      expect(m.add(b)).toBe(true);
      const mine = all.filter((x) => x.cycle === b.cycle && x.seq <= b.seq);
      expect(m.ballsOf(b.cycle)).toEqual(mine);
      expect(m.state).toEqual(buildMatchState('demo', b.cycle, TEAMS, 5, mine, b.seq));
    }
  });
  it('gives every ball after any point, or says it does not go back that far', () => {
    const m = new LiveMatch(row({ last_seq: String(all.length), cycle: 4 }), all.slice(50));
    expect(m.since(all.length)).toEqual([]);
    expect(m.since(all.length + 5)).toEqual([]);
    for (const s of [50, 51, 80, all.length - 1]) expect(m.since(s)!.map((b) => b.seq)).toEqual(all.slice(s).map((b) => b.seq));
    expect(m.since(49)).toBeNull();
    expect(m.since(0)).toBeNull();
  });
  it('never takes a ball with one missing before it, and asks for the database instead', () => {
    const m = new LiveMatch(row({ last_seq: '10' }), all.slice(0, 10));
    m.doubtedAt = 0;
    m.confirmedAt = Date.now();
    expect(m.doubted).toBe(false);
    expect(m.add(all[11])).toBe(false);
    expect(m.lastSeq).toBe(10);
    expect(m.doubted).toBe(true);
    expect(m.add(all[10])).toBe(true);
    expect(m.add(all[11])).toBe(true);
    expect(m.add(all[5])).toBe(true); // an old one again changes nothing
    expect(m.balls.map((b) => b.seq)).toEqual(all.slice(0, 12).map((b) => b.seq));
  });
  it('works an answer out once, and again after a ball, a line or a summary', () => {
    const m = new LiveMatch(
      row({ last_seq: '10' }),
      all.slice(0, 10).map((b) => ({ ...b })),
    );
    let n = 0;
    const page = () => m.once('page', () => ++n);
    page();
    page();
    expect(n).toBe(1);
    m.add(all[10]);
    page();
    page();
    expect(n).toBe(2);
    m.comment(4, 'A line.', 'ai');
    page();
    expect(n).toBe(3);
    expect(m.balls[3]).toMatchObject({ seq: 4, commentary: 'A line.', commentarySource: 'ai' });
    m.comment(999, 'nobody', 'ai');
    page();
    expect(n).toBe(3);
    m.addSummary({ cycle: 1, innings: 1, text: 'S', highlights: [], source: 'ai' });
    page();
    expect(n).toBe(4);
    expect(m.summariesOf(1)).toEqual([{ innings: 1, text: 'S', highlights: [], source: 'ai' }]);
  });
  it('keeps the summaries of this match and the one before, no older', () => {
    const m = new LiveMatch(row());
    for (const cycle of [1, 2, 3]) {
      m.startCycle(cycle);
      m.addSummary({ cycle, innings: 1, text: `${cycle}`, highlights: [], source: 'template' });
    }
    expect(m.summaries.map((s) => s.cycle)).toEqual([2, 3]);
    m.startCycle(2);
    expect(m.cycle).toBe(3); // never backwards
  });
});

describe('one answer for everybody who asks at once', () => {
  it('does the work once, keeps it for a while, and starts again after a change', async () => {
    let work = 0;
    const s = new Shared(40, async (k) => {
      const n = ++work;
      await sleep(10);
      return `${k}${n}`;
    });
    expect(await Promise.all(Array.from({ length: 500 }, () => s.get('a')))).toEqual(Array(500).fill('a1'));
    expect(await s.get('a')).toBe('a1');
    await sleep(60);
    expect(await s.get('a')).toBe('a2');
    s.forget('a');
    expect(await s.get('a')).toBe('a3');
    expect(await s.get('b')).toBe('b4');
  });
  it('someone who asks after a change never gets an answer begun before it', async () => {
    let value = 'old';
    const s = new Shared(1000, async () => {
      const v = value;
      await sleep(20);
      return v;
    });
    const before = s.get();
    await sleep(5);
    value = 'new';
    s.forget();
    expect(await s.get()).toBe('new');
    expect(await before).toBe('old');
    expect(await s.get()).toBe('new');
  });
  it('throws an answer away when its time is up, however many different ones were asked for', async () => {
    const s = new Shared(30, async (k) => k.repeat(10)),
      now = new Shared(0, async (k) => k);
    await Promise.all(Array.from({ length: 300 }, (_, i) => s.get(`page ${i}`)));
    expect(s.size).toBe(300);
    await sleep(60);
    expect(s.size).toBe(0);
    await now.get('a');
    await sleep(1);
    expect(now.size).toBe(0);
  });
  it('does not keep a failure', async () => {
    let n = 0;
    const s = new Shared(1000, async () => {
      if (++n === 1) throw new Error('down');
      return n;
    });
    await expect(Promise.all([s.get(), s.get()])).rejects.toThrow('down');
    expect(await s.get()).toBe(2);
  });
});

describe('work done in groups', () => {
  it('gives everyone their own result, in a handful of runs', async () => {
    const sizes: number[] = [];
    const twice = grouped(async (xs: number[]) => {
      sizes.push(xs.length);
      await sleep(5);
      return xs.map((x) => x * 2);
    });
    expect(await Promise.all(Array.from({ length: 1500 }, (_, i) => twice(i)))).toEqual(Array.from({ length: 1500 }, (_, i) => i * 2));
    expect(sizes).toEqual([1, 1000, 499]);
    expect(await twice(7)).toBe(14); // alone: straight away
  });
  it('a failure reaches the ones in that group only', async () => {
    let n = 0;
    const f = grouped(async (xs: number[]) => {
      await sleep(5);
      if (++n === 2) throw new Error('blip');
      return xs;
    });
    const first = await Promise.allSettled([f(1), f(2), f(3)]);
    expect(first.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(await f(4)).toBe(4);
  });
});
