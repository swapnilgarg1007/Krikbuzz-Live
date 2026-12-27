import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The "AI" says whatever the test tells it to, one reply per call. */
let replies: (string | null)[] = [];
let asked: { role: string; content: string }[][] = [];
vi.mock('../src/ai/llm.js', async (orig) => ({
  ...(await orig<any>()),
  llmEnabled: () => true,
  llmWaitMs: () => 0,
  budgetLeft: () => 1,
  chat: async (m: any) => {
    asked.push([...m]);
    return replies.shift() ?? null;
  },
}));
vi.stubEnv('COMMENTARY_AI', 'all');
vi.stubEnv('COMMENTARY_PER_MINUTE', '5000');

const {
  clumsy,
  forgetLines,
  generateCommentary,
  ownWords,
  promptFor,
  resultOf,
  rowsOf,
  templateCommentary,
  tidy,
  turnRound,
  commentaryStats,
} = await import('../src/ai/commentary.js');
const { OWN_LINES, partsOf, proven, skeleton, unproven } = await import('../src/ai/commentary-familiar.js');
const { kindOf, say: fill, VOICE } = await import('../src/ai/commentary-voice.js');
const { heard, readJudged, render } = await import('../scripts/learn-commentary.js');
const { lineMatchesBall, whyRejected } = await import('../src/ai/commentary-check.js');
const { MatchSimulator } = await import('../src/cricket/simulator.js');
import type { Ball } from '../src/cricket/types.js';

let seq = 0;
const ball = (p: Partial<Ball> = {}): Ball => ({
  matchId: 'm',
  seq: ++seq,
  cycle: 1,
  innings: 1,
  over: 5,
  ballInOver: 1,
  legal: true,
  battingTeam: 'Mumbai Mavericks',
  batter: 'Kabir Shah',
  nonStriker: 'Vikram Rao',
  bowler: 'Gokul Rajan',
  runsBat: 0,
  extras: 0,
  extraType: null,
  wicket: false,
  wicketKind: null,
  dismissed: null,
  fielder: null,
  ...p,
});
const dot = ball(),
  runs = (n: number) => ball({ runsBat: n });
const out = (wicketKind: string, fielder: string | null = null) => ball({ wicket: true, wicketKind, dismissed: 'Kabir Shah', fielder });
const wide = ball({ extraType: 'wd', extras: 1, legal: false }),
  noBall = ball({ extraType: 'nb', extras: 1, legal: false });
const legBye = ball({ extraType: 'lb', extras: 1 }),
  bye = ball({ extraType: 'b', extras: 1 });

/** [ball, line] pairs. The label on failure is the line and the reason. */
const bad = (b: Ball, ...lines: string[]) => {
  for (const l of lines) expect(whyRejected(l, b), `should be turned down: ${l}`).not.toBeNull();
};
const good = (b: Ball, ...lines: string[]) => {
  for (const l of lines) expect(whyRejected(l, b), l).toBeNull();
};

describe('commentary: only what this ball can confirm', () => {
  it('turns down two halves that do not fit together', () => {
    bad(
      runs(4),
      'Shah lifts it powerfully to the fence! Four runs all along the ground!',
      'Shah lofts it over mid-on, and it races along the carpet for four!',
      'Shah pulls it past the keeper for four!',
      'Shah drives it hard beyond the keeper, and that is four!',
    );
    bad(runs(3), 'Shah pulls it hard past the keeper, and they run three.');
    good(
      runs(4),
      'Shah drives it along the ground through the covers for four!',
      'Shah edges it past the keeper, and it runs away for four!',
      'Shah lifts it over mid-on, and it goes all the way for four!',
    );
  });
  it('turns down names that are not in the ball', () => {
    bad(
      runs(4),
      'Virat Kohli would be proud of that four!',
      'Kohli drives it for four!',
      'Shah finds the boundary, just like Dhoni.',
      'Shah hits Bumrah for four!',
      'Shah drives, Vikram Rao looks on, four!',
      'Four! Shah and Rao are enjoying this.',
      'That is four, and Karan Thapar loves it!',
      'Karan drives it through the gap for four!',
      'Mumbai have another four!',
      'Four more for the Mavericks, great shot!',
    );
    good(
      runs(4),
      'Kabir Shah finds the gap, and that is four!',
      'Cracked away by Shah for four, Gokul Rajan can only watch.',
      "Shah's timing is perfect, four runs!",
      'FOUR! What a shot from Shah.',
    );
    bad(out('caught', 'Neel Patil'), 'Caught by Joshi! Shah has to go.', 'Shah is caught by Vikram Rao!');
    good(
      out('caught', 'Neel Patil'),
      'Caught by Patil! Shah has to go.',
      'Up in the air, and Patil takes it! Shah has to go, Rajan strikes!',
    );
  });

  it('turns down milestones and the match situation', () => {
    bad(
      runs(1),
      'Shah nudges a single to get off the mark.',
      'Shah opens his account with a single.',
      'Shah brings up his fifty with a single!',
      'A single, and Shah raises his bat.',
      'One run, the partnership is growing.',
      'A single keeps the run rate healthy.',
      'One run closer to the target.',
    );
    bad(
      runs(4),
      'Shah brings up his fifty with a four!',
      'Four! That is his half-century.',
      'Four, and he moves to 47.',
      'That is a hundred for Shah, what a four!',
    );
  });

  it('turns down anything about other balls', () => {
    bad(
      runs(6),
      'Another six from Shah!',
      'Shah does it again, six!',
      'Back-to-back sixes from Shah!',
      'Two sixes in a row for Shah!',
      'Six! His second six of the innings.',
      'Finally Shah finds the ropes for six!',
      'That is the first six from Shah!',
      'Six! Shah is on a roll.',
    );
    bad(
      dot,
      'Rajan keeps him quiet again.',
      'Three dots in a row from Rajan.',
      'Still no run for Shah.',
      'Rajan strikes back with a dot.',
      'Rajan is tidy in this over, no run.',
    );
    good(ball({ ballInOver: 6 }), 'Shah defends to finish the over, no run.');
    bad(ball({ ballInOver: 3 }), 'Shah defends to finish the over, no run.');
  });

  it('turns down the kind of delivery: the data does not have it', () => {
    bad(
      out('bowled'),
      'Rajan nails the yorker and Shah is bowled!',
      'Bowled him! That one spun back sharply, what spin!',
      'Shah is bowled by a lovely inswinger!',
      'Clean bowled by the slower ball!',
    );
    bad(out('lbw'), 'Trapped lbw by a fuller delivery!', 'The ball swings in late and Shah is lbw!');
    bad(runs(6), 'Full toss, and Shah sends it for six!', 'Short ball, pulled away for six!', 'Shah smashes the bouncer for six!');
    good(runs(6), 'Shah swings hard and it is a huge six!', 'What a hit, six runs, Rajan can only watch it sail!');
    good(dot, 'What a delivery from Rajan, no run for Shah!', 'Rajan wins this battle, no run.');
    bad(
      dot,
      'Rajan bowls a perfect line and length, no run.',
      'A disciplined line from Rajan, nothing for Shah.',
      'Rajan is right on the money, no run.',
      'Spot on from Rajan, no run.',
    );
    bad(bye, 'Extra bounce from Rajan, and they take a bye.');
  });

  it('an edge needs runs off the bat or a catch', () => {
    bad(out('lbw'), 'Shah edges it and is trapped lbw!', 'Nicked onto the pads, out lbw!');
    bad(out('stumped', 'Harish Babu'), 'Shah nicks it and is stumped by Babu!');
    bad(dot, 'Shah edges it, no run.');
    bad(bye, 'Edged past the keeper for a bye.');
    good(out('caught', 'Neel Patil'), 'Shah edges it and Patil takes the catch, gone!');
    good(runs(1), 'Shah edges a single.');
  });

  it('"out" is fine unless it means a dismissal', () => {
    good(runs(6), 'Smashed out of the ground for six!', 'Shah hits it right out of the park, six!');
    good(runs(1), 'Shah works it out to deep cover for a single.', 'Pushed out to long-on, one run.');
    good(dot, 'Shah digs it out, no run.', 'Shah keeps it out, no run.');
    bad(runs(1), 'Shah is out!', 'OUT! Shah has to go.', 'He is run out taking a single.');
    bad(dot, 'Shah is gone!', 'Rajan gets the wicket!');
  });

  it('turns down chances, reviews and other events the data does not have', () => {
    bad(
      dot,
      'Rajan delivers a beauty, Shah edges but the keeper misses.',
      'Shah gets an edge, but the slip fails to hold on.',
      'Dropped! What a chance that was.',
      'Huge appeal, but the umpire is not interested.',
      'He survives, just.',
      'So close to a wicket!',
    );
    good(
      dot,
      'Straight to the fielder, the pressure builds.',
      'Solid defence, no run.',
      'Not a run there, Rajan keeps it tight.',
      'Shah leaves it alone, no run.',
    );
  });

  it('the runs must be the runs on the ball', () => {
    bad(
      runs(2),
      'Shah rotates the strike with a single.',
      'Races away to the fence!',
      'Shah drives for two and rotates the strike.',
      'Shah takes three runs.',
    );
    good(runs(2), 'Shah taps it away for a couple of runs.', 'Good running, they come back for two.');
    bad(runs(1), 'Rajan keeps it tight with a dot.', 'Shah plays and misses.', 'Shah defends solidly for a single.');
    bad(runs(6), 'Shah finds the boundary, the crowd roars!');
    good(runs(6), "Shah cuts it sweetly! That's a six, over the boundary!");
    bad(runs(4), 'Four! Into the stands!', 'Shah clears the ropes, over the boundary for four!');
    good(runs(4), 'Shah cuts it to the fence! Four runs.');
    bad(
      dot,
      'SIX! Into the stands!',
      'He moves to 47 with that.',
      'Shah defends, seven hundred fans hold their breath.',
      'Bowled him! What a delivery.',
    );
  });

  it('a wicket line says so, with the right kind', () => {
    bad(
      out('caught', 'Neel Patil'),
      'Clean bowled! Rajan is thrilled!',
      'Shah misses and is caught.',
      'Shah plays a lovely shot, the crowd is loving it.',
    );
    good(out('bowled'), 'Clean bowled! Rajan is thrilled!', 'Rajan crashes through, the stumps are shattered, bowled him!');
    good(out('stumped', 'Harish Babu'), 'Shah charges, misses, and Babu whips the bails off! Stumped!');
    bad(runs(4), 'Kabir lifts it, runs and that is four!');
    good(runs(4), 'Shah hits it hard, and it runs and runs, all the way for four!');
    good(out('lbw'), 'Trapped in front! Shah has to walk back, lbw!');
    bad(out('lbw'), 'Gone! Big wicket for Rajan!', "Rajan's delivery, and Shah is out!"); // how?
    good(out('run out', 'Dev Nair'), 'Shah is short of the crease, run out by Nair!');
  });

  it('extras are what they were', () => {
    bad(wide, 'Shah drives, one run.', 'Shah pulls the wide away for one.', 'A tidy start from Rajan.');
    good(wide, 'Too wide from Rajan, one extra.', 'Rajan strays down the leg side, a wide.');
    bad(runs(1), 'Wide from Rajan, one run.', 'No-ball! One run.', 'A leg bye for Shah.');
    bad(noBall, 'Shah defends solidly.');
    good(noBall, 'No-ball from Rajan, a free hit is coming!');
    good(legBye, 'Off the pads, and they steal a leg bye.');
    bad(legBye, 'Shah drives for a leg bye.', 'One bye taken.');
    good(bye, 'Past everyone, and they take a bye.');
  });

  it('the batter bats and the bowler bowls', () => {
    bad(runs(4), 'Rajan smashes it for four!', 'Shah delivers, and it goes for four!');
    bad(out('bowled'), 'Rajan is bowled! What a moment!');
    good(out('bowled'), 'Rajan hits the stumps, Shah is bowled!');
  });

  it('nothing but a short line of plain text', () => {
    bad(
      dot,
      '',
      'Dot.',
      'No run! 🔥',
      '#Cricket no run for Shah',
      'Result: dot ball, no run',
      'शाह ने रोका, कोई रन नहीं',
      'Shah defends, no run, '.repeat(8),
    );
  });
});

describe('commentary: lines the real model wrote (Nova Micro, 22 Dec)', () => {
  it('keeps the true ones and turns down the rest', () => {
    good(runs(4), 'Shah squares it hard for a boundary against Gokul Rajan!', 'Kabir Shah cuts it firmly through the covers, a four!');
    good(runs(2), 'Kabir Shah pulls it through mid-wicket for two!');
    good(
      runs(6),
      'Kabir Shah pulls Gokul Rajan over deep mid-wicket for six!',
      'Kabir Shah meets Gokul Rajan’s delivery with a towering six!',
    );
    good(out('bowled'), 'Crack! Kabir Shah bowled by Gokul Rajan!');
    good(out('lbw'), 'Kabir Shah is out lbw, a clean dismissal by Gokul Rajan.');
    good(out('stumped', 'Harish Babu'), 'Harish Babu completes a stunning stumping on Gokul Rajan’s delivery, Shah gone!');
    good(out('run out', 'Dev Nair'), 'Dev Nair’s sharp throw runs out Kabir Shah off Gokul Rajan!');
    good(out('caught', 'Neel Patil'), 'Boom! Kabir Shah caught by Neel Patil off Gokul Rajan!');
    bad(out('lbw'), 'Kabir Shah bowled him over, clean bowled by Gokul Rajan!');
    bad(
      dot,
      'Kabir Shah finds no purchase against Gokul Rajan, another dot ball.',
      'Shah pushes it up in the air but finds no takers, no run.',
    );
  });
});

/** 275 lines the model wrote for the live demo, each marked by hand, and 320 written by hand to try the rules. */
const linesOf = (file: string) => readJudged(file).map(({ mark, ball: b, line }) => ({ mark, ok: mark === 'ok', b: ball(b), line }));

describe.each([
  ['a live match by the real model (Nova Micro, 22 and 23 Dec)', linesOf('nova-lines.txt')],
  ['lines written by hand', linesOf('commentary-lines.txt')],
  ['fours, wides and byes, 23 Dec', linesOf('live-lines.txt')],
  ['149 balls in a row, 24 Dec', linesOf('live-lines-2.txt')],
])('commentary: %s', (_name, LIVE) => {
  it('shows every line that is right', () => {
    const wronged = LIVE.filter((x) => x.ok && whyRejected(x.line, x.b)).map((x) => `${x.line}  <- ${whyRejected(x.line, x.b)}`);
    expect(wronged).toEqual([]);
  });
  it('turns down every line that is wrong', () => {
    expect(LIVE.filter((x) => !x.ok).length).toBeGreaterThan(20);
    expect(LIVE.filter((x) => !x.ok && !whyRejected(x.line, x.b)).map((x) => `${resultOf(x.b)}: ${x.line}`)).toEqual([]);
  });
});

describe('commentary: what reads like commentary (lines the live site showed on 24 Dec, past every rule of that day)', () => {
  const LIVE = linesOf('live-lines-3.txt'),
    of = (mark: string) => LIVE.filter((x) => x.mark === mark);
  const shown = (x: (typeof LIVE)[number]) => !whyRejected(x.line, x.b) && proven(x.line, x.b);
  it('shows the good ones', () => {
    expect(of('ok').length).toBeGreaterThan(190);
    expect(
      of('ok')
        .filter((x) => !shown(x))
        .map((x) => `${x.line} <- ${whyRejected(x.line, x.b)}`),
    ).toEqual([]);
  });
  it('turns down all that are wrong, and most of the clumsy ones', () => {
    expect(
      of('NO')
        .filter((x) => whyRejected(x.line, x.b) === null)
        .map((x) => x.line),
    ).toEqual([]);
    expect(
      of('NO')
        .filter((x) => proven(x.line, x.b))
        .map((x) => x.line),
    ).toEqual([]); // each of the two would do
    expect(of('no').filter(shown).length / of('no').length).toBeLessThan(0.3);
  });
  it.each([
    ['live-lines-4.txt', 284],
    ['live-lines-5.txt', 277],
    ['live-lines-6.txt', 260],
    ['live-lines-7.txt', 248],
    ['live-lines-8.txt', 256],
    ['live-lines-9.txt', 266],
    ['live-lines-10.txt', 282],
    ['live-lines-14.txt', 297],
    ['live-lines-15.txt', 295],
    ['live-lines-16.txt', 211],
    ['live-lines-17.txt', 199],
  ])('of those it chose on the live site (%s), shows the good ones and corrects, refuses or avoids the rest', (file, n) => {
    const NEXT = linesOf(file);
    expect(NEXT.length).toBe(n);
    const after = NEXT.map((x) => {
      const line = tidy(x.line, x.b);
      return { ...x, line, same: line === x.line, why: whyRejected(line, x.b) };
    });
    expect(after.filter((x) => x.ok && x.why).map((x) => `${x.line} <- ${x.why}`)).toEqual([]);
    expect(after.filter((x) => x.mark === 'NO' && x.same && !x.why && !clumsy(x.line, x.b)).map((x) => x.line)).toEqual([]);
    expect(after.filter((x) => x.mark === 'no' && x.same && !x.why && !clumsy(x.line, x.b)).map((x) => x.line).length).toBeLessThanOrEqual(
      2,
    ); // of 23
  });
  it.each([
    ['live-lines-11.txt', 843, 160],
    ['live-lines-12.txt', 674, 215],
    ['live-lines-13.txt', 642, 230],
  ])(
    'of the new ways of putting it that the model found on 25 Dec (%s), the good ones are approved and none of the others gets through',
    (file, n, atLeast) => {
      const NEW = linesOf(file);
      expect(NEW.length).toBe(n);
      expect(NEW.filter((x) => !x.ok).length).toBeGreaterThan(atLeast);
      const passes = (x: (typeof NEW)[number]) => {
        const line = tidy(x.line, x.b);
        return !whyRejected(line, x.b) && !clumsy(line, x.b) && proven(line, x.b);
      };
      expect(NEW.filter((x) => !x.ok && passes(x)).map((x) => x.line)).toEqual([]);
      expect(NEW.filter((x) => x.ok && !passes(x)).length / n).toBeLessThan(0.02);
    },
  );
  it('a single does not go past the man in the deep, a ball that is left is not hit, and a cut does not go to mid-off', () => {
    expect(tidy('Shah guides it past long-off, and they settle for a single.', runs(1))).toBe(
      'Shah guides it wide of long-off, and they settle for a single.',
    );
    expect(tidy('Shah sweeps it past the man at deep mid-wicket, and there are two runs in it.', runs(2))).toBe(
      'Shah sweeps it wide of the man at deep mid-wicket, and there are two runs in it.',
    );
    expect(tidy('Shah pulls it past long-on, and it races away for four.', runs(4))).toContain('past long-on');
    bad(
      dot,
      'Shah leaves it well alone and sends it back to Rajan. No run.',
      'Shah cuts it off the back foot, but the fielder at mid-off is there. Dot ball.',
      'Shah lifts it straight to the fielder at mid-off, no run.',
      'Nicely bowled, Rajan! Shah cuts it back down the pitch, and there is no run.',
    );
    bad(runs(3), 'Shah sweeps it back over Rajan and they race through for three.');
    bad(runs(4), 'Shah guides it with force! It finds the gap at deep mid-wicket, and that is four.');
  });
  it('one ball goes to one place, and an edge or an open face sends it to its own side', () => {
    bad(
      dot,
      'Shah taps it softly to mid-off, but point is quick to the ball. No run for Shah.',
      'Shah pushes it past long-on, and there is no run.',
      'Shah fends it off, watches it all the way to the keeper, and that is a dot ball.',
      'Shah lofts it high, but the fielder at deep mid-off stops it, no run.',
      'Flicked firmly, but the cover man gets down to it quickly, and there is no run.',
    );
    bad(
      runs(1),
      'Off the outside edge and down to fine leg, and Shah takes the single.',
      'Shah opens the face, guides it down to deep mid-on, and they jog through for one.',
      'Shah cuts it off his hips, and they take a single.',
      'Shah guides it between point and mid-on, and they dash across for a single.',
      'Shah slices it just past the bowler, calls at once, and they are through for one.',
    );
    bad(runs(6), 'Shah hammers it through square leg, and it flies high over long-on for six!');
    bad(
      wide,
      'Wide! Rajan loses his line, and Shah will not be happy with that one.',
      'Too wide for Shah, and it gifts Rajan an extra run.',
    );
    bad(noBall, 'Rajan steps too far back, and it is a no-ball. One extra to the batting side.');
    good(
      runs(1),
      'Off the outside edge and down to third man, and Shah takes the single.',
      'Shah opens the face, guides it down to third man, and they jog through for one.',
    );
    good(runs(2), 'Shah drives it between cover and mid-off, and they run two.');
    good(dot, 'Shah tries a drive, but the man at mid-off covers well. Dot ball.');
  });
  it('all shots count as one word when lines are compared, so a shot that does not suit the rest is turned down', () => {
    bad(
      runs(1),
      'Shah plays it late, down towards mid-on, and there is a single in it.',
      'Shah lifts it at his feet and sprints for a quick single!',
      'Shah smashes it softly to cover, and they jog for one.',
    );
    bad(
      runs(2),
      'Cut away into the deep, the sweeper slices it off, and Shah gets a couple.',
      'Shah punches it wide of long-on, and the fielder runs back for two with ease.',
      'Shah flicks it fine, past mid-on, and they run two.',
    );
    bad(
      runs(4),
      'Nobody at deep cover, and Shah knows it! He taps it up and over, and picks up four.',
      'Shah drives it past the slips, and it races away for four.',
      'Shah goes inside-out past mid-wicket for four.',
    );
    bad(
      dot,
      'Shah slashes with a straight bat, calm as you like, and there is no run.',
      'Hit hard by Shah, but not hard enough to beat the man at long-off. Dot ball.',
      'Tight from Shah, who plays it firmly. No run.',
      'Defended well by Shah, and square leg has to stretch to stop it. No run.',
    );
    good(
      runs(1),
      'Shah plays it late, down towards third man, and there is a single in it.',
      'Shah drops it at his feet and sprints for a quick single!',
    );
    good(runs(2), 'Swept away into the deep, the sweeper cuts it off, and Shah gets a couple.');
    good(
      runs(4),
      'Nobody at deep cover, and Shah knows it! He lofts it up and over, and picks up four.',
      'Shah goes inside-out past extra cover for four.',
    );
    good(dot, 'Shah defends with a straight bat, calm as you like, and there is no run.');
  });
  it('each shot goes to its own part of the field', () => {
    bad(
      runs(2),
      'Shah drives it to deep square leg, and they make it back for two.',
      'Swept wide of mid-on, the sweeper cuts it off, and Shah gets a couple.',
      'Shah glides it past long-on, and they run two.',
      'Shah steers it past mid-wicket, and they hurry back for two.',
      'Shah drags it along the ground past cover, and they run two.',
      'Shah makes room and pushes it through the leg side, and they run two.',
    );
    good(
      runs(2),
      'Shah drives it to deep cover, and they make it back for two.',
      'Swept wide of square leg, the sweeper cuts it off, and Shah gets a couple.',
      'Shah glides it past third man, and they run two.',
      'Shah steers it past point, and they hurry back for two.',
      'Shah drags it along the ground past mid-wicket, and they run two.',
      'Shah makes room and pushes it through the off side, and they run two.',
    );
    bad(runs(4), 'Glorious from Shah! Straight down the leg side, along the grass, and all the way for four.');
    good(runs(4), 'Glorious from Shah! Straight down the ground, along the grass, and all the way for four.');
    bad(
      runs(4),
      'Straight back past Rajan! Shah drives it through the covers, and it runs all the way for four.',
      'Shah slashes it through extra cover, and the ball sprints over the grass and away for four.',
    );
    good(runs(4), 'Straight back past Rajan! Shah drives it past mid-off, and it runs all the way for four.');
    bad(runs(6), 'Shah goes down on one knee and cuts it into the crowd for six!');
    good(runs(6), 'Shah goes down on one knee and sweeps it into the crowd for six!');
    bad(
      dot,
      'Shah plays a defensive shot, and the ball taps back to Rajan. No run.',
      'Shah dabs it carefully, and square leg has to dive to stop it. No run.',
      'Shah flicks it gently, and square leg has to dive to stop it. No run.',
    );
    good(runs(6), 'The crowd erupts! Shah glides down the pitch and lofts it over long-off for six!');
    good(dot, 'Shah pushes it to mid-on, takes a glance at the fielder, and stays in his crease. No run.');
    good(noBall, "That's a no-ball! Shah punches it, and a single slips through.");
  });
  it('small slips of grammar are put right', () => {
    expect(tidy('Kabir finds the gap on the leg side and races across for one.', runs(1))).toBe(
      'Shah finds the gap on the leg side and races across for one.',
    );
    expect(tidy('Shah taps it to long-on, and jogs back, one run, no fuss at all.', runs(1))).toBe(
      'Shah taps it to long-on, and jogs across, one run, no fuss at all.',
    );
    expect(tidy('Shah pushes it to the man at deep leg side, and he trots a single.', runs(1))).toBe(
      'Shah pushes it to the man in the deep on the leg side, and he trots a single.',
    );
    expect(tidy("Shah nudges it to mid-wicket, and the fielder is quick, but there's no run.", { ...dot, seq: 2 })).toBe(
      'Shah nudges it to mid-wicket, and the fielder is quick, and there is no run.',
    );
    expect(tidy('Shah taps it past square leg, and Shah strolls across for a single.', runs(1))).toBe(
      'Shah taps it past square leg, and he strolls across for a single.',
    );
    expect(tidy('Clipped through mid-wicket! Shah runs hard, and Shah gets two. Shah is happy.', runs(2))).toBe(
      'Clipped through mid-wicket! Shah runs hard, and he gets two. He is happy.',
    );
    expect(tidy('Shah drives Rajan, and Shah runs one.', runs(1))).toBe('Shah drives Rajan, and Shah runs one.'); // "he" could be either
    expect(tidy('Shah smashes it past long-on, and it is a huge six!', runs(6))).toBe(
      'Shah smashes it over long-on, and it is a huge six!',
    );
    expect(tidy('Shah pulls it hard, and it flies past mid-wicket for four. Four!', runs(4))).toBe(
      'Shah pulls it hard, and it flies past mid-wicket for four!',
    );
    expect(tidy('Shah guides it to point, but no run is scored.', { ...dot, seq: 2 })).toBe(
      'Shah guides it to point, and there is no run.',
    );
    expect(tidy('Lovely hands from Shah! He steered it past point, and they race back for two.', runs(2))).toBe(
      'Lovely hands from Shah! He steers it past point, and they race back for two.',
    );
    expect(tidy('Shah pushes it through covers, and he is happy with that. One run.', runs(1))).toBe(
      'Shah pushes it through the covers, and he is happy with that. One run.',
    );
    expect(tidy('Down on one knee, Shah sweeps it out to deep, and they take the single.', runs(1))).toBe(
      'Down on one knee, Shah sweeps it out to the deep, and they take the single.',
    );
    expect(tidy('Shah whips it through leg side, and it races away for four.', runs(4))).toBe(
      'Shah whips it through the leg side, and it races away for four.',
    );
  });
  it('names, commas and adverbs make no difference to how a line is put together', () => {
    const who = { batter: 'Kabir Shah', bowler: 'Gokul Rajan' };
    expect(skeleton('Kabir Shah pushes it softly past extra cover, and they scamper for a single!', who).join(' ')).toBe(
      'B SHOT it past PLACE and they RUN for a ONE .',
    );
    expect(skeleton('Shah drives it past deep point and they jog for a single.', who)).toEqual(
      skeleton('Shah cuts it past cover, and they race for a single.', who),
    );
    expect(partsOf(skeleton("What a shot! Shah's drive beats the man at cover, but it's only a single.", who))).toEqual([
      'what a shot',
      "B 's SHOT beats the MAN at PLACE",
      'but that is only a ONE',
    ]);
  });
  it('each part of a line has to be approved, and for the same kind of ball', () => {
    const l = 'Shah drives it past cover, and it races to the fence for four.';
    expect(proven(l, runs(4))).toBe(true);
    expect(unproven(l, runs(1))).toContain('and it RUN to the ROPE for four');
    expect(unproven('Shah drives it past cover, and the moon applauds.', runs(4))).toEqual(['and the moon applauds']);
  });
  it('data/commentary-parts.json holds what was learned from the judged lines (npm run learn)', () => {
    expect(readFileSync(new URL('../data/commentary-parts.json', import.meta.url), 'utf8')).toBe(render(heard()));
  });
});

describe('commentary: cricket sense', () => {
  it('a shot goes where that shot goes', () => {
    bad(
      runs(4),
      'Shah pulls it through the covers for four!',
      'Flicked past point by Shah, four!',
      'Shah cuts it to fine leg for four!',
      'Shah sweeps it past extra cover, four runs!',
    );
    good(
      runs(4),
      'Shah pulls it through mid-wicket for four!',
      'Shah cuts it past point, four!',
      'Shah reverse sweeps it past point for four!',
      'Shah cuts loose, four through the leg side!',
      'Shah flicks it to the fine leg fence, four!',
    );
    bad(runs(1), 'Shah edges it down the ground for a single.');
    good(runs(1), 'Shah edges it past the slips for a single.', 'Inside edge to fine leg, and they take a single.');
  });
  it('a ball that is held is a catch', () => {
    bad(
      runs(1),
      'Shah chips it to the keeper for a single.',
      'Straight to the keeper, and they take one.',
      'The fielder catches it, just a single.',
      'Shah edges it to slip and takes a single.',
    );
    bad(dot, 'Shah drives it into the gloves, no run.', 'The fielder holds on to it, no run.');
    good(
      dot,
      'Shah leaves it, and it carries through to the keeper.',
      'Shah leaves it, straight to the keeper, no run.',
      'The fielder picks it up, no run.',
    );
    good(out('caught', 'Harish Babu'), 'Shah edges it to the keeper and Babu holds it, gone!');
  });
  it('a dot ball gets past nobody', () => {
    bad(dot, 'Shah drives it through the covers, no run.', 'Shah finds the gap, but no run.', 'Shah pushes it past the fielder, dot ball.');
    good(dot, "Shah can't find the gap, no run.", 'No way past the infield for Shah.', 'Shah drives straight to cover, no run.');
    bad(dot, 'Shah pushes at it, and it goes nowhere near the fielders.');
  });
  it('on a dot ball it does not know that the batter missed', () => {
    bad(
      dot,
      'Shah misses it.',
      'Beaten! That one whistled past the bat.',
      'Shah swings and fails to make contact.',
      'Shah plays and misses, no run.',
      'Shah swings hard and hits nothing but air!',
      'It finds nothing but air.',
      'Shah fails to connect, no run.',
      'Rajan beats the bat!',
      'That goes past the edge, no run.',
      "Shah can't get a bat on it.",
    );
    // Bowled, stumped or a bye: there the data does say so.
    good(out('bowled'), 'Shah misses, and he is bowled!');
    good(out('stumped', 'Harish Babu'), 'Shah misses, and Babu does the rest, stumped!');
    good(bye, 'Shah misses, and they run a bye.');
    good(dot, 'Shah finds the fielder, no run.', 'Nothing doing for Shah.', 'Shah pats it back to Rajan, no run.');
  });
  it('runs belong to the batters', () => {
    bad(runs(2), 'The fielder gets two runs.', 'Rajan only gets two runs for that.', 'Rajan dives but can only take a couple.');
    bad(runs(1), 'One run for Rajan.', 'A single, and Shah keeps the strike.');
    good(runs(2), 'Shah takes two off Rajan.', 'Two more to Shah as the fielder gets there late.'.replace('Two more', 'A couple'));
    good(ball({ runsBat: 1, ballInOver: 6 }), 'A single, and Shah keeps the strike.');
    bad(
      wide,
      'Wide from Rajan, and Shah scampers a single.',
      'A wide, and Shah scampers to the other end for an easy extra.',
      'Wide, and they cross for one.',
      'Rajan sprays it wide and Shah sneaks a run.',
    );
    good(wide, 'Wide from Rajan, that is an extra run.', 'Rajan gifts an extra, that is wide.');
    bad(
      runs(1),
      'Shah flicks it and runs the extra.',
      'An easy extra for Shah.',
      'Shah nudges it past the fielder, but only one run for Rajan.',
      'Shah pushes it, a single to Rajan.',
    );
    good(runs(1), 'Shah pushes it through extra cover for a single.', 'One run to Shah.');
    good(dot, 'Shah defends solidly, no runs to Rajan.');
    bad(bye, 'That gives Shah a free run, a bye.', 'A bye, one run for Shah.');
    good(bye, 'Past everyone, and Shah calls them through for a bye.');
  });
  it('"over" the ropes is not an over, and an innings may end', () => {
    good(runs(6), 'Shah lifts it over the ropes for six!', 'Six! That is a shot over the top.');
    bad(dot, 'No run, a tidy over from Rajan.', 'Shah starts his innings with a dot.');
    good(out('bowled'), 'Bowled! Rajan ends his innings.');
    bad(dot, "Rajan's pitch, no run.");
    good(runs(1), 'It dribbles off the pitch, and they take a single.');
  });
});

describe('commentary: the slips of 24 Dec, 14:18 on', () => {
  it('a cut goes square, a ball that is left goes to the keeper, and the wicket is the bowler’s', () => {
    bad(runs(4), 'Shah cuts smartly past the bowler, and four runs!');
    good(runs(4), 'Shah cuts it past point for four!');
    bad(
      dot,
      'Rajan bowls, Shah leaves it, and it goes straight to the fielder, no run.',
      'Shah tries to cut, but it is straight back to Rajan, no run.',
      'Shah blocks it firmly, nothing to the fielder.',
    );
    good(dot, 'Shah leaves it, no run.', 'Shah plays it straight back to Rajan, no run.');
    bad(out('stumped', 'Neel Patil'), 'Out! Shah is stumped, and Patil takes the wicket!');
    good(out('stumped', 'Neel Patil'), 'Stumped by Patil! Shah has to go, and Rajan takes the wicket.');
    bad(runs(1), 'Sweep! Shah drives it to deep mid-wicket, they trot for a single.', 'To point, and Shah scampers across for one.');
    good(runs(1), 'To deep cover, and they take one.', 'Shah sweeps it to deep mid-wicket, and they trot for a single.');
  });
  it('the batters run between the wickets, and the ball goes to one side only', () => {
    bad(
      runs(1),
      'Shah nudges it softly, and they stroll to long-on for a run.',
      'To the off side! Shah flicks it past mid-on, and they trot through for one.',
    );
    good(runs(1), 'Shah nudges it to long-on, and they stroll to the other end for a run.');
    bad(
      dot,
      'Shah leaves it alone, and the ball rolls to the bowler. No run.',
      'Shah leaves it, and the ball rolls to the bowler. No run.',
      'Shah cuts it straight, but it goes to point, no run.',
    );
    bad(runs(6), 'Shah pulls it through mid-wicket, and it is gone for six!');
  });
  it('a pull does not go past the bowler, and the extra on a no-ball is not the batter’s', () => {
    bad(runs(4), 'Shah pulls it past the bowler and it runs to the boundary for four!');
    good(runs(4), 'Shah drives it past the bowler and it runs to the boundary for four!');
    const nb = ball({ extraType: 'nb', extras: 1, legal: false });
    bad(nb, 'A no-ball from Rajan, and an extra run for Shah.');
    good(nb, 'A no-ball from Rajan, and an extra run for the batting side.');
    expect(tidy('Patil whips off the stumps, and Shah is out!', out('stumped', 'Neel Patil'))).toBe(
      'Patil whips off the bails, and Shah is out!',
    );
    expect(tidy('Shah slides it to mid-wicket, and they trot off for a single.', runs(1))).toBe(
      'Shah slides it to mid-wicket, and they trot across for a single.',
    );
    expect(clumsy('Shah nudges it to long-on, and Shah gets his single.', runs(1))).toBe(1);
  });
  it('an lbw does not hit the stumps, a six does not run to the fence, and the bowler finds no fielder', () => {
    bad(out('lbw'), 'The ball finds the stumps, and Shah is out lbw.');
    good(out('lbw'), 'The ball finds the pad, and Shah is out lbw!');
    good(out('bowled'), 'The ball finds the stumps, and Shah is bowled.');
    bad(runs(6), 'A big one! Shah punches it straight to the fence for six!');
    good(runs(6), 'A big one! Shah punches it straight over the fence for six!');
    bad(dot, 'Rajan turns it, Shah defends it, and that is a dot ball.', 'Shah defends, Rajan finds the fielder, no run.');
    good(dot, 'Shah defends, but finds the fielder, no run.');
  });
  it('the ball is not short or turning, and a six does not go past the fielders', () => {
    bad(dot, 'Rajan keeps it short, and Shah stays put, no run.', 'Rajan turns it in, Shah plays it straight, no run.');
    good(dot, 'Shah turns it to square leg, but there is no run.', 'Shah keeps it short and simple, no run.');
    bad(runs(6), 'It is six! Shah powers it past the fielders!');
    good(runs(6), 'It is six! Shah powers it over the fielders!');
    expect(tidy('Shah glides it through the covers, and they dash two.', runs(2))).toBe(
      'Shah glides it through the covers, and they dash for two.',
    );
    expect(tidy('Shah glides it to point, and they make it to two.', runs(2))).toBe('Shah glides it to point, and they run two.');
  });
  it('knows a turn that is only clumsy: shown if there is nothing better', () => {
    for (const l of [
      'Kabir taps it to the leg side, and four runs for Shah!',
      'Shah edges it past cover for four!',
      'Shah hits it to the right for four.',
    ]) {
      expect(whyRejected(l, runs(4)), l).toBeNull();
      expect(clumsy(l, runs(4)), l).toBeGreaterThan(0);
    }
    for (const l of ['Kabir Shah drives it past cover for four!', 'Shah hits it to the right of the fielder for four.'])
      expect(clumsy(l, runs(4)), l).toBe(0);
  });
});

describe('commentary: templates', () => {
  it('every template line passes the same check, for every ball of 60 matches', () => {
    const kinds = new Set<string>();
    for (let n = 1; n <= 60; n++) {
      let x = n * 7919;
      const rng = () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x / 2147483648;
      };
      const sim = new MatchSimulator(['Mumbai Mavericks', 'Chennai Chargers'], 10, rng);
      let b,
        i = 0;
      while ((b = sim.next())) {
        const full = { matchId: 'demo', seq: ++i, cycle: 1, ...b } as Ball,
          line = templateCommentary(full);
        kinds.add(resultOf(full).split(',')[0] + (full.wicketKind ?? ''));
        expect(whyRejected(line, full), line).toBeNull();
        expect(line).toMatch(/^[A-Z0-9]/);
      }
    }
    expect(kinds.size).toBeGreaterThanOrEqual(12); // every kind of ball came up
  });
  it('is a different one on every ball for a long time', () => {
    for (const [b, n] of [
      [dot, 20],
      [runs(1), 20],
      [runs(4), 25],
      [runs(6), 23],
      [out('caught', 'Neel Patil'), 15],
      [out('lbw'), 11],
      [wide, 7],
    ] as const)
      expect(new Set(Array.from({ length: n }, (_, i) => templateCommentary({ ...b, seq: 500 + i }))).size, resultOf(b)).toBe(n);
  });
  it('counts the extras when there are several', () => {
    expect(templateCommentary({ ...wide, extras: 2 })).toBe('Wide from Rajan, and they run as well: two extras.');
    expect(templateCommentary({ ...wide, extras: 5 })).toMatch(/Rajan.* Five wides\.$/);
    expect(templateCommentary({ ...bye, extras: 2 })).toBe('Past the bat and past the keeper, and they run two byes.');
    expect(templateCommentary({ ...bye, extras: 4 })).toMatch(/four byes[.!]$/i);
  });
  it('a run out can come with a run, off a no-ball, and at the other end', () => {
    const ran = { ...out('run out', 'Neel Patil'), dismissed: 'Arjun Mehta' };
    for (let seq = 1; seq < 12; seq++) {
      const lines = [
        { ...ran, seq },
        { ...ran, seq, runsBat: 1 },
        { ...ran, seq, extras: 1, extraType: 'nb', legal: false },
        { ...out('stumped', 'Neel Patil'), seq, extras: 1, extraType: 'wd', legal: false },
      ].map((b) => ({ b: b as Ball, line: templateCommentary(b as Ball) }));
      for (const { b, line } of lines) expect(whyRejected(line, b), line).toBeNull();
      expect(lines[0].line).toContain('Mehta');
      expect(lines[1].line).toMatch(/\bone\b.*Mehta.*run out by Patil/i);
      expect(lines[2].line).toBe('No-ball from Rajan, and a wicket as well! Mehta is run out by Patil!');
      expect(lines[3].line).toBe('It is a wide, but Shah is out of his crease, and he is stumped by Patil!');
    }
  });
});

describe('commentary: asking the AI', () => {
  beforeEach(() => {
    replies = [];
    asked = [];
    commentaryStats.rejectedLines = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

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
    const line = 'The crowd goes wild! Shah comes down the pitch and drives it over long-on for six!';
    replies = [`"${line}"`];
    expect(await generateCommentary(runs(6))).toEqual({ text: line, source: 'ai' });
    expect(asked[0].at(-1)!.content).toContain('Batter: Kabir Shah. Bowler: Gokul Rajan. Result: SIX.');
  });

  it('counts the lines of the live match only: test matches would spoil the share that the page shows', async () => {
    const lines = () => commentaryStats.ai + Object.values(commentaryStats.template).reduce((a, b) => a + b, 0),
      before = lines(),
      line = 'The crowd goes wild! Shah comes down the pitch and drives it over long-on for six!';
    replies = [line, line];
    await generateCommentary(runs(6));
    await generateCommentary(runs(6), false);
    expect(lines()).toBe(before);
    await generateCommentary({ ...runs(6), matchId: 'demo' });
    expect(commentaryStats.ai).toBe(1);
    await generateCommentary({ ...runs(6), matchId: 'demo' }, false);
    expect(lines()).toBe(before + 2);
  });

  it('ends a dot ball with a sentence of its own, and calls a wide an extra', () => {
    expect(tidy('A firm push from Shah, but the fielder at cover stops it, no run.', runs(0))).toBe(
      'A firm push from Shah, but the fielder at cover stops it. No run.',
    );
    expect(tidy("Way too wide, and that's a free run.", { ...runs(0), extraType: 'wd', extras: 1 } as Ball)).toBe(
      "Way too wide, and that's an extra run.",
    );
    expect(tidy('Shah heaves it deep over deep mid-wicket for six!', runs(6))).toBe('Shah heaves it over deep mid-wicket for six!');
    expect(tidy('Shah edges it past fine leg, and a quick single is taken.', runs(1))).toBe(
      'Shah edges it towards fine leg, and a quick single is taken.',
    );
    expect(whyRejected('Shah goes for a drive, but it sails to the fielder at cover. No run.', runs(0))).toMatch(/sounds like a catch/);
    expect(whyRejected('Shah guides it to deep backward cover, and they jog through for one.', runs(1))).toMatch(/no such place/);
    expect(whyRejected('Well placed by Shah, straight to the fielder, and there is no run.', runs(0))).toMatch(/well placed/);
    expect(whyRejected('Shah goes for a hook, but the ball rolls back down the pitch. No run.', runs(0))).toMatch(/does not go there/);
  });
  it('of three lines, shows one that is true and reads like commentary', async () => {
    forgetLines();
    replies = [
      '1. Another six from Shah!\n2. Shah rides the thunder over the moonlit hills for six!\n3. Shah launches Rajan over long-on for a massive six!',
    ];
    expect(await generateCommentary(runs(6))).toEqual({ text: 'Shah launches Rajan over long-on for a massive six!', source: 'ai' });
    expect(asked).toHaveLength(1);
    expect(commentaryStats.rejectedLines.map((x) => x.why)).toEqual(['"rides" is not a plain cricket word', 'it mentions other balls']);
  });

  it('takes the livelier of two good lines, and the one that repeats the last balls the least', async () => {
    forgetLines();
    replies = ['Shah defends, no run.\nShah times the drive nicely, but the man at extra cover is in the way. Dot ball.'];
    expect((await generateCommentary(dot)).text).toBe('Shah times the drive nicely, but the man at extra cover is in the way. Dot ball.');
    forgetLines();
    replies = [
      'Shah plays it down to long-on, and there is time for an easy single.',
      'Shah pushes it down to long-off, and there is time for an easy single.\nA gentle push to mid-wicket from Shah, a quick call, and they are through for a single.',
    ];
    await generateCommentary(runs(1));
    expect((await generateCommentary(runs(1))).text).toBe(
      'A gentle push to mid-wicket from Shah, a quick call, and they are through for a single.',
    );
  });
  it('a line made of approved sentences wins, however lively the others are; without one it asks again', async () => {
    const approved = 'Shah gets forward and blocks it solidly, and the ball rolls back down the pitch. No run.',
      other = 'A lovely push to cover from Shah and a smile at the bowler, and there is no run in that.';
    expect([proven(approved, dot), proven(other, dot), whyRejected(other, dot)]).toEqual([true, false, null]);
    forgetLines();
    replies = [`${other}\n${approved}`];
    expect((await generateCommentary(dot)).text).toBe(approved);
    expect(asked).toHaveLength(1);
    forgetLines();
    asked = [];
    replies = [other, approved];
    expect((await generateCommentary(dot)).text).toBe(approved);
    expect(asked).toHaveLength(2);
  });
  it('asks again, about other lines', async () => {
    const good = 'Clean as you like! Shah smashes it straight back over the bowler, and it carries all the way for six!';
    replies = ['Another six from Shah!\nThe second six of the match!', good];
    expect(await generateCommentary(runs(6))).toEqual({ text: good, source: 'ai' });
    const [one, two] = asked.map((m) => m.at(-1)!.content.split('\n'));
    for (const rows of [one, two]) {
      expect(rows[0]).toBe('Batter: Kabir Shah. Bowler: Gokul Rajan. Result: SIX.');
      expect(rows).toHaveLength(8);
      for (const l of rows.slice(1)) expect(whyRejected(l, runs(6)), l).toBeNull();
    }
    expect(one.slice(1).filter((l) => two.includes(l))).toEqual([]);
    expect(commentaryStats.rejectedLines.at(-1)).toEqual({ result: 'SIX', line: 'Another six from Shah!', why: 'it mentions other balls' });
  });

  it('a written line that the model only copied is not called the AI’s', async () => {
    const six = runs(6),
      own = 'Huge! Shah stands tall and smashes it flat over cover, and it goes all the way for six!';
    replies = [`${templateCommentary(six)}\n${own}`];
    expect(await generateCommentary(six)).toEqual({ text: own, source: 'ai' });
    replies = [templateCommentary(six).toUpperCase(), templateCommentary(six), templateCommentary(six)];
    expect(await generateCommentary(six)).toEqual({ text: templateCommentary(six), source: 'template' });
  });

  it('a true line that is put together like none that was approved is not shown', async () => {
    forgetLines();
    replies = Array(3).fill('Shah is on the ball there and gets a single for it.');
    const b = runs(1);
    expect(whyRejected('Shah is on the ball there and gets a single for it.', b)).toBeNull();
    expect(proven('Shah is on the ball there and gets a single for it.', b)).toBe(false);
    expect((await generateCommentary(b)).source).toBe('template');
    expect(asked).toHaveLength(3);
    expect(commentaryStats.rejectedLines[0].why).toBe('no approved line is put together like that');
  });

  it('reads the rows of a reply, however they are numbered', () => {
    expect(rowsOf('1. Shah drives.\n2) Shah cuts.\n\n- "Shah pulls."\n* Shah flicks.\nLine 5: Shah sweeps.')).toEqual([
      'Shah drives.',
      'Shah cuts.',
      'Shah pulls.',
      'Shah flicks.',
      'Shah sweeps.',
    ]);
  });

  /** A ball of every kind there is. */
  const EVERY: Record<string, Ball> = {
    dot,
    one: runs(1),
    two: runs(2),
    three: runs(3),
    four: runs(4),
    six: runs(6),
    wide,
    'no-ball': noBall,
    bye,
    'leg bye': legBye,
    caught: out('caught', 'Neel Patil'),
    'caught and bowled': out('caught', 'Gokul Rajan'),
    bowled: out('bowled'),
    lbw: out('lbw'),
    stumped: out('stumped', 'Harish Babu'),
    'run out': out('run out', 'Neel Patil'),
  };
  it('the lines written as examples follow the rules themselves, for every kind of ball', () => {
    expect(Object.keys(EVERY).sort()).toEqual(Object.keys(VOICE).sort());
    const broken: string[] = [];
    for (const [kind, b] of Object.entries(EVERY)) {
      expect(kindOf(b)).toBe(kind);
      for (const l of VOICE[kind as keyof typeof VOICE]) {
        const line = fill(l, { B: 'Shah', W: 'Rajan', F: b.fielder?.split(' ').at(-1) ?? '?' }),
          why = whyRejected(line, b);
        if (why || !proven(line, b)) broken.push(`${line} <- ${why}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('the lines the model starts from follow the rules too, and are not the ones written by hand', () => {
    const bad: string[] = [];
    for (const [kind, b] of Object.entries(EVERY))
      for (const l of OWN_LINES[kind as keyof typeof VOICE]) {
        const line = fill(l, { B: 'Shah', W: 'Rajan', F: b.fielder?.split(' ').at(-1) ?? '?' }),
          why = whyRejected(line, b);
        if (why || clumsy(line, b) || !proven(line, b) || ownWords(line, b) < 3)
          bad.push(`${kind}: ${line} <- ${why ?? `clumsy ${clumsy(line, b)}, own words ${ownWords(line, b)}`}`);
      }
    expect(bad).toEqual([]);
    expect(Object.values(OWN_LINES).flat().length).toBeGreaterThan(600);
  });

  it('of two good lines, the one further from what was written by hand is shown', async () => {
    const near = 'Shah pushes it down to long-off, and there is time for an easy single.',
      far = 'Clipped away off his toes, the fielder at mid-on goes after it, and Shah jogs a single.';
    expect(ownWords(far, runs(1))).toBeGreaterThan(ownWords(near, runs(1)));
    for (const order of [
      [near, far],
      [far, near],
    ]) {
      forgetLines();
      replies = [order.join('\n')];
      expect((await generateCommentary(runs(1))).text).toBe(far);
    }
  });

  it('gives the model seven lines about this very ball, others on the next try, and every line gets its turn', () => {
    forgetLines();
    for (const [kind, b] of Object.entries(EVERY)) {
      const rows = (seq: number, attempt = 1) =>
          promptFor({ ...b, seq }, attempt)
            .at(-1)!
            .content.split('\n'),
        own = OWN_LINES[kind as keyof typeof VOICE].length,
        size = own < 40 ? own + VOICE[kind as keyof typeof VOICE].length : own;
      expect(rows(1)[0]).toBe(`Batter: Kabir Shah. Bowler: Gokul Rajan. Result: ${resultOf(b)}.`);
      for (const l of rows(1).slice(1)) expect(whyRejected(l, b), l).toBeNull();
      expect(new Set(Array.from({ length: 80 }, (_, i) => rows(1000 + i).slice(1)).flat()).size, kind).toBe(size);
      if (size >= 14)
        expect(
          rows(7, 2)
            .slice(1)
            .filter((l) => rows(7, 1).includes(l)),
          kind,
        ).toEqual([]);
    }
  });

  it('names the words it has just used, so the lines vary', async () => {
    const hint = () => promptFor(runs(1)).at(-1)!.content;
    forgetLines();
    expect(hint()).not.toContain('Do not use');
    replies = ['Shah nudges it gently past point for a single.'];
    await generateCommentary(runs(1));
    expect(hint()).toMatch(/Do not use these words: .*nudge.*gentle/);
    replies = ['Shah flicks it past mid-wicket, and they scamper for a single.'];
    await generateCommentary(runs(1));
    expect(hint()).toMatch(/Do not use these words: scamper/); // "they scamper" used to be missed: it looked for "scampers"
  });

  it('a line for an older ball is no neighbour of the live ones: neither changes the words of the other', async () => {
    const live = () => promptFor(runs(1)).at(-1)!.content;
    forgetLines();
    replies = ['Shah nudges it gently past point for a single.'];
    expect((await generateCommentary(runs(1), true, true)).source).toBe('ai');
    expect(live()).not.toContain('Do not use');
    replies = ['Shah flicks it past mid-wicket, and they scamper for a single.'];
    await generateCommentary(runs(1));
    expect(live()).toMatch(/Do not use these words: scamper/);
    replies = ['Shah nudges it past point, and they jog across for a single.'];
    await generateCommentary(runs(1), true, true);
    expect(asked.at(-1)!.at(-1)!.content).toMatch(/Do not use these words: nudge/);
  });

  it('not every line begins with the batter', async () => {
    forgetLines();
    const say = async (n: number, l: string) => {
      replies = [l];
      return (await generateCommentary(runs(n))).text;
    };
    await say(1, 'Shah nudges it past point, and they jog across for a single.');
    await say(0, 'Shah cuts it to cover, but the fielder stops it. No run.');
    expect(await say(4, 'Shah drives it past mid-off, and it races away for four.')).toBe(
      'Driven past mid-off by Shah, and it races away for four.',
    );
    expect(await say(1, 'Shah flicks it past mid-wicket, and they trot across for a single.')).toMatch(/^Shah flicks/);
    const same = (l: string, n = 1) => expect(turnRound(l, runs(n)), l).toBe(l);
    same('Shah tries to cut it, but it goes straight to cover. No run.', 0); // nothing was cut
    same('Shah taps it to mid-wicket, and strolls across for a single.'); // who strolls?
    same('Shah slices it past the man at cover, and they run for one.'); // "the man at cover by Shah"
  });
  it('a word that comes back all the same is swapped for a plain synonym', async () => {
    forgetLines();
    const say = async (n: number, l: string) => {
      replies = [l];
      return (await generateCommentary(runs(n))).text;
    };
    expect(await say(1, 'Shah nudges it past point, and they scamper for a single.')).toBe(
      'Shah nudges it past point, and they scamper for a single.',
    );
    const next = await say(2, 'Shah nudges it past cover, and they scamper back for two.');
    expect(next).toMatch(
      /^Shah (pushes|works|steers|guides|places) it past cover, and they (run|jog|trot|hurry|race|dash) back for two\.$/,
    );
    expect(await say(1, 'Shah turns it to mid-wicket, and they scamper through for a single.')).toMatch(
      /, and they (run|jog|trot|hurry|race|dash) through for a single\.$/,
    );
    expect(await say(4, 'Shah cracks it through the covers for four!')).toBe('Shah cracks it through the covers for four!');
  });

  it('puts three slips of English right, and changes nothing else', () => {
    const say = (b: Ball, l: string) => tidy(l, b);
    // the live site, 23 Dec
    expect(say(runs(1), 'Shah steers it to the point, and they trot across for one.')).toBe(
      'Shah steers it to point, and they trot across for one.',
    );
    expect(say(runs(4), "Shah slices it through the cover, and that's four!")).toBe("Shah slices it through the covers, and that's four!");
    expect(say(runs(2), 'Shah flicks it past mid-wicket, and they make it to the other end for two.')).toBe(
      'Shah flicks it past mid-wicket, and they make it there and back for two.',
    );
    expect(say(runs(2), 'Shah scurries to the other end, and they complete two.')).toBe(
      'Shah scurries there and back, and they complete two.',
    );
    expect(say(dot, 'Shah taps it to mid-on, no runs for Rajan.')).toBe('Shah taps it to mid-on, no runs off Rajan.');
    expect(say(dot, 'Shah leaves it, no run to Gokul Rajan.')).toBe('Shah leaves it, no run off Gokul Rajan.');
    // the live site, 24 Dec
    expect(say({ ...dot, seq: 1 }, 'Shah defends well, but no run.')).toBe('Shah defends well. No run.');
    expect(say({ ...dot, seq: 2 }, 'Shah places it to mid-on, but no run comes.')).toBe('Shah places it to mid-on, and there is no run.');
    expect(say(dot, 'Shah plays it back, no run for the bowler.')).toBe('Shah plays it back. No run.');
    expect(say(runs(1), 'Shah steers it past mid on, and they scamper to the one.')).toBe(
      'Shah steers it past mid-on, and they scamper for one.',
    );
    expect(say(runs(1), "Shah taps it to square leg, but it's a simple run.")).toBe("Shah taps it to square leg, and it's a simple run.");
    expect(say(runs(4), 'Shah cuts it, and runs away to the boundary for four!')).toBe(
      'Shah cuts it, and it runs away to the boundary for four!',
    );
    // right as they are
    for (const [b, l] of [
      [runs(4), 'Shah drives it to the cover boundary for four!'],
      [runs(1), 'Shah works it through the covers for a single.'],
      [runs(1), 'Shah pushes it to the point fielder, and they steal one.'],
      [runs(1), 'Shah nudges it, and they run to the other end for one.'],
      [runs(2), 'Shah works it away, and they run to the other end and back for two.'],
      [dot, 'Shah drives to cover, no run for Shah.'],
      [dot, 'Shah defends it to the leg side. No run.'],
      [runs(2), 'Shah clips it to the deep, and they come back for two.'],
      [runs(1), "Shah cuts it hard, but it's only a single."],
      [runs(4), 'Shah flicks it, and it races away to the fence for four!'],
    ] as [Ball, string][])
      expect(tidy(l, b)).toBe(l);
    // a bowler who shares a name with the batter: "for Kumar" may be the batter
    expect(tidy('Kumar plays it to mid-on, no runs for Kumar.', ball({ batter: 'Aravind Kumar', bowler: 'Manish Kumar' }))).toBe(
      'Kumar plays it to mid-on, no runs for Kumar.',
    );
  });

  it('a synonym fits the rest of the line: nobody hurries calmly, or trots a quick two', async () => {
    const after = async (seq: number, l: string, n: number) => {
      forgetLines();
      replies = ['Shah pushes it past point, and they scamper for a single.', l];
      await generateCommentary(runs(1));
      return (await generateCommentary(ball({ runsBat: n, seq }))).text;
    };
    for (let seq = 1; seq <= 12; seq++) {
      expect(await after(seq, 'Shah guides it to fine leg, and they calmly scamper across for one.', 1)).toMatch(
        /calmly (run|jog|trot) across for one\.$/,
      );
      expect(await after(seq, 'Shah taps it to cover, and they scamper for a quick single.', 1)).toMatch(
        /they (steal|take|run|hurry|race|dash)( for)? a quick single\.$/,
      );
    }
  });

  it('of two good lines, the one that sounds less like the last few wins', async () => {
    const tight = 'Shah pushes it late and pushes it softly, but the fielder has it in a flash. No run.',
      driven = 'Shah times the drive nicely, but the man at extra cover is in the way. Dot ball.';
    forgetLines();
    replies = [tight];
    await generateCommentary(dot);
    replies = [`${tight}\n${driven}`];
    expect((await generateCommentary(dot)).text).toBe(driven);
    asked = [];
    replies = [tight]; // nothing else on offer: it is true, so it is shown
    expect((await generateCommentary(dot)).text).toBe(tight);
    expect(asked).toHaveLength(1);
  });

  it('275 lines the real model wrote, one after the other: no "scamper" or "nudge" twice within four lines', async () => {
    forgetLines();
    const lines = linesOf('nova-lines.txt').filter((x) => x.ok),
      before = lines.map((x) => x.line.toLowerCase()),
      after: string[] = [];
    for (const x of lines) {
      replies = [x.line];
      const { text, source } = await generateCommentary(x.b);
      expect(whyRejected(text, x.b), text).toBeNull();
      if (source === 'ai') after.push(text.toLowerCase());
    }
    const close = (ls: string[], w: RegExp) =>
      ls.filter((l, i) => w.test(l) && ls.slice(Math.max(0, i - 3), i).some((p) => w.test(p))).length;
    expect(close(before, /scamper/)).toBeGreaterThan(10);
    expect(close(after, /scamper/)).toBe(0);
    expect(close(after, /nudges (it|this|that|one)/)).toBe(0);
  });

  it('falls back to a template after three bad replies (four for a big moment), or no answer', async () => {
    const good = 'Bang! Shah picks it up off his legs and sends it over long-on for six!';
    replies = [
      'Virat Kohli hits it for six!\nShah brings up his fifty with a six!',
      'Another six from Shah!',
      'Shah finally hits a six!',
      good,
    ];
    const six = runs(6),
      r = await generateCommentary(six);
    expect(r).toEqual({ text: good, source: 'ai' });
    expect(asked).toHaveLength(4);
    replies = [
      'Shah brings up his fifty with a single!',
      'Another single from Shah!',
      'Shah finally takes a single!',
      'Shah works it away to deep square leg, and that is an easy single.',
    ];
    const one = runs(1);
    expect(await generateCommentary(one)).toEqual({ text: templateCommentary(one), source: 'template' });
    expect(asked).toHaveLength(7);
    replies = [];
    expect((await generateCommentary(runs(6))).source).toBe('template');
    expect(lineMatchesBall(r.text, runs(6))).toBe(true);
  });

  it('spends nothing on a ball nobody is watching', async () => {
    expect((await generateCommentary(runs(6), false)).source).toBe('template');
    expect(asked).toHaveLength(0);
  });
});
