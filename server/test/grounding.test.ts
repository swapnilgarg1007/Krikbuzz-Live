import { describe, it, expect } from 'vitest';
import { numbersGrounded, summaryGrounded, wordsToDigits } from '../src/ai/grounding.js';
import { buildSummary } from '../src/ai/summary.js';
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
  it('falls back to a computed summary with no AI', async () => {
    const r = await buildSummary(s, i);
    expect(r.text).toContain(`${i.runs}/${i.wickets}`); expect(r.highlights).toHaveLength(3);
  });
});
