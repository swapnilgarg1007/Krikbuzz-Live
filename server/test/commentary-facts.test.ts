import { beforeEach, describe, expect, it } from 'vitest';
import { factsAfter, forgetFacts, withFact } from '../src/ai/commentary-facts.js';
import { templateCommentary } from '../src/ai/commentary.js';
import { wordsToDigits } from '../src/ai/grounding.js';
import { buildMatchState } from '../src/cricket/scorecard.js';
import { MatchSimulator } from '../src/cricket/simulator.js';
import type { Ball } from '../src/cricket/types.js';

/**
 * The second half of a commentary line is worked out from the scorecard, so it has to be right to
 * the ball. Every number in it is compared here with a count of the raw balls that uses none of
 * the scorecard's code.
 */
const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'],
  OVERS = 10,
  match = { teams: TEAMS, oversPerInnings: OVERS };
function play(seed: number): Ball[] {
  let x = seed;
  const rng = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const sim = new MatchSimulator(TEAMS, OVERS, rng),
    balls: Ball[] = [];
  let b;
  while ((b = sim.next())) balls.push({ matchId: 'demo', seq: balls.length + 1, cycle: 1, ...b } as Ball);
  return balls;
}
const sum = (bs: Ball[], f: (b: Ball) => number) => bs.reduce((n, b) => n + f(b), 0),
  all = (b: Ball) => b.runsBat + b.extras;

/** What each kind of fact may say, counted by hand. */
function allowed(about: string, b: Ball, until: Ball[]): number[] {
  const inn = until.filter((x) => x.innings === b.innings),
    one = until.filter((x) => x.innings === 1);
  const runs = sum(inn, all),
    wickets = inn.filter((x) => x.wicket).length,
    legal = inn.filter((x) => x.legal).length,
    target = sum(one, all) + 1;
  const need = target - runs,
    left = OVERS * 6 - legal,
    over = inn.filter((x) => x.over === b.over),
    score = [runs, wickets];
  const who = about === 'wicket' ? b.dismissed : b.batter; // a run out can take the one at the other end
  const faced = inn.filter((x) => x.batter === who),
    off = faced.filter((x) => x.extraType !== 'wd').length,
    own = sum(faced, (x) => x.runsBat);
  const his = inn.filter((x) => x.bowler === b.bowler),
    given = sum(his, (x) => x.runsBat + (x.extraType === 'wd' || x.extraType === 'nb' ? x.extras : 0)),
    bowled = his.filter((x) => x.legal).length,
    took = his.filter((x) => x.wicket && x.wicketKind !== 'run out').length;
  const since = inn.slice(inn.findLastIndex((x) => x.wicket) + 1),
    tail = (test: (x: Ball) => boolean) => inn.length - 1 - inn.findLastIndex((x) => !test(x));
  const oversNow = [Math.floor(legal / 6), legal % 6],
    rate = Math.round((runs * 600) / Math.max(1, legal)) / 100;
  switch (about) {
    case 'result':
      return until.map((_, i) => i); // compared with the result itself below
    case 'innings':
      return [...score, runs + 1];
    case 'wicket':
      return [own, off, ...score];
    case 'bowler':
      return [took, given, bowled, ...score];
    case 'chase':
      return [need, left, left / 6, ...score];
    case 'start':
      return [need, left];
    case 'milestone':
      return [50, 100, 150, 200, off, ...score, ...oversNow];
    case 'over':
      return [sum(over, all), ...score, b.over + 1, 6 - b.ballInOver];
    case 'streak':
      return [tail((x) => !x.wicket && all(x) === 0), tail((x) => x.runsBat >= 4), ...score];
    case 'batter':
      return [own, off, faced.filter((x) => x.runsBat === b.runsBat).length, ...score];
    case 'score':
      return score;
    case 'stand':
      return [sum(since, all), since.filter((x) => x.legal).length];
    case 'rate':
      return [rate, ...oversNow];
    case 'extras':
      return [sum(inn, (x) => x.extras)];
    case 'free hit':
      return [];
    default:
      throw new Error(`no count for "${about}"`);
  }
}
/** The numbers in a sentence: 67/2, 7.2 overs, "five extras", "his third four" (the four itself is no number). */
const numbers = (text: string) =>
  (
    wordsToDigits(
      text.replace(
        /\b[Tt]hese two\b|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) (four|six)\b|\b(fours|sixes)\b/g,
        (m) =>
          (
            ({
              first: '1',
              second: '2',
              third: '3',
              fourth: '4',
              fifth: '5',
              sixth: '6',
              seventh: '7',
              eighth: '8',
              ninth: '9',
              tenth: '10',
            }) as Record<string, string>
          )[m.split(' ')[0]] ?? '',
      ),
    ).match(/\d+(\.\d+)?/g) ?? []
  ).map(Number);

describe('commentary: the fact after the call', () => {
  beforeEach(forgetFacts);
  it('every number is right, in every way of saying it, after every ball of 40 matches', () => {
    const seen = new Map<string, number>();
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const balls = play(seed * 7919);
      for (const b of balls) {
        const until = balls.slice(0, b.seq),
          s = buildMatchState('demo', 1, TEAMS, OVERS, until, b.seq);
        for (const f of factsAfter(b, s, until))
          for (const text of f.ways) {
            seen.set(f.about, (seen.get(f.about) ?? 0) + 1);
            checked++;
            expect(text, `${f.about} after ball ${b.seq}`).toMatch(/^[A-Z0-9].*[.!]$/);
            expect(text).not.toMatch(
              /undefined|NaN|null|  |(?<![\d.])1 (balls|runs|overs)\b|\b0 runs\b|\b(only|just) no\b|\blast 1 over\b/i,
            );
            if (f.about === 'result') {
              const w =
                sum(
                  until.filter((x) => x.innings === 2),
                  all,
                ) -
                sum(
                  until.filter((x) => x.innings === 1),
                  all,
                );
              expect(text).toContain(w > 0 ? 'Chennai Chargers won by' : w < 0 ? `Mumbai Mavericks won by ${-w} run` : 'tie');
              continue;
            }
            const ok = allowed(f.about, b, until);
            for (const n of numbers(text))
              expect(
                ok.some((x) => Math.abs(x - n) < 1e-9) ||
                  (/\d\.\d/.test(text) &&
                    f.about === 'milestone' &&
                    Math.floor(n) === Math.floor(until.filter((x) => x.innings === b.innings && x.legal).length / 6)) ||
                  (f.about === 'rate' && Math.floor(n) === Math.floor(until.filter((x) => x.innings === b.innings && x.legal).length / 6)),
                `"${text}" says ${n}, the balls say ${ok}`,
              ).toBe(true);
          }
      }
    }
    expect(checked).toBeGreaterThan(20_000);
    expect([...seen.keys()].sort()).toEqual([
      'batter',
      'bowler',
      'chase',
      'extras',
      'free hit',
      'innings',
      'milestone',
      'over',
      'rate',
      'result',
      'score',
      'stand',
      'start',
      'streak',
      'wicket',
    ]);
  });

  it('follows the call, on every ball, and makes the line about twice as long', () => {
    let calls = 0,
      lines = 0,
      n = 0;
    for (let seed = 1; seed <= 10; seed++)
      for (const [, b] of play(seed * 104729).entries()) {
        const balls = play(seed * 104729),
          call = templateCommentary(b),
          line = withFact(call, b, match, balls);
        expect(line.startsWith(`${call} `), line).toBe(true);
        expect(line.split(' ').length, line).toBeLessThanOrEqual(45);
        calls += call.split(' ').length;
        lines += line.split(' ').length;
        n++;
      }
    expect(calls / n).toBeGreaterThan(14);
    expect(lines / n).toBeGreaterThan(22);
  });

  it('does not go on about the same thing', () => {
    let same = 0,
      n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      forgetFacts();
      const balls = play(seed * 31337);
      let last = '';
      for (const b of balls) {
        const fact = withFact('x', b, match, balls).slice(2),
          kind = fact.replace(/[A-Z][a-z]+|\d+(\.\d+)?|\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g, '#');
        if (kind === last) same++;
        last = kind;
        n++;
      }
    }
    expect(same / n).toBeLessThan(0.03);
  });

  it('says nothing when a ball of the match is missing: no number would be right', () => {
    const balls = play(4242),
      b = balls[40];
    expect(withFact('Nothing doing.', b, match, balls)).not.toBe('Nothing doing.');
    expect(
      withFact(
        'Nothing doing.',
        b,
        match,
        balls.filter((x) => x.seq !== 20),
      ),
    ).toBe('Nothing doing.');
    expect(withFact('Nothing doing.', b, match, balls.slice(5))).toBe('Nothing doing.');
    expect(withFact('Nothing doing.', b, match, [])).toBe('Nothing doing.');
    forgetFacts();
    const now = withFact('Nothing doing.', b, match, balls.slice(0, 41));
    forgetFacts();
    expect(withFact('Nothing doing.', b, match, balls)).toBe(now); // later balls make no difference
  });
});
