import { beforeEach, describe, it, expect, vi } from 'vitest';

/** The "AI" writes what the test tells it to, one reply per call. */
let replies: (string | null)[] = [];
let asked: { role: string; content: string }[][] = [];
let pausedUntil = 0;
vi.mock('../src/ai/llm.js', async (orig) => ({
  ...(await orig<any>()),
  llmWaitMs: () => Math.max(0, pausedUntil - Date.now()),
  chat: async (m: any) => {
    asked.push([...m]);
    return Date.now() < pausedUntil ? null : (replies.shift() ?? null);
  },
}));

import { triedSummaries } from '../src/ai/report.js';
import { readSummary } from '../src/ai/summary-check.js';
import { buildSummary, EXAMPLES, highlights, notes, opening, plainSummary, summaryFacts, whyRejected } from '../src/ai/summary.js';
import { buildMatchState, type InningsCard, type MatchState } from '../src/cricket/scorecard.js';
import { deliveries } from './fixtures/matches.js';
import { sentences } from './fixtures/summaries.js';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
/** The same number always gives the same match. */
function play(seed: number, overs = 10): MatchState {
  const teams: [string, string] = seed % 2 ? TEAMS : [TEAMS[1], TEAMS[0]];
  const balls: any[] = deliveries(teams, seed * 977, overs).map((b, i) => ({ matchId: 'm', seq: i + 1, cycle: 1, ...b }));
  return buildMatchState('m', 1, teams, overs, balls, balls.length);
}
/** A hundred matches, three more that were tied, and two in which a team is all out; and some short and long ones. */
const matches = [...Array.from({ length: 100 }, (_, k) => k + 1), 156, 219, 290, 760, 815].map((k) => play(k));
const others = [1, 2, 5, 20].flatMap((overs) => [1, 2, 3, 4, 5, 6].map((k) => play(k, overs)));
const innings = (list: MatchState[]) => list.flatMap((s) => s.innings.map((i) => ({ s, i })));
const wrong = (text: string, s: MatchState, i: InningsCard) => readSummary(text, s, i).wrong;

describe('what the AI says about an innings is checked', () => {
  it('every way to end an innings is among the matches', () => {
    const all = innings(matches);
    for (const has of [
      all.filter(({ s, i }) => i.innings === 2 && s.result!.startsWith(i.battingTeam)),
      all.filter(({ s, i }) => i.innings === 2 && !s.result!.startsWith(i.battingTeam) && !/tied/.test(s.result!)),
      all.filter(({ s, i }) => i.innings === 2 && /tied/.test(s.result!)),
      all.filter(({ i }) => i.wickets === 10),
      all.filter(({ i }) => i.wickets === 0),
    ])
      expect(has.length).toBeGreaterThan(1);
  });
  it('true sentences pass', () => {
    let n = 0;
    for (const { s, i } of innings([...matches, ...others]))
      for (const t of sentences(s, i).yes) {
        n++;
        expect(wrong(t, s, i), `${s.result}: ${t}`).toBeNull();
      }
    expect(n).toBeGreaterThan(10_000);
  });
  it('false ones do not', () => {
    let n = 0;
    for (const { s, i } of innings([...matches, ...others]))
      for (const t of sentences(s, i).no) {
        n++;
        expect(wrong(t, s, i), `${s.result}: ${t}`).not.toBeNull();
      }
    expect(n).toBeGreaterThan(14_000);
  });
  it('nor does a true one with the teams exchanged', () => {
    const swap: Record<string, string> = { Mumbai: 'Chennai', Chennai: 'Mumbai', Mavericks: 'Chargers', Chargers: 'Mavericks' };
    let n = 0;
    for (const { s, i } of innings(matches)) {
      if (i.innings === 2 && /tied/.test(s.result!)) continue; // both made the same
      for (const t of sentences(s, i).yes) {
        const x = t.replace(/Mumbai|Chennai|Mavericks|Chargers/g, (w) => swap[w]);
        if (x === t) continue;
        n++;
        expect(wrong(x, s, i), `${s.result}: ${x}`).not.toBeNull();
      }
    }
    expect(n).toBeGreaterThan(8_000);
  });
  it('nor what would be true if the match had ended in another way', () => {
    let n = 0;
    for (const { s, i } of innings(matches)) {
      if (i.innings === 1) continue;
      const by = /by \d+ \w+/.exec(s.result!)?.[0] ?? 'by 1 run';
      for (const result of [...TEAMS.map((t) => `${t} won ${by}`), 'Match tied'])
        for (const t of result === s.result ? [] : sentences({ ...s, result }, i).yes) {
          if (/came up 1 run short/.test(t)) continue; // of the target: so they were, in a tie
          n++;
          expect(wrong(t, s, i), `${s.result}: ${t}`).not.toBeNull();
        }
    }
    expect(n).toBeGreaterThan(4_000);
  });
  it('nor one with another number of the match in the place of a right one', () => {
    let n = 0;
    for (const { s, i } of innings(matches.slice(0, 12))) {
      const pool = [i.runs, i.wickets, i.fours, i.sixes, i.overs, i.runRate, s.target, 3, 0].map(String);
      for (const t of sentences(s, i).yes)
        for (const m of t.matchAll(/\d+(\.\d+)?/g))
          for (const other of pool) {
            // "3 runs short": counted to the target it is one more than the margin
            if (Number(other) === Number(m[0]) || / runs? short/.test(t)) continue;
            n++;
            const x = t.slice(0, m.index) + other + t.slice(m.index + m[0].length);
            expect(wrong(x, s, i), `${s.result}: ${x} (was: ${t})`).not.toBeNull();
          }
    }
    expect(n).toBeGreaterThan(20_000);
  });
  it('says what is wrong, so the AI can put it right', () => {
    const s = play(1),
      [a, b] = s.innings; // Mumbai Mavericks 81/4, Chennai Chargers 79/6, won by 2 runs
    expect([a.runs, a.wickets, b.runs, b.wickets, s.result]).toEqual([81, 4, 79, 6, 'Mumbai Mavericks won by 2 runs']);
    for (const [text, i, why] of [
      ['Mumbai Mavericks set a low total of 81.', a, '"low" is your own opinion or addition. Say only what the notes say, in plain words'],
      ['Mumbai Mavericks need 82 to win.', a, 'Chennai Chargers are the ones who need the runs, not Mumbai Mavericks'],
      ['Mumbai Mavericks were all out for 81.', a, 'Mumbai Mavericks lost 4 wickets'],
      ['Mumbai Mavericks made 79/6.', b, '"79/6" is not the score of Mumbai Mavericks (that is 81/4)'],
      ['Chennai Chargers made 79/6, beating Mumbai Mavericks by 2 runs.', b, 'Mumbai Mavericks won'],
      ['Chennai Chargers made 79/6 in 9 overs.', b, '"79/6" is not the score of Chennai Chargers after 9 overs (that is 68/6)'],
      ['Chennai Chargers made 79/6. That took 9 overs.', b, '"9 overs" is wrong for Chennai Chargers: that is 10'],
      ['At halfway Chennai Chargers were 38/2.', b, '"38/2" is not the score of Chennai Chargers after 5 overs (that is 32/4)'],
      ['Mumbai Mavericks won by 6 wickets.', b, 'the margin was 2 runs'],
      ['Chennai Chargers reached the target of 82.', b, 'Chennai Chargers did not reach the target'],
      [
        'Chennai Chargers made 79/6. They bowled at a rate of 7.9 runs an over.',
        b,
        'Chennai Chargers batted in this innings, they did not bowl',
      ],
      ['Chennai Chargers made ٧٩ runs.', b, '"٧" is not a plain number'],
    ] as [string, InningsCard, string][])
      expect(wrong(text, s, i), text).toBe(why);
  });
  it('a number is a number, however it is written', () => {
    const s = play(1),
      [a] = s.innings;
    for (const n of ['81', 'eighty-one', 'Eighty one']) expect(wrong(`Mumbai Mavericks made ${n} runs.`, s, a), n).toBeNull();
    for (const n of [
      '810',
      '8,100',
      '81,000',
      '81k',
      '81.5',
      '1',
      'eighty',
      'eighty-two',
      'eight hundred and one',
      'a dozen',
      'a hundred',
      'two lakh',
      '८१',
      '８１',
      '8¹',
    ])
      expect(wrong(`Mumbai Mavericks made ${n} runs.`, s, a), n).not.toBeNull();
  });
  it('and has to be a summary: the total, and the target or how it ended', () => {
    const s = play(1),
      [a, b] = s.innings;
    expect(whyRejected('No.', s, a)).toMatch(/not say that Mumbai Mavericks made 81|says something/);
    expect(whyRejected('Mumbai Mavericks batted first.', s, a)).toBe('it does not say that Mumbai Mavericks made 81');
    expect(whyRejected('Mumbai Mavericks made 81/4 in 10 overs.', s, a)).toBe('it does not say that Chennai Chargers need 82');
    expect(whyRejected('Chasing 82, Chennai Chargers made 79/6.', s, b)).toBe(
      'it does not say how the match ended: Mumbai Mavericks won by 2 runs',
    );
    expect(whyRejected('Chasing 82, Chennai Chargers made 79/6. Mumbai Mavericks won by 2 runs.', s, b)).toBeNull();
  });
});

describe('a chase that ends on exactly the target', () => {
  it('has said its total when it has said the target and that it was made', () => {
    let s = play(1);
    for (let n = 2; n < 400 && !(s.result?.includes('wicket') && s.innings[1].runs === s.target); n++) s = play(n);
    const b = s.innings[1],
      [team, won] = [b.battingTeam, s.result!];
    expect(b.runs).toBe(s.target);
    expect(whyRejected(`${team} chased ${s.target} and made it. ${won}.`, s, b)).toBeNull();
    expect(whyRejected(`${team} needed ${s.target} to win. ${won}.`, s, b)).toMatch(/does not say that/);
    expect(whyRejected(`${team} made ${b.runs}/${b.wickets} to surpass the target of ${s.target}. ${won}.`, s, b)).toMatch(
      /exactly the target/,
    );
  });
});

describe('what the AI is given', () => {
  it('is true, and is a good summary itself: fans read it when there is no AI', () => {
    for (const { s, i } of innings([...matches, ...others])) {
      for (const take of [0, 1]) expect(whyRejected(notes(summaryFacts(s, i), take), s, i)).toBeNull();
      const text = plainSummary(s, i);
      for (const p of [...i.batters, ...i.bowlers]) expect(text).not.toContain(p.name); // the highlights name them
      if (i.innings === 2) expect(text).toContain(/tied/.test(s.result!) ? 'The match was tied.' : `${s.result}.`);
    }
    const s = play(1);
    expect(s.innings.map((i) => plainSummary(s, i))).toEqual([
      'Mumbai Mavericks batted first and made 81/4 in 10 overs. After 5 overs they were 38/2. They went at 8.1 runs an over. Chennai Chargers need 82 to win.',
      'Mumbai Mavericks had set a target of 82. Chennai Chargers chased it and made 79/6 in 10 overs. After 5 overs they were 32/4. They went at 7.9 runs an over. Mumbai Mavericks won by 2 runs.',
    ]);
  });
  it('the examples pass the checks they teach, and begin as they are asked to', () => {
    for (const list of Object.values(EXAMPLES))
      for (const [f, take, text] of list) {
        const first = f.result === null;
        const card = (team: string, x: object) =>
          ({ battingTeam: team, batters: [], bowlers: [], overRuns: [], ...x }) as unknown as InningsCard;
        const overRuns = [{ over: 0, ...f.half! }]; // all of it in the first over: only the sum counts
        const own = card(f.team, { ...f, innings: first ? 1 : 2, overs: f.overs, legalBalls: 0, overRuns });
        const s = {
          teams: [f.team, f.opponents],
          oversPerInnings: 10,
          target: f.target,
          result: f.result,
          innings: first ? [own] : [card(f.opponents, { innings: 1, runs: f.target - 1 }), own],
        } as unknown as MatchState;
        expect(whyRejected(text, s, own), text).toBeNull();
        expect(whyRejected(notes(f, take), s, own)).toBeNull();
        expect(text.startsWith(opening(f, take)), text).toBe(true);
      }
  });
  it('three highlights, and none about 0 wickets', () => {
    for (const { i } of innings(matches)) {
      const h = highlights(i);
      expect(h).toHaveLength(3);
      expect(h.join(' ')).not.toMatch(/\b0 wickets/);
      if (i.bowlers.every((b) => !b.wickets)) expect(h[1]).toMatch(/hardest to score off, giving \d+ runs? in/);
    }
  });
  it('the third one is what the innings is remembered for: true, and not always the same thing', () => {
    const kinds = new Map<string, number>();
    for (const { s, i } of innings(matches)) {
      const h = highlights(i, s)[2],
        last = i.overRuns.at(-1)!;
      const is = (kind: string) => kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      const m = {
        last: /^It went to the last over: (.+) needed (\d+) from it and made (\d+)\.$/.exec(h),
        fall: /^(Three|Four|Five|Six) wickets fell in over (\d+) alone\.$/.exec(h),
        stand: /^(.+) and (.+) put on (\d+) for the (\w+) wicket, off (\d+) balls?\.$/.exec(h),
        big: /^The biggest over was over (\d+), worth (\d+) runs?\.$/.exec(h),
      };
      if (m.last) {
        is('last over');
        expect([m.last[1], +m.last[3], last.over]).toEqual([i.battingTeam, last.runs, s.oversPerInnings - 1]);
        // What was needed was made, or it wasn't
        expect(+m.last[3] >= +m.last[2]).toBe(s.result!.startsWith(i.battingTeam));
      } else if (m.fall) {
        is('wickets');
        expect(i.overRuns.find((o) => o.over === +m.fall![2] - 1)!.wickets).toBe(['Three', 'Four', 'Five', 'Six'].indexOf(m.fall[1]) + 3);
      } else if (m.stand) {
        is('partnership');
        const nth = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'].indexOf(m.stand[4]),
          p = i.partnerships[nth];
        expect([...p.batters, p.runs, p.balls]).toEqual([m.stand[1], m.stand[2], +m.stand[3], +m.stand[5]]);
        expect(p.runs).toBe(Math.max(...i.partnerships.map((x) => x.runs)));
      } else {
        is('biggest over');
        expect(i.overRuns.find((o) => o.over === +m.big![1] - 1)!.runs).toBe(+m.big![2]);
        expect(+m.big![2]).toBe(Math.max(...i.overRuns.map((o) => o.runs)));
      }
    }
    expect([...kinds.keys()].sort()).toEqual(['biggest over', 'last over', 'partnership', 'wickets']);
    for (const [kind, n] of kinds) if (kind !== 'wickets') expect(n, kind).toBeGreaterThan(15);
  });
});

describe('asking the AI', () => {
  const s = play(1),
    [i, chase] = s.innings;
  const right = 'Batting first, Mumbai Mavericks made 81/4 in 10 overs. Chennai Chargers need 82 to win.';
  beforeEach(() => {
    replies = [];
    asked = [];
    pausedUntil = 0;
  });
  it('gets the facts as sentences, with examples of an innings that ended in the same way', async () => {
    replies = [right, 'Chasing 82, Chennai Chargers made 79/6 in 10 overs. Mumbai Mavericks won by 2 runs.'];
    expect((await buildSummary(s, i)).source).toBe('ai');
    expect((await buildSummary(s, chase)).source).toBe('ai');
    expect(asked[0].at(-1)!.content).toBe(`${plainSummary(s, i)}\nBegin with "Mumbai Mavericks".`);
    expect(asked[0][1].content).toContain('need 118 to win');
    expect(asked[1][1].content).toContain('Delhi Dynamos won by 13 runs');
    expect(asked[1][2].content).toBe(EXAMPLES.lost[0][2]);
  });
  it('gets a second and a third try, and is told what was wrong', async () => {
    replies = ['Mumbai Mavericks made 500 runs.', `${i.batters[0].name} scored for Mumbai Mavericks.`, right];
    const r = await buildSummary(s, i);
    expect(r).toMatchObject({ source: 'ai', text: right });
    expect(r.highlights).toHaveLength(3);
    expect(asked).toHaveLength(3);
    expect(asked[1].at(-1)!.content).toBe(
      'Not allowed: "a total of 500" is wrong for Mumbai Mavericks: that is 81. Write it again from the notes. Begin with "In 10 overs, Mumbai Mavericks".',
    );
    expect(asked[2].at(-1)!.content).toContain('your own opinion or addition'); // players are in the highlights, right below
    expect(triedSummaries.slice(-3).map((t) => t.why === null)).toEqual([false, false, true]);
  });
  it('asks again after a timeout', async () => {
    replies = [null, right];
    expect((await buildSummary(s, i)).source).toBe('ai');
  });
  it('a wrong summary is never shown: after three tries it is the one by code', async () => {
    replies = Array(5).fill('Mumbai Mavericks made 500 runs.');
    const r = await buildSummary(s, i);
    expect(asked).toHaveLength(3);
    expect(r).toMatchObject({ source: 'template', text: plainSummary(s, i) });
  });
  it('waits out a short rate-limit pause, but not a long one', async () => {
    replies = [right];
    pausedUntil = Date.now() + 150;
    expect((await buildSummary(s, i)).source).toBe('ai');
    expect(asked).toHaveLength(1);
    replies = [right];
    pausedUntil = Date.now() + 60_000;
    expect((await buildSummary(s, i)).source).toBe('template');
    expect(asked).toHaveLength(1);
  });
  it('with no AI it is the one by code', async () => {
    const r = await buildSummary(s, i);
    expect(r.source).toBe('template');
    expect(r.highlights).toHaveLength(3);
  });
});
