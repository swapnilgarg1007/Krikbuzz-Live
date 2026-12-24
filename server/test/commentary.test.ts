import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The "AI" says whatever the test tells it to, one reply per call. */
let replies: (string | null)[] = [];
let asked: { role: string; content: string }[][] = [];
vi.mock('../src/ai/llm.js', async (orig) => ({
  ...(await orig<any>()), llmEnabled: () => true, llmWaitMs: () => 0, budgetLeft: () => 1,
  chat: async (m: any) => { asked.push([...m]); return replies.shift() ?? null; },
}));
vi.stubEnv('COMMENTARY_AI', 'all');
vi.stubEnv('COMMENTARY_PER_MINUTE', '5000');

const { EXAMPLES, examplesFor, forgetLines, generateCommentary, resultOf, templateCommentary, tidy, commentaryStats } = await import('../src/ai/commentary.js');
const { lineMatchesBall, whyRejected } = await import('../src/ai/commentary-check.js');
const { MatchSimulator } = await import('../src/cricket/simulator.js');
import type { Ball } from '../src/cricket/types.js';

let seq = 0;
const ball = (p: Partial<Ball> = {}): Ball => ({
  matchId: 'm', seq: ++seq, cycle: 1, innings: 1, over: 5, ballInOver: 1, legal: true, battingTeam: 'Mumbai Mavericks',
  batter: 'Kabir Shah', nonStriker: 'Vikram Rao', bowler: 'Gokul Rajan', runsBat: 0, extras: 0, extraType: null, wicket: false,
  wicketKind: null, dismissed: null, fielder: null, ...p,
});
const dot = ball(), runs = (n: number) => ball({ runsBat: n });
const out = (wicketKind: string, fielder: string | null = null) => ball({ wicket: true, wicketKind, dismissed: 'Kabir Shah', fielder });
const wide = ball({ extraType: 'wd', extras: 1, legal: false }), noBall = ball({ extraType: 'nb', extras: 1, legal: false });
const legBye = ball({ extraType: 'lb', extras: 1 }), bye = ball({ extraType: 'b', extras: 1 });

/** [ball, line] pairs. The label on failure is the line and the reason. */
const bad = (b: Ball, ...lines: string[]) => { for (const l of lines) expect(whyRejected(l, b), `should be turned down: ${l}`).not.toBeNull(); };
const good = (b: Ball, ...lines: string[]) => { for (const l of lines) expect(whyRejected(l, b), l).toBeNull(); };

describe('commentary: only what this ball can confirm', () => {
  it('turns down names that are not in the ball', () => {
    bad(runs(4), 'Virat Kohli would be proud of that four!', 'Kohli drives it for four!', 'Shah finds the boundary, just like Dhoni.', 'Shah hits Bumrah for four!', 'Shah drives, Vikram Rao looks on, four!',
      'Four! Shah and Rao are enjoying this.', 'That is four, and Karan Thapar loves it!', 'Karan drives it through the gap for four!', 'Mumbai have another four!', 'Four more for the Mavericks, great shot!');
    good(runs(4), 'Kabir Shah finds the gap, and that is four!', 'Cracked away by Shah for four, Gokul Rajan can only watch.', "Shah's timing is perfect, four runs!", 'FOUR! What a shot from Shah.');
    bad(out('caught', 'Neel Patil'), 'Caught by Joshi! Shah has to go.', 'Shah is caught by Vikram Rao!');
    good(out('caught', 'Neel Patil'), 'Caught by Patil! Shah has to go.', 'Up in the air, and Patil takes it! Shah has to go, Rajan strikes!');
  });

  it('turns down milestones and the match situation', () => {
    bad(runs(1), 'Shah nudges a single to get off the mark.', 'Shah opens his account with a single.', 'Shah brings up his fifty with a single!', 'A single, and Shah raises his bat.', 'One run, the partnership is growing.', 'A single keeps the run rate healthy.', 'One run closer to the target.');
    bad(runs(4), 'Shah brings up his fifty with a four!', 'Four! That is his half-century.', 'Four, and he moves to 47.', 'That is a hundred for Shah, what a four!');
  });

  it('turns down anything about other balls', () => {
    bad(runs(6), 'Another six from Shah!', 'Shah does it again, six!', 'Back-to-back sixes from Shah!', 'Two sixes in a row for Shah!', 'Six! His second six of the innings.', 'Finally Shah finds the ropes for six!', 'That is the first six from Shah!', 'Six! Shah is on a roll.');
    bad(dot, 'Rajan keeps him quiet again.', 'Three dots in a row from Rajan.', 'Still no run for Shah.', 'Rajan strikes back with a dot.', 'Rajan is tidy in this over, no run.');
    good(ball({ ballInOver: 6 }), 'Shah defends to finish the over, no run.');
    bad(ball({ ballInOver: 3 }), 'Shah defends to finish the over, no run.');
  });

  it('turns down the kind of delivery: the data does not have it', () => {
    bad(out('bowled'), 'Rajan nails the yorker and Shah is bowled!', 'Bowled him! That one spun back sharply, what spin!', 'Shah is bowled by a lovely inswinger!', 'Clean bowled by the slower ball!');
    bad(out('lbw'), 'Trapped lbw by a fuller delivery!', 'The ball swings in late and Shah is lbw!');
    bad(runs(6), 'Full toss, and Shah sends it for six!', 'Short ball, pulled away for six!', 'Shah smashes the bouncer for six!');
    good(runs(6), 'Shah swings hard and it is a huge six!', 'What a hit, six runs, Rajan can only watch it sail!');
    good(dot, 'What a delivery from Rajan, no run for Shah!', 'Rajan wins this battle, no run.');
    bad(dot, 'Rajan bowls a perfect line and length, no run.', 'A disciplined line from Rajan, nothing for Shah.', 'Rajan is right on the money, no run.', 'Spot on from Rajan, no run.'); bad(bye, 'Extra bounce from Rajan, and they take a bye.');
  });

  it('an edge needs runs off the bat or a catch', () => {
    bad(out('lbw'), 'Shah edges it and is trapped lbw!', 'Nicked onto the pads, out lbw!');
    bad(out('stumped', 'Harish Babu'), 'Shah nicks it and is stumped by Babu!');
    bad(dot, 'Shah edges it, no run.'); bad(bye, 'Edged past the keeper for a bye.');
    good(out('caught', 'Neel Patil'), 'Shah edges it and Patil takes the catch, gone!'); good(runs(1), 'Shah edges a single.');
  });

  it('"out" is fine unless it means a dismissal', () => {
    good(runs(6), 'Smashed out of the ground for six!', 'Shah hits it right out of the park, six!');
    good(runs(1), 'Shah works it out to deep cover for a single.', 'Pushed out to long-on, one run.');
    good(dot, 'Shah digs it out, no run.', 'Shah keeps it out, no run.');
    bad(runs(1), 'Shah is out!', 'OUT! Shah has to go.', 'He is run out taking a single.'); bad(dot, 'Shah is gone!', 'Rajan gets the wicket!');
  });

  it('turns down chances, reviews and other events the data does not have', () => {
    bad(dot, 'Rajan delivers a beauty, Shah edges but the keeper misses.', 'Shah gets an edge, but the slip fails to hold on.', 'Dropped! What a chance that was.', 'Huge appeal, but the umpire is not interested.', 'He survives, just.', 'So close to a wicket!');
    good(dot, 'Straight to the fielder, the pressure builds.', 'Solid defence, no run.', 'Not a run there, Rajan keeps it tight.', 'Shah leaves it alone, no run.');
  });

  it('the runs must be the runs on the ball', () => {
    bad(runs(2), 'Shah rotates the strike with a single.', 'Races away to the fence!', 'Shah drives for two and rotates the strike.', 'Shah takes three runs.');
    good(runs(2), 'Shah taps it away for a couple of runs.', 'Good running, they come back for two.');
    bad(runs(1), 'Rajan keeps it tight with a dot.', 'Shah plays and misses.', 'Shah defends solidly for a single.');
    bad(runs(6), 'Shah finds the boundary, the crowd roars!'); good(runs(6), "Shah cuts it sweetly! That's a six, over the boundary!");
    bad(runs(4), 'Four! Into the stands!', 'Shah clears the ropes, over the boundary for four!'); good(runs(4), 'Shah cuts it to the fence! Four runs.');
    bad(dot, 'SIX! Into the stands!', 'He moves to 47 with that.', 'Shah defends, seven hundred fans hold their breath.', 'Bowled him! What a delivery.');
  });

  it('a wicket line says so, with the right kind', () => {
    bad(out('caught', 'Neel Patil'), 'Clean bowled! Rajan is thrilled!', 'Shah misses and is caught.', 'Shah plays a lovely shot, the crowd is loving it.');
    good(out('bowled'), 'Clean bowled! Rajan is thrilled!', 'Rajan crashes through, the stumps are shattered, bowled him!');
    good(out('stumped', 'Harish Babu'), 'Shah charges, misses, and Babu whips the bails off! Stumped!');
    good(out('lbw'), 'Trapped in front! Shah has to walk back, lbw!', 'Gone! Big wicket for Rajan!');
    good(out('run out', 'Dev Nair'), 'Shah is short of the crease, run out by Nair!');
  });

  it('extras are what they were', () => {
    bad(wide, 'Shah drives, one run.', 'Shah pulls the wide away for one.', 'A tidy start from Rajan.'); good(wide, 'Too wide from Rajan, one extra.', 'Rajan strays down the leg side, a wide.');
    bad(runs(1), 'Wide from Rajan, one run.', 'No-ball! One run.', 'A leg bye for Shah.'); bad(noBall, 'Shah defends solidly.'); good(noBall, 'No-ball from Rajan, a free hit is coming!');
    good(legBye, 'Off the pads, and they steal a leg bye.'); bad(legBye, 'Shah drives for a leg bye.', 'One bye taken.'); good(bye, 'Past everyone, and they take a bye.');
  });

  it('the batter bats and the bowler bowls', () => {
    bad(runs(4), 'Rajan smashes it for four!', 'Shah delivers, and it goes for four!'); bad(out('bowled'), 'Rajan is bowled! What a moment!');
    good(out('bowled'), 'Rajan hits the stumps, Shah is bowled!');
  });

  it('nothing but a short line of plain text', () => {
    bad(dot, '', 'Dot.', 'No run! 🔥', '#Cricket no run for Shah', 'Result: dot ball, no run', 'शाह ने रोका, कोई रन नहीं', 'Shah defends, no run, '.repeat(8));
  });
});

describe('commentary: lines the real model wrote (Nova Micro, 22 Dec)', () => {
  it('keeps the true ones and turns down the rest', () => {
    good(runs(4), 'Shah squares it hard for a boundary against Gokul Rajan!', 'Kabir Shah cuts it firmly through the covers, a four!');
    good(runs(2), 'Kabir Shah pulls it through mid-wicket for two!'); good(runs(6), 'Kabir Shah pulls Gokul Rajan over deep mid-wicket for six!', 'Kabir Shah meets Gokul Rajan’s delivery with a towering six!');
    good(out('bowled'), 'Crack! Kabir Shah bowled by Gokul Rajan!'); good(out('lbw'), 'Kabir Shah is out lbw, a clean dismissal by Gokul Rajan.');
    good(out('stumped', 'Harish Babu'), 'Harish Babu completes a stunning stumping on Gokul Rajan’s delivery, Shah gone!'); good(out('run out', 'Dev Nair'), 'Dev Nair’s sharp throw runs out Kabir Shah off Gokul Rajan!');
    good(out('caught', 'Neel Patil'), 'Boom! Kabir Shah caught by Neel Patil off Gokul Rajan!'); bad(out('lbw'), 'Kabir Shah bowled him over, clean bowled by Gokul Rajan!');
    bad(dot, 'Kabir Shah finds no purchase against Gokul Rajan, another dot ball.', 'Shah pushes it up in the air but finds no takers, no run.');
  });
});

/** 275 lines the model wrote for the live demo, each marked by hand, and 320 written by hand to try the rules. */
const linesOf = (file: string) => readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
  const [mark, inOver, result, batter, bowler, ...line] = l.split(' | ');
  const [kind, ...fielder] = result.split(' ');
  const of = (p: Partial<Ball>) => ball({ batter, bowler, ballInOver: Number(inOver), ...p });
  const b = /^\d$/.test(kind) ? of({ runsBat: Number(kind) }) : kind === 'wd' ? of({ extraType: 'wd', extras: 1, legal: false }) : kind.startsWith('nb') ? of({ extraType: 'nb', extras: 1, runsBat: Number(kind.split('+')[1] ?? 0), legal: false })
    : kind === 'lb' || kind === 'b' ? of({ extraType: kind, extras: 1 }) : of({ wicket: true, wicketKind: kind.replace('-', ' '), dismissed: batter, fielder: fielder.join(' ') || null });
  return { ok: mark === 'ok', b, line: line.join(' | ') };
});

describe.each([['a live match by the real model (Nova Micro, 22 and 23 Dec)', linesOf('nova-lines.txt')], ['lines written by hand', linesOf('commentary-lines.txt')], ['fours, wides and byes, 23 Dec', linesOf('live-lines.txt')], ['149 balls in a row, 24 Dec', linesOf('live-lines-2.txt')]])('commentary: %s', (_name, LIVE) => {
  it('shows every line that is right', () => {
    const wronged = LIVE.filter((x) => x.ok && whyRejected(x.line, x.b)).map((x) => `${x.line}  <- ${whyRejected(x.line, x.b)}`);
    expect(wronged).toEqual([]);
  });
  it('turns down every line that is wrong', () => {
    expect(LIVE.filter((x) => !x.ok).length).toBeGreaterThan(20);
    expect(LIVE.filter((x) => !x.ok && !whyRejected(x.line, x.b)).map((x) => `${resultOf(x.b)}: ${x.line}`)).toEqual([]);
  });
});

describe('commentary: cricket sense', () => {
  it('a shot goes where that shot goes', () => {
    bad(runs(4), 'Shah pulls it through the covers for four!', 'Flicked past point by Shah, four!', 'Shah cuts it to fine leg for four!', 'Shah sweeps it past extra cover, four runs!');
    good(runs(4), 'Shah pulls it through mid-wicket for four!', 'Shah cuts it past point, four!', 'Shah reverse sweeps it past point for four!', 'Shah cuts loose, four through the leg side!', 'Shah flicks it to the fine leg fence, four!');
    bad(runs(1), 'Shah edges it down the ground for a single.'); good(runs(1), 'Shah edges it past the slips for a single.', 'Inside edge to fine leg, and they take a single.');
  });
  it('a ball that is held is a catch', () => {
    bad(runs(1), 'Shah chips it to the keeper for a single.', 'Straight to the keeper, and they take one.', 'The fielder catches it, just a single.', 'Shah edges it to slip and takes a single.');
    bad(dot, 'Shah drives it into the gloves, no run.', 'The fielder holds on to it, no run.');
    good(dot, 'Shah leaves it, and it carries through to the keeper.', 'Shah leaves it, straight to the keeper, no run.', 'The fielder picks it up, no run.');
    good(out('caught', 'Harish Babu'), 'Shah edges it to the keeper and Babu holds it, gone!');
  });
  it('a dot ball gets past nobody', () => {
    bad(dot, 'Shah drives it through the covers, no run.', 'Shah finds the gap, but no run.', 'Shah pushes it past the fielder, dot ball.');
    good(dot, "Shah can't find the gap, no run.", "No way past the infield for Shah.", 'Shah drives straight to cover, no run.');
    bad(dot, 'Shah pushes at it, and it goes nowhere near the fielders.');
  });
  it('on a dot ball it does not know that the batter missed', () => {
    bad(dot, 'Shah misses it.', 'Beaten! That one whistled past the bat.', 'Shah swings and fails to make contact.', 'Shah plays and misses, no run.', 'Shah swings hard and hits nothing but air!', 'It finds nothing but air.', 'Shah fails to connect, no run.', 'Rajan beats the bat!', 'That goes past the edge, no run.', "Shah can't get a bat on it.");
    // Bowled, stumped or a bye: there the data does say so.
    good(out('bowled'), 'Shah misses, and he is bowled!'); good(out('stumped', 'Harish Babu'), 'Shah misses, and Babu does the rest, stumped!'); good(bye, 'Shah misses, and they run a bye.');
    good(dot, 'Shah finds the fielder, no run.', 'Nothing doing for Shah.', 'Shah pats it back to Rajan, no run.');
  });
  it('runs belong to the batters', () => {
    bad(runs(2), 'The fielder gets two runs.', 'Rajan only gets two runs for that.', 'Rajan dives but can only take a couple.'); bad(runs(1), 'One run for Rajan.', 'A single, and Shah keeps the strike.');
    good(runs(2), 'Shah takes two off Rajan.', 'Two more to Shah as the fielder gets there late.'.replace('Two more', 'A couple')); good(ball({ runsBat: 1, ballInOver: 6 }), 'A single, and Shah keeps the strike.');
    bad(wide, 'Wide from Rajan, and Shah scampers a single.', 'A wide, and Shah scampers to the other end for an easy extra.', 'Wide, and they cross for one.', 'Rajan sprays it wide and Shah sneaks a run.'); good(wide, 'Wide from Rajan, that is an extra run.', 'Rajan gifts an extra, that is wide.');
    bad(runs(1), 'Shah flicks it and runs the extra.', 'An easy extra for Shah.', 'Shah nudges it past the fielder, but only one run for Rajan.', 'Shah pushes it, a single to Rajan.'); good(runs(1), 'Shah pushes it through extra cover for a single.', 'One run to Shah.'); good(dot, 'Shah defends solidly, no runs to Rajan.');
    bad(bye, 'That gives Shah a free run, a bye.', 'A bye, one run for Shah.'); good(bye, 'Past everyone, and Shah calls them through for a bye.');
  });
  it('"over" the ropes is not an over, and an innings may end', () => {
    good(runs(6), 'Shah lifts it over the ropes for six!', 'Six! That is a shot over the top.'); bad(dot, 'No run, a tidy over from Rajan.', 'Shah starts his innings with a dot.');
    good(out('bowled'), 'Bowled! Rajan ends his innings.'); bad(dot, "Rajan's pitch, no run."); good(runs(1), 'It dribbles off the pitch, and they take a single.');
  });
});

describe('commentary: templates', () => {
  it('every template line passes the same check, for every ball of 60 matches', () => {
    const kinds = new Set<string>();
    for (let n = 1; n <= 60; n++) {
      let x = n * 7919; const rng = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
      const sim = new MatchSimulator(['Mumbai Mavericks', 'Chennai Chargers'], 10, rng);
      let b, i = 0;
      while ((b = sim.next())) {
        const full = { matchId: 'demo', seq: ++i, cycle: 1, ...b } as Ball, line = templateCommentary(full);
        kinds.add(resultOf(full).split(',')[0] + (full.wicketKind ?? ''));
        expect(whyRejected(line, full), line).toBeNull();
        expect(line).toMatch(/^[A-Z0-9]/);
      }
    }
    expect(kinds.size).toBeGreaterThanOrEqual(12); // every kind of ball came up
  });
});

describe('commentary: asking the AI', () => {
  beforeEach(() => { replies = []; asked = []; commentaryStats.rejectedLines = []; vi.spyOn(console, 'warn').mockImplementation(() => {}); });

  it('tells the model the result in plain words', () => {
    expect(resultOf(dot)).toBe('dot ball, no run');
    expect(resultOf(runs(1))).toBe('1 run');
    expect(resultOf(runs(6))).toBe('SIX');
    expect(resultOf(out('caught', 'Neel Patil'))).toBe('WICKET, Kabir Shah is out caught by Neel Patil');
    expect(resultOf(out('caught', 'Gokul Rajan'))).toBe('WICKET, Kabir Shah is out caught and bowled');
    expect(resultOf(out('lbw'))).toBe('WICKET, Kabir Shah is out lbw');
    expect(resultOf(wide)).toBe('wide, 1 run extra');
  });

  it('uses a good line', async () => {
    replies = ['"Launched into the stands by Shah for six!"'];
    expect(await generateCommentary(runs(6))).toEqual({ text: 'Launched into the stands by Shah for six!', source: 'ai' });
    expect(asked[0].at(-1)!.content).toContain('Batter: Kabir Shah. Bowler: Gokul Rajan. Result: SIX.');
  });

  it('tries once more, saying what was wrong', async () => {
    replies = ['Another six from Shah!', 'What a strike from Shah, six runs!'];
    expect(await generateCommentary(runs(6))).toEqual({ text: 'What a strike from Shah, six runs!', source: 'ai' });
    expect(asked[1].at(-1)!.content).toMatch(/^Not allowed: it mentions other balls\. Write a different line/);
    expect(commentaryStats.rejectedLines).toEqual([{ result: 'SIX', line: 'Another six from Shah!', why: 'it mentions other balls' }]);
  });

  it('its own examples follow the rules', () => {
    for (const [facts, line] of EXAMPLES) {
      const [, result] = /Result: (.*)\. Style/.exec(facts)!, kind = /is out (lbw|caught)/.exec(result)?.[1] ?? null;
      const b = ball({ batter: 'Nikhil Bose', bowler: 'Farhan Qureshi', runsBat: result === 'SIX' ? 6 : result === 'FOUR' ? 4 : Number(/^(\d) run/.exec(result)?.[1] ?? 0), ...(kind ? { wicket: true, wicketKind: kind, dismissed: 'Nikhil Bose', fielder: kind === 'caught' ? 'Imran Rahman' : null } : {}), ...(result.startsWith('wide') ? { extraType: 'wd', extras: 1, legal: false } : {}) });
      expect(facts).toContain(`Result: ${resultOf(b)}.`);
      expect(whyRejected(line, b), line).toBeNull();
    }
  });

  it('names the words it has just used, so the lines vary', async () => {
    replies = ['Shah nudges it gently past point for a single.', 'Shah works it away, one run.'];
    await generateCommentary(runs(1)); await generateCommentary(runs(1));
    expect(asked[1].at(-1)!.content).toMatch(/ Do not use these words: .*nudge.*gentle/);
    replies = ['Shah flicks it away, and they scamper for a single.', 'Shah works it away, one run.'];
    await generateCommentary(runs(1)); await generateCommentary(runs(1));
    expect(asked[3].at(-1)!.content).toMatch(/ Do not use these words: scamper/); // "they scamper" used to be missed: it looked for "scampers"
  });

  it('a word that comes back all the same is swapped for a plain synonym', async () => {
    forgetLines();
    const say = async (n: number, l: string) => { replies = [l]; return (await generateCommentary(runs(n))).text; };
    expect(await say(1, 'Shah nudges it past point, and they scamper for a single.')).toBe('Shah nudges it past point, and they scamper for a single.');
    const next = await say(2, 'Shah nudges it past cover, and they scamper back for two.');
    expect(next).toMatch(/^Shah (pushes|works|steers|guides|places) it past cover, and they (run|jog|trot|hurry|race|dash) back for two\.$/);
    expect(await say(1, 'Tapped away softly, and Shah scampers through for one.')).toMatch(/ Shah (runs|jogs|trots|hurries|races|dashes) through for one\.$/);
    expect(await say(4, 'Shah cracks it through the covers for four!')).toBe('Shah cracks it through the covers for four!');
  });

  it('puts three slips of English right, and changes nothing else', async () => {
    const say = async (b: Ball, l: string) => { forgetLines(); replies = [l]; return (await generateCommentary(b)).text; };
    // the live site, 23 Dec
    expect(await say(runs(1), 'Shah steers it to the point, and they trot across for one.')).toBe('Shah steers it to point, and they trot across for one.');
    expect(await say(runs(4), "Shah slices it through the cover, and that's four!")).toBe("Shah slices it through the covers, and that's four!");
    expect(await say(runs(2), 'Shah flicks it past mid-wicket, and they make it to the other end for two.')).toBe('Shah flicks it past mid-wicket, and they make it there and back for two.');
    expect(await say(runs(2), 'Shah scurries to the other end, and they complete two.')).toBe('Shah scurries there and back, and they complete two.');
    expect(await say(dot, 'Shah taps it to mid-on, but no runs for Rajan.')).toBe('Shah taps it to mid-on, but no runs off Rajan.');
    expect(await say(dot, 'Shah leaves it, no run to Gokul Rajan.')).toBe('Shah leaves it, no run off Gokul Rajan.');
    // right as they are
    for (const [b, l] of [[runs(4), 'Shah drives it to the cover boundary for four!'], [runs(1), 'Shah works it through the covers for a single.'], [runs(1), 'Shah pushes it to the point fielder, and they steal one.'], [runs(1), 'Shah nudges it, and they run to the other end for one.'],
      [runs(2), 'Shah works it away, and they run to the other end and back for two.'], [dot, 'Shah drives to cover, no run for Shah.'], [dot, 'Shah defends it to the leg side, no run.'], [runs(2), 'Shah clips it to the deep, and they come back for two.']] as [Ball, string][]) expect(tidy(l, b)).toBe(l);
    // a bowler who shares a name with the batter: "for Kumar" may be the batter
    expect(tidy('Kumar plays it to mid-on, no runs for Kumar.', ball({ batter: 'Aravind Kumar', bowler: 'Manish Kumar' }))).toBe('Kumar plays it to mid-on, no runs for Kumar.');
  });

  it('a synonym fits the rest of the line: nobody hurries calmly, or trots a quick two', async () => {
    const after = async (seq: number, l: string, n: number) => { forgetLines(); replies = ['Shah works it away, and they scamper for a single.', l]; await generateCommentary(runs(1)); return (await generateCommentary(ball({ runsBat: n, seq }))).text; };
    for (let seq = 1; seq <= 12; seq++) {
      expect(await after(seq, 'Shah guides it to fine leg, and they calmly scamper for a single.', 1)).toMatch(/calmly (run|jog|trot) for a single\.$/);
      expect(await after(seq, 'Shah cuts it past point, and they scamper back for a quick two.', 2)).toMatch(/they (run|hurry|race|dash) back for a quick two\.$/);
    }
  });

  it('a phrase that was just used is asked for again, once, and the first line is kept if that brings nothing better', async () => {
    forgetLines(); replies = ['Rajan keeps it tight, no run for Shah.'];
    await generateCommentary(dot);
    asked = []; replies = ['Rajan keeps it tight, dot ball.', 'Shah pats it down to mid-on, no run.'];
    expect(await generateCommentary(dot)).toEqual({ text: 'Shah pats it down to mid-on, no run.', source: 'ai' });
    expect(asked).toHaveLength(2); expect(asked[1].at(-1)!.content).toMatch(/^True, but you said nearly the same/);
    for (const second of [null, 'Virat Kohli leaves it, no run.', 'Rajan keeps it tight again, no run.']) { asked = []; replies = ['Rajan keeps it tight, dot ball.', second as any]; expect((await generateCommentary(dot)).text).toBe('Rajan keeps it tight, dot ball.'); expect(asked).toHaveLength(2); }
  });

  it('275 lines the real model wrote, one after the other: no "scamper" or "nudge" twice within four lines', async () => {
    forgetLines();
    const lines = linesOf('nova-lines.txt').filter((x) => x.ok), before = lines.map((x) => x.line.toLowerCase()), after: string[] = [];
    for (const x of lines) { replies = [x.line]; const { text } = await generateCommentary(x.b); expect(whyRejected(text, x.b), text).toBeNull(); after.push(text.toLowerCase()); }
    const close = (ls: string[], w: RegExp) => ls.filter((l, i) => w.test(l) && ls.slice(Math.max(0, i - 3), i).some((p) => w.test(p))).length;
    expect(close(before, /scamper/)).toBeGreaterThan(10); expect(close(after, /scamper/)).toBe(0);
    expect(close(after, /nudges (it|this|that|one)/)).toBe(0);
  });

  it('sends a few examples, not all of them, with the same kind of ball among them', () => {
    for (const b of [dot, runs(1), runs(2), runs(4), runs(6), wide, bye, noBall, out('lbw'), out('caught', 'Neel Patil')]) {
      const ex = examplesFor(b);
      expect(ex.length).toBeGreaterThanOrEqual(5); expect(ex.length).toBeLessThanOrEqual(6); expect(new Set(ex.map((e) => e[0])).size).toBe(ex.length);
    }
    expect(examplesFor(runs(6)).at(-1)![0]).toContain('SIX'); expect(examplesFor(wide).at(-1)![0]).toContain('wide'); expect(examplesFor(out('bowled')).at(-1)![0]).toContain('WICKET');
  });

  it('falls back to a template after three bad lines, or no answer', async () => {
    replies = ['Virat Kohli hits it for six!', 'Shah brings up his fifty with a six!', 'Another six from Shah!', 'What a six from Shah!'];
    const r = await generateCommentary(runs(6));
    expect(r.source).toBe('template'); expect(r.text).toMatch(/^SIX! /); expect(asked).toHaveLength(3);
    replies = [];
    expect((await generateCommentary(runs(6))).source).toBe('template');
    expect(lineMatchesBall(r.text, runs(6))).toBe(true);
  });

  it('spends nothing on a ball nobody is watching', async () => {
    expect((await generateCommentary(runs(6), false)).source).toBe('template');
    expect(asked).toHaveLength(0);
  });
});
