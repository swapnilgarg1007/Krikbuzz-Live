import { beforeEach, describe, it, expect, vi } from 'vitest';

/** The "AI" writes what the test tells it to, one reply per call. */
let replies: (string | null)[] = [];
let asked: { role: string; content: string }[][] = [];
let pausedUntil = 0;
vi.mock('../src/ai/llm.js', async (orig) => ({ ...(await orig<any>()), llmWaitMs: () => Math.max(0, pausedUntil - Date.now()), chat: async (m: any) => { asked.push([...m]); return Date.now() < pausedUntil ? null : replies.shift() ?? null; } }));

import { numbersGrounded, summaryGrounded, whySummaryRejected, wordsToDigits } from '../src/ai/grounding.js';
import { buildSummary, highlights, plainSummary, summaryFacts } from '../src/ai/summary.js';
import { MatchSimulator } from '../src/cricket/simulator.js';
import { buildMatchState } from '../src/cricket/scorecard.js';

describe('number words', () => {
  it('become digits', () => {
    const cases: [string, string][] = [['seven hundred runs', '700 runs'], ['forty-five runs', '45 runs'], ['one hundred and five', '105'], ['two thousand', '2000'], ['six sixes', '6 sixes'], ['a half-century', 'a 50'], ['a dozen fours', 'a 12 fours'], ['twenty runs, thirty balls', '20 runs, 30 balls']];
    for (const [a, b] of cases) expect(wordsToDigits(a), a).toBe(b);
  });
  it('leave ordinary words alone', () => {
    for (const t of ['one of the best', 'a mighty six over long-on', 'cut away for four', 'the first innings', 'no one moved']) expect(wordsToDigits(t)).toBe(t);
  });
  it('are checked like digits', () => {
    const f = { runs: 20 };
    expect(numbersGrounded('They made twenty runs', f)).toBe(true);
    for (const t of ['They made seven hundred runs', 'They made 1,020 runs', 'They made 20k runs', 'They made two lakh runs', 'They made ٢٠ runs']) expect(numbersGrounded(t, f), t).toBe(false);
  });
});

describe('innings summary', () => {
  const T: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
  let x = 11; const sim = new MatchSimulator(T, 5, () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; });
  const balls: any[] = []; let b; while ((b = sim.next())) balls.push({ matchId: 'm', seq: balls.length + 1, cycle: 1, ...b });
  const s = buildMatchState('m', 1, T, 5, balls, balls.length), i = s.innings[0];
  const top = [...i.batters].sort((p, q) => q.runs - p.runs)[0], other = [...i.batters].sort((p, q) => q.runs - p.runs)[1];
  const facts = { team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, fours: i.fours, sixes: i.sixes, all: i.batters };
  it('true text passes', () => {
    expect(summaryGrounded(`Mumbai Mavericks made ${i.runs} runs for the loss of ${i.wickets} wickets. ${top.name} top-scored with ${top.runs} runs off ${top.balls} balls.`, i, facts)).toBe(true);
  });
  it("another player's number, an invented one, or a stranger fails", () => {
    expect(top.runs).not.toBe(other.runs);
    for (const t of [`${other.name} scored ${top.runs} runs.`, `${top.name} scored 500 runs.`, `${top.name} scored seven hundred runs.`, `Brilliant from Virat Kohli with ${top.runs} runs.`]) expect(summaryGrounded(t, i, facts), t).toBe(false);
  });
  it('says what is wrong, so the AI can put it right', () => {
    expect(whySummaryRejected(`${i.battingTeam} scored 500 runs.`, i, facts)).toBe('the number 500 is not in the facts');
    expect(whySummaryRejected(`It was a day for Virat Kohli and ${top.name}.`, i, facts)).toBe('"Virat" is not in the facts');
    expect(whySummaryRejected(`${other.name} scored ${top.runs} runs.`, i, facts)).toBe(`"${top.runs} runs" is not the figure of ${other.name} (that is ${other.runs})`);
    expect(whySummaryRejected(`${i.battingTeam} made ${i.runs} runs.`, i, facts)).toBeNull();
  });

  /** Sentences of the kind the model writes, filled in from 40 matches: all true, then each with somebody else's figure. */
  describe('true sentences pass and false ones do not, over 40 matches', () => {
    const T2: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'], pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const all = Array.from({ length: 40 }, (_, k) => { let y = (k + 1) * 977; const m = new MatchSimulator(T2, 10, () => { y = (y * 1103515245 + 12345) % 2147483648; return y / 2147483648; }); const bs: any[] = []; let c; while ((c = m.next())) bs.push({ matchId: 'm', seq: bs.length + 1, cycle: 1, ...c }); return buildMatchState('m', 1, T2, 10, bs, bs.length); })
      .flatMap((st) => st.innings.map((n) => ({ st, n, f: { team: n.battingTeam, runs: n.runs, wickets: n.wickets, overs: n.overs, runRate: n.runRate, teamFours: n.fours, teamSixes: n.sixes, highlights: highlights(n), result: st.result },
        bat: [...n.batters].sort((p, q) => q.runs - p.runs), bowl: [...n.bowlers].sort((p, q) => q.wickets - p.wickets || p.runs - q.runs)[0], over: [...n.overRuns].sort((p, q) => q.runs - p.runs)[0], six: n.sixes === 1 ? 'six' : 'sixes' })));
    it('true ones', () => {
      for (const { st, n, f, bat: [b], bowl, over, six } of all) for (const t of [
        `${n.battingTeam} finished their innings at ${n.runs}/${n.wickets} in ${n.overs} overs, with ${b.name} top-scoring with ${b.runs} runs off ${pl(b.balls, 'ball')}. ${bowl.name} was the standout bowler, taking ${pl(bowl.wickets, 'wicket')} for ${pl(bowl.runs, 'run')}, while the team hit ${pl(n.fours, 'four')} and ${n.sixes} ${six}.`,
        `${b.name}'s ${b.runs} off ${pl(b.balls, 'ball')} was the backbone of the ${n.battingTeam} innings, which ended on ${n.runs}/${n.wickets}. ${bowl.name} returned figures of ${pl(bowl.wickets, 'wicket')} for ${pl(bowl.runs, 'run')}, and over ${over.over + 1} proved the most expensive, costing ${pl(over.runs, 'run')}.`,
        `The ${n.battingTeam} scored ${pl(n.runs, 'run')} at a run rate of ${n.runRate}, losing ${pl(n.wickets, 'wicket')}. ${st.result}.`,
        `With ${pl(n.fours, 'four')} and ${n.sixes} ${six}, ${n.battingTeam} reached ${n.runs}/${n.wickets}. ${st.result}, thanks to ${b.name} who made ${b.runs}.`,
      ]) expect(whySummaryRejected(t, n, f), t).toBeNull();
    });
    it('false ones', () => {
      let tried = 0; const lie = (n: any, f: any, t: string, isLie: boolean) => { if (isLie) { tried++; expect(whySummaryRejected(t, n, f), t).not.toBeNull(); } };
      for (const { st, n, f, bat: [b, second], bowl, over } of all) {
        const loser = T2.find((t) => !st.result!.startsWith(t))!, tied = /tied/.test(st.result!);
        lie(n, f, `${second.name} top-scored with ${b.runs} runs.`, second.runs !== b.runs); lie(n, f, `${b.name} made ${b.runs} runs, with ${n.fours} fours.`, b.fours !== n.fours && n.fours > 1);
        lie(n, f, `${bowl.name} took ${n.wickets} wickets.`, bowl.wickets !== n.wickets && n.wickets > 1); lie(n, f, `${n.battingTeam} scored ${b.runs} runs in all.`, b.runs !== n.runs); lie(n, f, `Over ${over.over + 1} went for ${b.runs} runs.`, b.runs !== over.runs);
        lie(n, f, `${n.battingTeam} won by ${n.wickets} wickets.`, !st.result!.includes(`by ${n.wickets} wicket`) && n.wickets > 1); lie(n, f, `${loser} won the match.`, !tied); lie(n, f, `${n.battingTeam} won the match.`, tied);
        lie(n, { ...f, result: null }, `${n.battingTeam} won the match.`, true);
      }
      expect(tried).toBeGreaterThan(400);
    });
  });

  describe('asking the AI', () => {
    const right = `${i.battingTeam} made ${i.runs} runs in their innings. Chennai Chargers need ${i.runs + 1} runs to win.`;
    beforeEach(() => { replies = []; asked = []; pausedUntil = 0; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    it('gets a second and a third try, and is told what was wrong', async () => {
      replies = [`${i.battingTeam} made 500 runs.`, `${top.name} scored ${top.runs} runs.`, right];
      const r = await buildSummary(s, i);
      expect(r).toMatchObject({ source: 'ai', text: right }); expect(r.highlights).toHaveLength(3); expect(asked).toHaveLength(3);
      expect(asked[1].at(-1)!.content).toBe('Not allowed: the number 500 is not in the facts. Write it again, using only the facts.');
      expect(asked[2].at(-1)!.content).toContain('in the highlights'); // the page lists the top scorer under the text
    });
    it('asks again after a timeout', async () => { replies = [null, right]; expect((await buildSummary(s, i)).source).toBe('ai'); });
    it('a wrong summary is never shown: after three tries it is the computed one', async () => {
      replies = Array(5).fill(`${i.battingTeam} made 500 runs.`);
      const r = await buildSummary(s, i);
      expect(asked).toHaveLength(3); expect(r.source).toBe('template'); expect(r.text).toContain(`${i.runs}/${i.wickets}`); expect(r.text).not.toContain('500');
    });
    it('waits out a short rate-limit pause, but not a long one', async () => {
      replies = [right]; pausedUntil = Date.now() + 150;
      expect((await buildSummary(s, i)).source).toBe('ai'); expect(asked).toHaveLength(1);
      replies = [right]; pausedUntil = Date.now() + 60_000;
      expect((await buildSummary(s, i)).source).toBe('template'); expect(asked).toHaveLength(1);
    });
    it('never says again what the highlights say, nor gets the target wrong', () => {
      for (const [k, n] of s.innings.entries()) {
        const f = summaryFacts(s, n), plain = plainSummary(s, n), them = f.opponents!;
        expect(whySummaryRejected(plain, n, f), plain).toBeNull();
        for (const p of [...n.batters, ...n.bowlers]) expect(plain + JSON.stringify(f)).not.toContain(p.name);
        expect(plain).toContain(k === 0 ? `${them} need ${n.runs + 1} to win` : s.result);
      }
      const f = summaryFacts(s, i), n = i.runs;
      for (const t of [`Chennai Chargers need ${n + 1} runs to win.`, `Mumbai Mavericks set a target of ${n + 1} runs.`, `The Chargers will chase ${n + 1} runs.`]) expect(whySummaryRejected(t, i, f), t).toBeNull();
      for (const t of [`Chennai Chargers need ${n} runs to win.`, `Mumbai Mavericks need ${n + 1} runs to win.`, `Chennai Chargers made ${n} runs.`, `The target of ${n} runs awaits.`]) expect(whySummaryRejected(t, i, f), t).not.toBeNull();
    });
    it('a text about the biggest over or a player is written again', async () => {
      replies = [`Over 2 brought plenty for ${i.battingTeam}.`, `${other.name} shone for ${i.battingTeam}.`, right];
      expect((await buildSummary(s, i)).text).toBe(right); expect(asked).toHaveLength(3);
    });
    it('with no AI it is the computed one', async () => { const r = await buildSummary(s, i); expect(r.source).toBe('template'); expect(r.highlights).toHaveLength(3); });
  });
});
