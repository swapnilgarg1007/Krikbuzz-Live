import { describe, it, expect, vi, beforeEach } from 'vitest';

/** The "AI" in these tests says whatever the test tells it to, including lies. */
let aiSays: string | null = null;
let aiCalls = 0;
vi.mock('../src/ai/llm.js', async (orig) => ({ ...(await orig<any>()), llmEnabled: () => true, chat: async () => { aiCalls++; return aiSays; } }));

import { MatchSimulator, SQUADS } from '../src/cricket/simulator.js';
import { buildMatchState } from '../src/cricket/scorecard.js';
import { answerFromData, askMatch, clearReadings, FORMS, REFUSAL } from '../src/ai/ask.js';
import type { Ball } from '../src/cricket/types.js';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }
function play(seed: number, upTo = Infinity) {
  const sim = new MatchSimulator(TEAMS, 10, rng(seed));
  const balls: Ball[] = [];
  let b; while (balls.length < upTo && (b = sim.next())) balls.push({ matchId: 'demo', seq: balls.length + 1, cycle: 1, ...b, commentary: null });
  return { balls, state: buildMatchState('demo', 1, TEAMS, 10, balls, balls.length) };
}
const { balls, state } = play(7, 92);
const ask = (q: string) => answerFromData(q, state, balls);
beforeEach(() => { aiSays = null; aiCalls = 0; clearReadings(); });

describe('ask: never answers a different question', () => {
  it.each(['How many runs did Virat Kohli score?', 'how many runs did virat kohli score', 'kohli runs', 'Is Rohit Sharma out?', 'How many runs did Arjun Tendulkar score?',
    'How many wickets did Kabir Khan take?', 'How many runs did RCB score?', 'what did india score', 'CSK score'])('names who is not in the match: %s', (q) => {
    const a = ask(q)!;
    expect(a).toMatch(/^I can only answer from this match's ball-by-ball data, and there's no "/);
    expect(a).not.toMatch(/\d/);
  });

  it('the highest score in an over is about overs, not the top scorer', () => {
    const totals = state.innings.flatMap((i) => i.overRuns.map((o) => o.runs));
    for (const q of ['What is the highest score in an over?', "What's the most runs scored in an over?", 'Which over was the most expensive?', 'What was the biggest over?']) {
      expect(ask(q), q).toMatch(new RegExp(`^The most runs in an over so far: ${Math.max(...totals)} runs, in over`));
    }
    expect(ask('What is the highest score?')).toMatch(/^The top scorer is/);
  });

  it('leaves alone what it does not fully understand', () => {
    for (const q of ['how many runs in the powerplay?', 'What is the average score?', 'Which team has hit the most sixes?', 'who scored more runs, Arjun or Kabir?', 'what was the second wicket', 'How many batters scored over 20 runs?', 'How many catches has Arjun Mehta taken in the deep?', "Who hasn't batted?"])
      expect(ask(q), q).toBeNull();
  });
});

describe('ask: answers match an independent count, over 40 random matches', () => {
  it('economy, strike rate, overs, partnerships, scores, players', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { balls: bs, state: st } = play(seed * 97, 30 + seed * 2);
      const a = (q: string) => answerFromData(q, st, bs)!;
      const concededBy = new Map<string, { r: number; l: number; w: number }>();
      const bat = new Map<string, { r: number; b: number }>();
      for (const b of bs) {
        const x = concededBy.get(b.bowler) ?? { r: 0, l: 0, w: 0 };
        x.r += b.runsBat + (['wd', 'nb'].includes(b.extraType ?? '') ? b.extras : 0); x.l += b.legal ? 1 : 0; x.w += b.wicket && b.wicketKind !== 'run out' ? 1 : 0;
        concededBy.set(b.bowler, x);
        const y = bat.get(b.batter) ?? { r: 0, b: 0 }; y.r += b.runsBat; y.b += b.extraType === 'wd' ? 0 : 1; bat.set(b.batter, y);
      }
      const eco = [...concededBy.values()].filter((x) => x.l >= 6).map((x) => Math.round((x.r * 600) / x.l) / 100);
      expect(a('Which bowler has the best economy rate?')).toContain(`is ${Math.min(...eco)}, by`);
      expect(a('Who is the most expensive bowler?')).toContain(`is ${Math.max(...eco)}, by`);
      const top = Math.max(...[...bat.values()].map((x) => x.r));
      expect(a('Who is the top scorer?')).toMatch(new RegExp(`\\b${top}\\b`));
      const byOver = new Map<string, number>();
      for (const b of bs) byOver.set(`${b.innings}.${b.over}`, (byOver.get(`${b.innings}.${b.over}`) ?? 0) + b.runsBat + b.extras);
      expect(a('What is the highest score in an over?')).toContain(`so far: ${Math.max(...byOver.values())} run`);
      for (const [name, x] of bat) expect(a(`How many runs has ${name} scored?`)).toMatch(new RegExp(`^${name}, ${x.r} off ${x.b} ball`));
      for (const [name, x] of concededBy) expect(a(`How many wickets has ${name} taken?`)).toMatch(new RegExp(`^${name}: ${x.w} wickets? for ${x.r} run`));
      const best = Math.max(...st.innings.flatMap((i) => i.partnerships.map((p) => p.runs)));
      expect(a('What is the biggest partnership?')).toContain(`is ${best}, by`);
    }
  });
});

describe('ask: the AI can only rephrase, never answer', () => {
  it('every form offered to the AI is one the code can answer', () => {
    for (const f of FORMS) {
      const q = f.replace('PLAYER', 'Arjun Mehta').replace('TEAM', 'Mumbai Mavericks').replace('innings N', 'innings 1').replace(/\bN\b/, '3');
      const a = ask(q);
      expect(a, q).toBeTruthy(); expect(a, q).not.toBe(REFUSAL);
    }
  });
  it.each(['Kabir Shah scored 500 runs.', 'Kabir Shah scored seven hundred runs.', 'He has 500 runs', 'Mumbai Mavericks 999/0', 'Virat Kohli scored 82', 'The best batter is Kabir Shah with 45 runs.', '{"answer": "500"}', ''])(
    'a lying AI is never shown: %s', async (lie) => {
      for (const q of ['So tell me honestly, did Kabir Shah really reach 500 runs today?', 'Which two sides are contesting this game?', 'Who impressed everyone tonight?', 'How is Kabir Shah looking tonight?']) {
        clearReadings(); aiSays = lie;
        const r = await askMatch(q, state, balls);
        expect(r.answer).not.toMatch(/500|999|seven hundred|45 runs|Kohli/);
        expect(r.answer).not.toBe(lie);
      }
    });
  it('uses a faithful rephrasing, and the numbers come from the data', async () => {
    aiSays = 'Which teams are playing?';
    expect(await askMatch('Which two sides are contesting this game?', state, balls)).toEqual({ answer: 'Mumbai Mavericks are playing Chennai Chargers, 10 overs a side.', source: 'ai' });
    aiSays = 'How is Arjun Mehta doing?';
    const i = state.innings[0].batters.find((b) => b.name === 'Arjun Mehta')!;
    const r = await askMatch('Is Arjun Mehta looking dangerous out there?', state, balls);
    expect(r.source).toBe('ai'); expect(r.answer).toContain(`Arjun Mehta, ${i.runs} off ${i.balls}`);
  });
  it('rejects a rephrasing that changes the question', async () => {
    const cases: [string, string][] = [
      ['Who smacked the longest-ever sixes tonight?', 'Who is the top scorer?'],                 // dropped "sixes"
      ['Which team has hit the most sixes?', 'Who has hit the most sixes?'],                      // dropped "team"
      ['Is Arjun Mehta looking dangerous out there?', 'How is Kabir Shah doing?'],               // another player
      ['How are Mumbai looking overall tonight?', 'What is the score of Chennai Chargers?'],      // another team
      ['Tell me honestly about the vibe in over 3', 'What happened in over 4?'],                  // another over
      ['how many runs in the powerplay?', 'What is the score?'],                                  // "powerplay" can't be dropped
      ['Who scored the fewest runs?', 'Who is the top scorer?'],
    ];
    for (const [q, rewrite] of cases) { clearReadings(); aiSays = rewrite; expect((await askMatch(q, state, balls)).source, q).toBe('refused'); }
  });
  it('gives the same question the same answer, and asks the AI once', async () => {
    aiSays = 'Which teams are playing?';
    const first = await askMatch('Which two sides are contesting this game?', state, balls);
    aiSays = 'UNANSWERABLE';
    expect(await askMatch('which two sides are contesting this game? ', state, balls)).toEqual(first);
    expect(aiCalls).toBe(1);
  });
  it('known questions never need the AI', async () => {
    for (const q of ['Which bowler has the best economy rate?', 'What is the highest score in an over?', 'Who is the top scorer?', 'What happened in the last over?', 'How many runs are needed to win?', 'Who is bowling right now?', 'Summarise the current innings', 'What is the current run rate?'])
      expect((await askMatch(q, state, balls)).source, q).toBe('data');
    expect(aiCalls).toBe(0);
  });
});

describe('who is on strike, after every ball of 200 matches', () => {
  it('is the batter who faces the next ball', () => {
    let wickets = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { balls: bs } = play(seed * 31);
      // Rebuilding the scorecard for every ball is quadratic, so check wickets and over ends plus a sample.
      for (let n = 1; n < bs.length; n++) {
        const [b, next] = [bs[n - 1], bs[n]];
        if (next.innings !== b.innings) continue;
        if (!b.wicket && b.ballInOver !== 6 && n % 7) continue;
        if (b.wicket) wickets++;
        const i = buildMatchState('demo', 1, TEAMS, 10, bs.slice(0, n), n).innings.at(-1)!;
        expect([i.striker, i.nonStriker], `match ${seed}, after ball ${n}`).toEqual([next.batter, next.nonStriker]);
      }
    }
    expect(wickets).toBeGreaterThan(500);
  });
  it('fall of wickets and partnerships add up to the score', () => {
    for (let seed = 1; seed <= 50; seed++) for (const i of play(seed * 13).state.innings) {
      expect(i.partnerships.reduce((n, p) => n + p.runs, 0)).toBe(i.runs);
      expect(i.fallOfWickets).toHaveLength(i.wickets);
      let last = 0; for (const f of i.fallOfWickets) { expect(f.score).toBeGreaterThanOrEqual(last); expect(f.score).toBeLessThanOrEqual(i.runs); last = f.score; }
      expect(i.batters.every((b) => SQUADS[i.battingTeam].includes(b.name))).toBe(true);
    }
  });
});
