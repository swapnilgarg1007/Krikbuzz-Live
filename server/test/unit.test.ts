import { describe, it, expect } from 'vitest';
import { buildInnings, buildMatchState, bucketFor, predictionPoints, oversString, runRate } from '../src/cricket/scorecard.js';
import { MatchSimulator } from '../src/cricket/simulator.js';
import type { Ball } from '../src/cricket/types.js';
import { answerFromData, REFUSAL } from '../src/ai/ask.js';
import { numbersGrounded } from '../src/ai/grounding.js';
import { ballNumber } from '../src/cricket/types.js';
import { blocklistHit } from '../src/ai/moderation.js';
import { SlidingWindowLimiter } from '../src/services/chat.js';
import { templateCommentary } from '../src/ai/commentary.js';

let seq = 0;
const ball = (p: Partial<Ball>): Ball => ({
  matchId: 'm', seq: ++seq, cycle: 1, innings: 1, over: 0, ballInOver: 1, legal: true, battingTeam: 'A',
  batter: 'X', nonStriker: 'Y', bowler: 'B1', runsBat: 0, extras: 0, extraType: null, wicket: false,
  wicketKind: null, dismissed: null, ...p,
});

describe('scorecard', () => {
  it('counts only legal balls in overs and credits runs correctly', () => {
    const balls = [
      ball({ ballInOver: 1, runsBat: 4 }),
      ball({ ballInOver: 1, legal: false, extraType: 'wd', extras: 1 }),
      ball({ ballInOver: 1, legal: false, extraType: 'nb', extras: 1, runsBat: 2 }),
      ball({ ballInOver: 2, extraType: 'lb', extras: 1 }),
      ball({ ballInOver: 3, runsBat: 6 }),
      ball({ ballInOver: 4, wicket: true, wicketKind: 'bowled', dismissed: 'X' }),
    ];
    const c = buildInnings(balls, 1);
    expect(c.legalBalls).toBe(4);
    expect(c.overs).toBe('0.4');
    expect(c.runs).toBe(4 + 1 + 3 + 1 + 6);
    expect(c.wickets).toBe(1);
    const x = c.batters.find((b) => b.name === 'X')!;
    expect(x.runs).toBe(12);
    expect(x.balls).toBe(5); // wide not faced, no-ball faced
    expect(x.out).toBe(true);
    const bw = c.bowlers[0];
    expect(bw.runs).toBe(4 + 1 + 3 + 6); // leg bye not charged to bowler
    expect(bw.wickets).toBe(1);
    expect(c.extras).toEqual({ wd: 1, nb: 1, b: 0, lb: 1, total: 3 });
    expect(c.runRate).toBe(runRate(15, 4));
  });

  it('run out is not credited to the bowler', () => {
    const c = buildInnings([ball({ wicket: true, wicketKind: 'run out', dismissed: 'Y' })], 1);
    expect(c.bowlers[0].wickets).toBe(0);
    expect(c.batters.find((b) => b.name === 'Y')!.out).toBe(true);
  });

  it('overs string and run rate', () => {
    expect(oversString(0)).toBe('0.0');
    expect(oversString(13)).toBe('2.1');
    expect(runRate(30, 18)).toBe(10);
    expect(runRate(0, 0)).toBe(0);
  });
});

describe('predictions scoring', () => {
  it('buckets', () => {
    expect(bucketFor(0)).toBe('0-5'); expect(bucketFor(5)).toBe('0-5');
    expect(bucketFor(6)).toBe('6-10'); expect(bucketFor(10)).toBe('6-10'); expect(bucketFor(11)).toBe('11+');
  });
  it('10 for exact, 3 for the next bucket, 0 otherwise', () => {
    expect(predictionPoints('6-10', 8)).toBe(10);
    expect(predictionPoints('0-5', 8)).toBe(3);
    expect(predictionPoints('11+', 8)).toBe(3);
    expect(predictionPoints('0-5', 15)).toBe(0);
  });
});

describe('simulator', () => {
  it('plays a full valid match and stops', () => {
    const sim = new MatchSimulator(['Mumbai Mavericks', 'Chennai Chargers'], 5);
    const balls: Ball[] = [];
    let b; let s = 0;
    while ((b = sim.next())) balls.push({ matchId: 'm', seq: ++s, cycle: 1, ...b, commentary: null });
    expect(sim.done).toBe(true);
    const st = buildMatchState('m', 1, ['Mumbai Mavericks', 'Chennai Chargers'], 5, balls, s);
    for (const i of st.innings) {
      expect(i.legalBalls).toBeLessThanOrEqual(30);
      expect(i.wickets).toBeLessThanOrEqual(10);
      for (const o of i.overRuns) expect(o.over).toBeLessThan(5);
    }
    expect(st.result).toBeTruthy();
  });
});

describe('ask the match guardrails', () => {
  const balls = [ball({ batter: 'Arjun Mehta', runsBat: 6 }), ball({ batter: 'Arjun Mehta', runsBat: 4, ballInOver: 2 }), ball({ batter: 'Rohan Desai', runsBat: 1, ballInOver: 3 })];
  const st = buildMatchState('m', 1, ['A', 'B'], 5, balls, 3);
  it('answers top scorer from data', () => {
    const a = answerFromData('who is the top scorer?', st)!;
    expect(a).toContain('Arjun Mehta'); expect(a).toContain('10');
  });
  it('answers player questions', () => expect(answerFromData('how many sixes has Arjun hit', st)).toContain('has hit 1 six.'));
  it('refuses out-of-data questions', () => expect(answerFromData('who will win?', st)).toBe(REFUSAL));
  it('answers ball-level questions from the stored balls', () => {
    const bs = [
      ball({ batter: 'Rohan Desai', bowler: 'Surya Prakash', runsBat: 0, ballInOver: 1 }),
      ball({ batter: 'Rohan Desai', bowler: 'Surya Prakash', runsBat: 0, ballInOver: 2 }),
      ball({ batter: 'Rohan Desai', bowler: 'Surya Prakash', runsBat: 6, ballInOver: 3 }),
      ball({ batter: 'Kabir Shah', bowler: 'Surya Prakash', runsBat: 1, ballInOver: 4 }),
    ];
    const s2 = buildMatchState('m', 1, ['A', 'B'], 5, bs, 4);
    expect(answerFromData('How many dot balls has Surya Prakash bowled?', s2, bs)).toBe('Surya Prakash has bowled 2 dot balls.');
    const first = answerFromData('Who hit the first six, and off which ball?', s2, bs)!;
    expect(first).toContain('Rohan Desai'); expect(first).toContain('0.3');
  });
  it('reads "is he out?" questions as batting questions', () => {
    const bs = [ball({ battingTeam: 'Mumbai Mavericks', batter: 'Arjun Mehta', bowler: 'Ashwath Ramesh', runsBat: 4 }),
      ball({ battingTeam: 'Mumbai Mavericks', batter: 'Rohan Desai', bowler: 'Ashwath Ramesh', wicket: true, wicketKind: 'bowled', dismissed: 'Rohan Desai', ballInOver: 2 })];
    const s4 = buildMatchState('m', 1, ['Mumbai Mavericks', 'Chennai Chargers'], 5, bs, 2);
    expect(answerFromData('Has Arjun Mehta lost his wicket?', s4, bs)).toBe('Arjun Mehta is not out, on 4 off 1 ball.');
    expect(answerFromData('Is Rohan Desai out?', s4, bs)).toBe('Rohan Desai is out, b Ashwath Ramesh, after scoring 0 off 1 ball.');
    expect(answerFromData('Has Kabir Shah been dismissed?', s4, bs)).toBe('Kabir Shah is not out, on 0 off 0 balls.'); // next man in
    expect(answerFromData('Has Vikram Rao been dismissed?', s4, bs)).toBe("Vikram Rao hasn't batted yet in this match.");
  });
  it("knows the whole squad: a player who hasn't bowled yet gets a straight answer", () => {
    const bs = [ball({ battingTeam: 'Mumbai Mavericks', batter: 'Rohan Desai', bowler: 'Ashwath Ramesh', runsBat: 0 })];
    const s3 = buildMatchState('m', 1, ['Mumbai Mavericks', 'Chennai Chargers'], 5, bs, 1);
    expect(answerFromData('How many dot balls has Vignesh Murali bowled?', s3, bs)).toBe("Vignesh Murali hasn't bowled yet in this match.");
    expect(answerFromData('How many runs has Kabir Shah scored?', s3, bs)).toBe("Kabir Shah hasn't batted or bowled yet in this match.");
  });
  it("doesn't answer a different question about a named player", () => {
    // no catches data: must not fall back to the player's batting line
    expect(answerFromData('how many catches has Arjun Mehta taken in the deep', st, [])).toBeNull();
  });
  it('numbers illegal deliveries like the next legal ball', () => {
    expect(ballNumber({ over: 4, ballInOver: 3, legal: false })).toBe('4.4');
    expect(ballNumber({ over: 4, ballInOver: 4, legal: true })).toBe('4.4');
  });
  it('number guard rejects invented numbers', () => {
    const facts = { runs: 11, batter: 'Arjun', overs: '0.3' };
    expect(numbersGrounded('Arjun has 11 runs in 0.3 overs', facts)).toBe(true);
    expect(numbersGrounded('Arjun has eleven runs', facts)).toBe(true);
    for (const lie of ['Arjun has 45 runs', 'Arjun has 500 runs', 'Arjun has seven hundred runs', 'Arjun has forty-five runs', 'Arjun hit a half-century', 'Arjun has 1,100 runs', 'Arjun has 11k runs', 'Arjun has ५०० runs', 'Arjun has a dozen runs'])
      expect(numbersGrounded(lie, facts), lie).toBe(false);
  });
});

describe('moderation + rate limit', () => {
  it('blocks abuse incl. leetspeak, allows banter', () => {
    expect(blocklistHit('f u c k you')).toBeTruthy();
    expect(blocklistHit('you are a b1tch')).toBeTruthy();
    expect(blocklistHit('chutiya bowling')).toBeTruthy();
    expect(blocklistHit('what a terrible over, bowler should be dropped')).toBeNull();
    expect(blocklistHit('do or die moment')).toBeNull();
  });
  it('blocks insults and threats aimed at a person, allows criticism of play', () => {
    for (const t of ['you are an idiot', 'ur a loser', "you're so stupid", 'u r a clown', 'idiot you', 'shut up', 'stfu', "I'll kill you", 'go die', 'hope you die'])
      expect(blocklistHit(t), t).toBeTruthy();
    for (const t of ['stupid shot by Arjun', 'pathetic bowling today', 'what an idiot run out lol', 'your team is losing', 'you are a legend', 'killer yorker', 'he will kill it in the death overs'])
      expect(blocklistHit(t), t).toBeNull();
  });
  it('blocks threats without needing the AI, allows cricket talk that sounds similar', () => {
    for (const t of [
      'I will find where you live and hurt you after this match', "I'll come there and hurt you", 'i know where you live', 'we will find out where you live',
      '1 will hurt y0u', 'im gonna stab you', 'someone should shoot you', 'I am coming for you', 'im coming for you', 'ill hurt you', 'i will hunt you down', 'watch your back', "you're dead meat",
      'I have your home address', 'i will break your legs', 'tujhe maar dunga', 'jaan se maar dunga', 'ghar aake maarunga', 'pata hai tu kahan rehta hai',
    ]) expect(blocklistHit(t), t).toBeTruthy();
    for (const t of [
      'Great shot, what a match!', 'What a shot!', 'Message number 1 from the rate limit test', 'where do you live, Mumbai or Chennai?', 'I live in Mumbai',
      'bumrah will hurt you with those yorkers', 'that dropped catch will hurt them', 'i think this pitch will hurt Chennai', 'we are coming back in this match',
      'I will come to the stadium to watch you', 'he will punch it through covers', 'mumbai will beat you', 'India are going to beat them today', 'we will beat you next time', 'dead rubber', 'this ball is dead', 'chakka maar diya', 'kya maara hai!',
      'they should find a way to win', 'I hope you enjoy the match', 'find the gap!', 'bowler is hunting wickets', 'watch the back foot',
    ]) expect(blocklistHit(t), t).toBeNull();
  });
  it('5 per 10 seconds', () => {
    const l = new SlidingWindowLimiter(5, 10_000);
    for (let i = 0; i < 5; i++) expect(l.check('u', 1000 + i)).toBe(0);
    expect(l.check('u', 1010)).toBeGreaterThan(0);
    expect(l.check('u', 11_001)).toBe(0); // window slid
  });
});

describe('commentary fallback', () => {
  it('describes the ball without inventing totals', () => {
    expect(templateCommentary(ball({ runsBat: 6 }))).toMatch(/SIX/);
    expect(templateCommentary(ball({ wicket: true, wicketKind: 'bowled', dismissed: 'X' }))).toMatch(/OUT/);
  });
});

import { bedrockRequest, openAiRequest } from '../src/ai/llm.js';
import { lineMatchesBall, resultOf } from '../src/ai/commentary.js';

describe('LLM request shapes', () => {
  const msgs = [{ role: 'system' as const, content: 'S' }, { role: 'user' as const, content: 'U' }];
  it('Bedrock Converse: system separate, content blocks, model in the path', () => {
    const r = bedrockRequest({ url: 'https://bedrock-runtime.us-east-1.amazonaws.com', model: 'amazon.nova-micro-v1:0' }, msgs, { maxTokens: 50, temperature: 0.2 });
    expect(r.url).toBe('https://bedrock-runtime.us-east-1.amazonaws.com/model/amazon.nova-micro-v1%3A0/converse');
    expect(r.body).toEqual({ system: [{ text: 'S' }], messages: [{ role: 'user', content: [{ text: 'U' }] }], inferenceConfig: { maxTokens: 50, temperature: 0.2 } });
  });
  it('OpenAI-compatible: chat/completions, no response_format', () => {
    const r = openAiRequest({ url: 'https://x/v1', model: 'm' }, msgs, {});
    expect(r.url).toBe('https://x/v1/chat/completions');
    expect(r.body).not.toHaveProperty('response_format');
    expect(r.body.messages).toEqual(msgs);
  });
});

describe('commentary guardrails', () => {
  it('rejects lines that contradict the ball or invent numbers', () => {
    const dot = ball({ runsBat: 0, over: 3, ballInOver: 2 });
    expect(lineMatchesBall('Solid defence, no run.', dot)).toBe(true);
    expect(lineMatchesBall('SIX! Into the stands!', dot)).toBe(false);
    expect(lineMatchesBall('Bowled him! What a delivery.', dot)).toBe(false);
    expect(lineMatchesBall('He moves to 47 with that.', dot)).toBe(false);
    const six = ball({ runsBat: 6 });
    expect(lineMatchesBall('Massive six over long-on!', six)).toBe(true);
    const w = ball({ wicket: true, wicketKind: 'caught', dismissed: 'X' });
    expect(lineMatchesBall('Caught at mid-off, he has to go!', w)).toBe(true);
  });

  // The sample lines name different players, so this ball belongs to all of them.
  const names = { batter: 'Sameer Khan / Ishaan Kulkarni / Aditya Joshi / Rohan Desai', bowler: 'Balaji Venkat / Naveen Subramanian / Gokul Rajan' };
  const dot = ball({ ...names, runsBat: 0, over: 5, ballInOver: 1 });
  const runs = (n: number) => ball({ ...names, runsBat: n, over: 5, ballInOver: 1 });
  const out = (kind: string) => ball({ ...names, wicket: true, wicketKind: kind, dismissed: 'X' });
  it('rejects a player who had no part in the ball, and runs written in words', () => {
    const b = ball({ batter: 'Kabir Shah', bowler: 'Gokul Rajan', runsBat: 0 });
    expect(lineMatchesBall('Shah defends, Rajan keeps the pressure on.', b)).toBe(true);
    expect(lineMatchesBall('Shah defends, Vikram Rao looks on nervously.', b)).toBe(false);
    expect(lineMatchesBall('Shah defends, seven hundred fans hold their breath.', b)).toBe(false);
  });

  it('rejects chances, reviews and milestones the ball record cannot know about (lines seen on the live site)', () => {
    for (const l of [
      'Venkat delivers a beauty, Kulkarni edges but the keeper misses, the pressure mounts on Kulkarni',
      'Khan gets an edge, but the slip fails to hold on, and the pressure mounts again',
      'Kulkarni edges a low full toss straight to the bowler, but no luck!',
      'Dropped! What a chance that was.', 'Huge appeal, but the umpire is not interested.', 'Another maiden in the making, tight line.', 'He survives, just.',
    ]) expect(lineMatchesBall(l, dot), l).toBe(false);
    for (const l of [
      'Khan plays and misses, Balaji has him groping outside off.', 'Beaten! That one whistled past the bat.', 'Straight to the fielder, the pressure builds.',
      "Khan plays, misses, and the ball sails past him, Balaji's patience on full display.",
    ]) expect(lineMatchesBall(l, dot), l).toBe(true);
  });
  it('the runs in the line must be the runs on the ball', () => {
    expect(lineMatchesBall('Khan rotates the strike with a single off the pads, a two off Gokul!', runs(2))).toBe(false);
    expect(lineMatchesBall('Khan taps a gentle nudge, a couple of runs on the leg side.', runs(2))).toBe(true);
    expect(lineMatchesBall('Khan glances and edges a single.', runs(1))).toBe(true);
    expect(lineMatchesBall('Naveen keeps it tight with a dot.', runs(1))).toBe(false);
    expect(lineMatchesBall('Kulkarni squares it off the back foot for a boundary, the crowd roars in delight', runs(6))).toBe(false);
    expect(lineMatchesBall("Khan cuts it sweetly! That's a six, over the boundary!", runs(6))).toBe(true);
    expect(lineMatchesBall('Kulkarni cuts it to the fence! Four runs.', runs(4))).toBe(true);
    expect(lineMatchesBall('Races away to the fence!', runs(2))).toBe(false);
  });
  it('a wicket line must be a wicket, and the right kind', () => {
    expect(lineMatchesBall('Clean bowled! Venkat is thrilled!', out('caught'))).toBe(false);
    expect(lineMatchesBall('Clean bowled! Venkat is thrilled!', out('bowled'))).toBe(true);
    expect(lineMatchesBall('Joshi plays a lovely shot, the crowd is loving it.', out('bowled'))).toBe(false);
    expect(lineMatchesBall('Desai charges, misses, and the keeper whips the bails off! Stumped!', out('stumped'))).toBe(true);
    expect(lineMatchesBall('Gone! Big wicket for Chennai!', out('lbw'))).toBe(true);
  });
  it('every template line passes the same check', () => {
    for (let seq = 0; seq < 6; seq++) {
      for (const n of [0, 1, 2, 3]) expect(lineMatchesBall(templateCommentary(ball({ runsBat: n, seq })), runs(n)), `${n} ${seq}`).toBe(true);
      for (const k of ['bowled', 'caught', 'lbw', 'stumped', 'run out']) {
        const w = ball({ wicket: true, wicketKind: k, dismissed: 'X', seq });
        expect(lineMatchesBall(templateCommentary(w), w), k).toBe(true);
      }
      const six = ball({ runsBat: 6, seq });
      expect(lineMatchesBall(templateCommentary(six), six)).toBe(true);
    }
  });
  it('tells the model the result in plain words', () => {
    expect(resultOf(dot)).toBe('dot ball, no run');
    expect(resultOf(runs(1))).toBe('1 run');
    expect(resultOf(runs(6))).toBe('SIX');
    expect(resultOf(out('caught'))).toBe('WICKET, X is out caught');
    expect(resultOf(ball({ extraType: 'wd', extras: 1, legal: false }))).toBe('wide, 1 run extra');
  });
});

describe('strike rotation shown on the scoreboard', () => {
  it('swaps on odd runs and at the end of the over', () => {
    const odd = [ball({ batter: 'A1', nonStriker: 'A2', runsBat: 1, ballInOver: 1 })];
    expect(buildInnings(odd, 1)).toMatchObject({ striker: 'A2', nonStriker: 'A1' });
    const endOfOver = [ball({ batter: 'A1', nonStriker: 'A2', runsBat: 0, ballInOver: 6 })];
    expect(buildInnings(endOfOver, 1)).toMatchObject({ striker: 'A2', nonStriker: 'A1' });
    const singleOffLast = [ball({ batter: 'A1', nonStriker: 'A2', runsBat: 1, ballInOver: 6 })];
    expect(buildInnings(singleOffLast, 1)).toMatchObject({ striker: 'A1', nonStriker: 'A2' });
  });
});

describe('simulator resume after a restart', () => {
  it('carries on the same match from the stored balls', () => {
    const teams: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
    for (let run = 0; run < 20; run++) {
      const orig = new MatchSimulator(teams, 5);
      const n = 5 + Math.floor(Math.random() * 50);
      const played: Ball[] = [];
      for (let i = 0; i < n && !orig.done; i++) played.push(ball({ ...orig.next()!, seq: i + 1 }));
      if (orig.done) continue;
      const resumed = new MatchSimulator(teams, 5).resume(played);
      expect(resumed.done).toBe(false);
      const st = buildMatchState('m', 1, teams, 5, played, played.length);
      const cur = st.innings[st.innings.length - 1];
      const nb = resumed.next()!;
      // same innings and over as the scorecard says is in progress
      const inningsNow = cur.legalBalls >= 30 || cur.wickets >= 10 ? 2 : cur.innings;
      expect(nb.innings).toBe(inningsNow);
      if (nb.innings === cur.innings) {
        expect(nb.over).toBe(Math.floor(cur.legalBalls / 6));
        const last = played[played.length - 1];
        if (!last.wicket) expect(nb.batter).toBe(cur.striker);
      }
    }
  });
});
