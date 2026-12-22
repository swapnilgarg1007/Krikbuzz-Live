import { describe, expect, it } from 'vitest';
import { addBalls, stateFromBalls } from '../src/live';
import { buildMatchState, type Ball, type MatchState } from '../src/cricket';
import { MatchSimulator } from '../../server/src/cricket/simulator';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }
/** Several matches in a row, as the demo plays them: seq never restarts. */
function season(matches: number, seed = 5) {
  const all: Ball[] = [];
  for (let cycle = 1; cycle <= matches; cycle++) {
    const sim = new MatchSimulator(TEAMS, 10, rng(seed + cycle * 97));
    let b; while ((b = sim.next())) all.push({ matchId: 'demo', seq: all.length + 1, cycle, ...b } as Ball);
  }
  return all;
}
/** What the server would answer after `seq` balls. */
const serverAt = (all: Ball[], seq: number): MatchState => { const cycle = all[seq - 1].cycle; return buildMatchState('demo', cycle, TEAMS, 10, all.filter((b) => b.cycle === cycle && b.seq <= seq), seq); };
const withScore = (all: Ball[], seq: number): Ball => { const c = serverAt(all, seq).innings.at(-1)!; return { ...all[seq - 1], score: { innings: c.innings, runs: c.runs, wickets: c.wickets, overs: c.overs, runRate: c.runRate } }; };

describe('the score, worked out in the browser', () => {
  const all = season(3);
  it('is exactly what the server says after every ball, across three matches', () => {
    const start = 40, opened = serverAt(all, start);
    let mine = all.filter((b) => b.cycle === opened.cycle && b.seq <= start);
    for (let seq = start + 1; seq <= all.length; seq++) {
      mine = addBalls(mine, [withScore(all, seq)]);
      expect(stateFromBalls(opened, mine), `after ball ${seq}`).toEqual(serverAt(all, seq));
    }
  });
  it('is not guessed while a ball is missing, and right again once it arrives', () => {
    const opened = serverAt(all, 40), have = all.slice(0, 40);
    const gap = addBalls(have, [withScore(all, 42)]);
    expect(stateFromBalls(opened, gap)).toBeNull();
    expect(stateFromBalls(opened, addBalls(gap, [withScore(all, 41)]))).toEqual(serverAt(all, 42));
  });
  it('is not guessed for a match we joined half way without its first balls', () => {
    const next = all.findIndex((b) => b.cycle === 2) + 1;
    const opened = serverAt(all, 40);
    expect(stateFromBalls(opened, addBalls(all.slice(0, 40), all.slice(next + 5, next + 9)))).toBeNull();
  });
  it('gives way to the server if the score sent with a ball is a different one', () => {
    const opened = serverAt(all, 40), b = withScore(all, 41);
    expect(stateFromBalls(opened, addBalls(all.slice(0, 40), [{ ...b, score: { ...b.score!, runs: b.score!.runs + 1 } }]))).toBeNull();
  });
  it('adding balls keeps them in order, once each, and bounded', () => {
    const shuffled = [...all].sort(() => Math.random() - 0.5);
    let have: Ball[] = [];
    for (let i = 0; i < shuffled.length; i += 7) have = addBalls(have, [...shuffled.slice(i, i + 7), ...shuffled.slice(0, 3)]);
    expect(have.map((b) => b.seq)).toEqual(all.slice(-600).map((b) => b.seq));
    expect(addBalls(have, have.slice(5, 9))).toBe(have);
  });
});
