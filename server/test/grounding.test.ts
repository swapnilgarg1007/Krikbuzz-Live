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

import { numbersGrounded, summaryGrounded, whySummaryRejected, wordsToDigits } from '../src/ai/grounding.js';
import { whyStoryRejected } from '../src/ai/summary-check.js';
import { buildSummary, highlights, plainSummary, summaryFacts } from '../src/ai/summary.js';
import { MatchSimulator } from '../src/cricket/simulator.js';
import { buildMatchState } from '../src/cricket/scorecard.js';

describe('number words', () => {
  it('become digits', () => {
    const cases: [string, string][] = [
      ['seven hundred runs', '700 runs'],
      ['forty-five runs', '45 runs'],
      ['one hundred and five', '105'],
      ['two thousand', '2000'],
      ['six sixes', '6 sixes'],
      ['a half-century', 'a 50'],
      ['a dozen fours', 'a 12 fours'],
      ['twenty runs, thirty balls', '20 runs, 30 balls'],
    ];
    for (const [a, b] of cases) expect(wordsToDigits(a), a).toBe(b);
  });
  it('leave ordinary words alone', () => {
    for (const t of ['one of the best', 'a mighty six over long-on', 'cut away for four', 'the first innings', 'no one moved'])
      expect(wordsToDigits(t)).toBe(t);
  });
  it('are checked like digits', () => {
    const f = { runs: 20 };
    expect(numbersGrounded('They made twenty runs', f)).toBe(true);
    for (const t of [
      'They made seven hundred runs',
      'They made 1,020 runs',
      'They made 20k runs',
      'They made two lakh runs',
      'They made ٢٠ runs',
    ])
      expect(numbersGrounded(t, f), t).toBe(false);
  });
});

describe('innings summary', () => {
  const T: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
  let x = 11;
  const sim = new MatchSimulator(T, 5, () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  });
  const balls: any[] = [];
  let b;
  while ((b = sim.next())) balls.push({ matchId: 'm', seq: balls.length + 1, cycle: 1, ...b });
  const s = buildMatchState('m', 1, T, 5, balls, balls.length),
    i = s.innings[0];
  const top = [...i.batters].sort((p, q) => q.runs - p.runs)[0],
    other = [...i.batters].sort((p, q) => q.runs - p.runs)[1];
  const facts = { team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, fours: i.fours, sixes: i.sixes, all: i.batters };
  it('true text passes', () => {
    expect(
      summaryGrounded(
        `Mumbai Mavericks made ${i.runs} runs for the loss of ${i.wickets} wickets. ${top.name} top-scored with ${top.runs} runs off ${top.balls} balls.`,
        i,
        facts,
      ),
    ).toBe(true);
  });
  it("another player's number, an invented one, or a stranger fails", () => {
    expect(top.runs).not.toBe(other.runs);
    for (const t of [
      `${other.name} scored ${top.runs} runs.`,
      `${top.name} scored 500 runs.`,
      `${top.name} scored seven hundred runs.`,
      `Brilliant from Virat Kohli with ${top.runs} runs.`,
    ])
      expect(summaryGrounded(t, i, facts), t).toBe(false);
  });
  it('says what is wrong, so the AI can put it right', () => {
    expect(whySummaryRejected(`${i.battingTeam} scored 500 runs.`, i, facts)).toBe('the number 500 is not in the facts');
    expect(whySummaryRejected(`It was a day for Virat Kohli and ${top.name}.`, i, facts)).toBe('"Virat" is not in the facts');
    expect(whySummaryRejected(`${other.name} scored ${top.runs} runs.`, i, facts)).toBe(
      `"${top.runs} runs" is not the figure of ${other.name} (that is ${other.runs})`,
    );
    expect(whySummaryRejected(`${i.battingTeam} made ${i.runs} runs.`, i, facts)).toBeNull();
  });

  /** Sentences of the kind the model writes, filled in from 40 matches: all true, then each with somebody else's figure. */
  describe('true sentences pass and false ones do not, over 40 matches', () => {
    const T2: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'],
      pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const all = Array.from({ length: 40 }, (_, k) => {
      let y = (k + 1) * 977;
      const m = new MatchSimulator(T2, 10, () => {
        y = (y * 1103515245 + 12345) % 2147483648;
        return y / 2147483648;
      });
      const bs: any[] = [];
      let c;
      while ((c = m.next())) bs.push({ matchId: 'm', seq: bs.length + 1, cycle: 1, ...c });
      return buildMatchState('m', 1, T2, 10, bs, bs.length);
    }).flatMap((st) =>
      st.innings.map((n) => ({
        st,
        n,
        f: {
          team: n.battingTeam,
          runs: n.runs,
          wickets: n.wickets,
          overs: n.overs,
          runRate: n.runRate,
          teamFours: n.fours,
          teamSixes: n.sixes,
          highlights: highlights(n),
          figures: n.bowlers.map((q) => [q.wickets, q.runs]),
          result: st.result,
        },
        bat: [...n.batters].sort((p, q) => q.runs - p.runs),
        bowl: [...n.bowlers].sort((p, q) => q.wickets - p.wickets || p.runs - q.runs)[0],
        over: [...n.overRuns].sort((p, q) => q.runs - p.runs)[0],
        six: n.sixes === 1 ? 'six' : 'sixes',
      })),
    );
    it('true ones', () => {
      for (const {
        st,
        n,
        f,
        bat: [b],
        bowl,
        over,
        six,
      } of all)
        for (const t of [
          `${n.battingTeam} finished their innings at ${n.runs}/${n.wickets} in ${n.overs} overs, with ${b.name} top-scoring with ${b.runs} runs off ${pl(b.balls, 'ball')}. ${bowl.name} was the standout bowler, taking ${pl(bowl.wickets, 'wicket')} for ${pl(bowl.runs, 'run')}, while the team hit ${pl(n.fours, 'four')} and ${n.sixes} ${six}.`,
          `${b.name}'s ${b.runs} off ${pl(b.balls, 'ball')} was the backbone of the ${n.battingTeam} innings, which ended on ${n.runs}/${n.wickets}. ${bowl.name} returned figures of ${pl(bowl.wickets, 'wicket')} for ${pl(bowl.runs, 'run')}, and over ${over.over + 1} proved the most expensive, costing ${pl(over.runs, 'run')}.`,
          `The ${n.battingTeam} scored ${pl(n.runs, 'run')} at a run rate of ${n.runRate}, losing ${pl(n.wickets, 'wicket')}. ${st.result}.`,
          `With ${pl(n.fours, 'four')} and ${n.sixes} ${six}, ${n.battingTeam} reached ${n.runs}/${n.wickets}. ${st.result}, thanks to ${b.name} who made ${b.runs}.`,
        ])
          expect(whySummaryRejected(t, n, f), t).toBeNull();
    });
    it('false ones', () => {
      let tried = 0;
      const lie = (n: any, f: any, t: string, isLie: boolean) => {
        if (isLie) {
          tried++;
          expect(whySummaryRejected(t, n, f), t).not.toBeNull();
        }
      };
      for (const {
        st,
        n,
        f,
        bat: [b, second],
        bowl,
        over,
      } of all) {
        const loser = T2.find((t) => !st.result!.startsWith(t))!,
          tied = /tied/.test(st.result!);
        lie(n, f, `${second.name} top-scored with ${b.runs} runs.`, second.runs !== b.runs);
        lie(n, f, `${b.name} made ${b.runs} runs, with ${n.fours} fours.`, b.fours !== n.fours && n.fours > 1);
        lie(n, f, `${bowl.name} took ${n.wickets} wickets.`, bowl.wickets !== n.wickets && n.wickets > 1);
        lie(n, f, `${n.battingTeam} scored ${b.runs} runs in all.`, b.runs !== n.runs);
        lie(n, f, `Over ${over.over + 1} went for ${b.runs} runs.`, b.runs !== over.runs);
        lie(n, f, `${n.battingTeam} won by ${n.wickets} wickets.`, !st.result!.includes(`by ${n.wickets} wicket`) && n.wickets > 1);
        lie(n, f, `${loser} won the match.`, !tied);
        lie(n, f, `${n.battingTeam} won the match.`, tied);
        lie(n, { ...f, result: null }, `${n.battingTeam} won the match.`, true);
      }
      expect(tried).toBeGreaterThan(400);
    });
  });

  describe('asking the AI', () => {
    const right = `${i.battingTeam} made ${i.runs} runs in their innings. Chennai Chargers need ${i.runs + 1} runs to win.`;
    beforeEach(() => {
      replies = [];
      asked = [];
      pausedUntil = 0;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    it('gets a second and a third try, and is told what was wrong', async () => {
      replies = [`${i.battingTeam} made 500 runs.`, `${top.name} scored ${top.runs} runs.`, right];
      const r = await buildSummary(s, i);
      expect(r).toMatchObject({ source: 'ai', text: right });
      expect(r.highlights).toHaveLength(3);
      expect(asked).toHaveLength(3);
      expect(asked[1].at(-1)!.content).toBe('Not allowed: the number 500 is not in the facts. Write it again, using only the facts.');
      expect(asked[2].at(-1)!.content).toContain('in the highlights'); // the page lists the top scorer under the text
    });
    it('asks again after a timeout', async () => {
      replies = [null, right];
      expect((await buildSummary(s, i)).source).toBe('ai');
    });
    it('a wrong summary is never shown: after three tries it is the computed one', async () => {
      replies = Array(5).fill(`${i.battingTeam} made 500 runs.`);
      const r = await buildSummary(s, i);
      expect(asked).toHaveLength(3);
      expect(r.source).toBe('template');
      expect(r.text).toContain(`${i.runs}/${i.wickets}`);
      expect(r.text).not.toContain('500');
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
    it('never says again what the highlights say, nor gets the target wrong', () => {
      for (const [k, n] of s.innings.entries()) {
        const f = summaryFacts(s, n),
          plain = plainSummary(s, n),
          them = f.opponents!;
        expect(whySummaryRejected(plain, n, f), plain).toBeNull();
        for (const p of [...n.batters, ...n.bowlers]) expect(plain + JSON.stringify(f)).not.toContain(p.name);
        expect(plain).toContain(k === 0 ? `${them} need ${n.runs + 1} to win` : s.result);
      }
      const f = summaryFacts(s, i),
        n = i.runs;
      for (const t of [
        `Chennai Chargers need ${n + 1} runs to win.`,
        `Mumbai Mavericks set a target of ${n + 1} runs.`,
        `The Chargers will chase ${n + 1} runs.`,
      ])
        expect(whySummaryRejected(t, i, f), t).toBeNull();
      for (const t of [
        `Chennai Chargers need ${n} runs to win.`,
        `Mumbai Mavericks need ${n + 1} runs to win.`,
        `Chennai Chargers made ${n} runs.`,
        `The target of ${n} runs awaits.`,
      ])
        expect(whySummaryRejected(t, i, f), t).not.toBeNull();
    });
    it('a text about the biggest over or a player is written again', async () => {
      replies = [`Over 2 brought plenty for ${i.battingTeam}.`, `${other.name} shone for ${i.battingTeam}.`, right];
      expect((await buildSummary(s, i)).text).toBe(right);
      expect(asked).toHaveLength(3);
    });
    it('a reply that says nothing is no summary', async () => {
      replies = ['No.', `${i.battingTeam} batted first and Chennai Chargers will bat second.`, right];
      expect((await buildSummary(s, i)).text).toBe(right);
      expect(asked).toHaveLength(3);
    });
    it('with no AI it is the computed one', async () => {
      const r = await buildSummary(s, i);
      expect(r.source).toBe('template');
      expect(r.highlights).toHaveLength(3);
    });
  });
});

/** Written from a team's total, without players: every word has to be one that states the facts. */
describe('innings summary: no stories', () => {
  const T: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
  const play = (seed: number) => {
    let y = seed * 977;
    const m = new MatchSimulator(T, 10, () => {
      y = (y * 1103515245 + 12345) % 2147483648;
      return y / 2147483648;
    });
    const bs: any[] = [];
    let c;
    while ((c = m.next())) bs.push({ matchId: 'm', seq: bs.length + 1, cycle: 1, ...c });
    return buildMatchState('m', 1, T, 10, bs, bs.length);
  };
  it('true ones pass and false ones do not, over 60 matches', () => {
    let n = 0;
    for (let k = 1; k <= 60; k++) {
      const s = play(k);
      for (const i of s.innings) {
        const f = summaryFacts(s, i) as any,
          U = i.battingTeam,
          O = f.opponents,
          t = f.targetForOpponents ?? f.targetTheyChased,
          R = `${i.runs}/${i.wickets}`,
          won = !!s.result?.startsWith(U),
          tied = /tied/i.test(s.result!);
        const right = [
          plainSummary(s, i),
          `${U} made ${i.runs} runs for the loss of ${i.wickets} wickets in ${i.overs} overs.`,
          `${U} scored at ${i.runRate} an over and hit ${i.fours} fours and ${i.sixes} sixes in their total of ${i.runs}.`,
          `${U} ended their innings on ${R}, with a run rate of ${i.runRate}.`,
          ...(i.innings === 1
            ? [
                `${O} now need ${t} runs to win from their 10 overs.`,
                `${O} will need ${t} to win the match.`,
                `Batting first against ${O}, ${U} posted ${R}.`,
                `This leaves ${O} chasing a target of ${t} runs.`,
              ]
            : [
                `Chasing ${t}, ${U} finished on ${R}.`,
                `${s.result}.`,
                ...(won
                  ? [`${U} reached the target and won the match.`]
                  : tied
                    ? []
                    : [
                        `${U} did not reach the target of ${t}.`,
                        `${U} lost the match.`,
                        `${U} lost by ${/by (\d+ \w+)/.exec(s.result!)![1]}.`,
                        `${U} made ${i.runs} and fell ${/by (\d+ \w+)/.exec(s.result!)![1]} short.`,
                      ]),
              ]),
        ];
        for (const x of right) expect(whyStoryRejected(x, i, f), x).toBeNull();
        const wrong = [
          `${O} made ${R} in ${i.overs} overs.`,
          `${U} collapsed to ${R}.`,
          `${U} set a low total of ${i.runs}.`,
          `A narrow margin of ${i.runs} runs.`,
          `${U} dominated with ${i.fours} fours.`,
          `${U} were under pressure at ${R}.`,
          `The total of ${i.runs} looks difficult to defend.`,
          `A steady start gave ${U} ${i.runs} runs.`,
          `${O} scored ${i.runs} runs.`,
          ...(i.wickets < 10 ? [`${U} were all out for ${i.runs}.`] : []),
          ...(i.wickets !== i.fours ? [`${U} finished on ${i.runs}/${i.fours}.`] : []),
          ...(t !== i.runs ? [`${U} made ${t} runs.`] : []),
          ...(i.innings === 1
            ? [
                `${U} need ${t} runs to win.`,
                `${U} need ${t} to win.`,
                `${U} batted second.`,
                `${O} batted first.`,
                `${U} won the match.`,
                `${O} lost the match.`,
                `${O} should win from here.`,
                `${O} need ${i.runs} to win.`,
              ]
            : [
                ...(won
                  ? [`${U} lost the match.`, `${O} won the match.`, `${U} did not reach the target.`]
                  : tied
                    ? [`${U} won.`]
                    : [
                        `${U} reached the target.`,
                        `${U} chased it down.`,
                        `${U} won the match.`,
                        `${O} lost the match.`,
                        `${O} lost by ${/by (\d+ \w+)/.exec(s.result!)![1]}.`,
                        `${U} lost by 99 runs.`,
                        `${U} fell 99 runs short.`,
                      ]),
                `${U} batted first.`,
              ]),
        ];
        for (const x of wrong) {
          n++;
          expect(whyStoryRejected(x, i, f), `${s.result}: ${x}`).not.toBeNull();
        }
      }
    }
    expect(n).toBeGreaterThan(2000);
  });
  it('what the live site said on 23 Dec', () => {
    const s = play(3),
      i = s.innings[0],
      f = summaryFacts(s, i) as any;
    for (const x of [
      'This narrow margin could prove decisive.',
      `The low total suggests ${f.opponents} are likely in a strong position to chase the target.`,
      `${i.battingTeam} set a competitive target.`,
    ])
      expect(whyStoryRejected(x, i, f), x).toMatch(/is your own opinion/);
  });
  it('no highlight about 0 wickets', () => {
    for (let k = 1; k <= 60; k++)
      for (const i of play(k).innings) {
        const h = highlights(i);
        expect(h).toHaveLength(3);
        expect(h.join(' ')).not.toMatch(/\b0 wickets/);
        if (i.bowlers.every((b) => !b.wickets)) expect(h[1]).toMatch(/hardest to score off, giving \d+ runs? in/);
      }
  });
});
