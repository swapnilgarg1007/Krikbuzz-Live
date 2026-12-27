import { buildMatchState, inningsOver, type MatchState } from '../cricket/scorecard.js';
import type { Ball } from '../cricket/types.js';

/**
 * The second half of a commentary line. The AI calls the ball ("Menon drives it wide of long-off,
 * and they come back for two."), and one true thing about the match follows ("That takes him to
 * 23 off 14."). The AI is never asked for a number, so this part is worked out here, from the
 * scorecard as it stood after that ball.
 */
export interface Fact {
  /** What it is about. The ones used longest ago come first, so the lines don't all end alike. */
  about: string;
  /** 3: has to be said (the innings or the match is over). 2: worth saying at once. 1: any time. */
  weight: 1 | 2 | 3;
  /** Different ways to say the same. */
  ways: string[];
  /** Another fact this one says too. */
  also?: string;
}

const last = (name: string) => name.split(' ').at(-1)!;
const short = (team: string) => team.split(' ')[0];
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ordinal = (n: number) =>
  NTH[n] ?? `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const word = (n: number) => COUNT[n] ?? String(n);
const Word = (n: number) => word(n).replace(/^./, (c) => c.toUpperCase());

/** How many of the newest balls in a row this is true of. */
const inARow = (balls: Ball[], test: (b: Ball) => boolean) => {
  let n = 0;
  for (let i = balls.length - 1; i >= 0 && test(balls[i]); i--) n++;
  return n;
};

/** Everything that can be said after this ball, given the balls of its match up to it. */
export function factsAfter(b: Ball, s: MatchState, balls: Ball[]): Fact[] {
  const inn = s.innings.find((i) => i.innings === b.innings);
  if (!inn) return [];
  const team = short(inn.battingTeam),
    other = short(s.teams.find((t) => t !== inn.battingTeam) ?? ''),
    score = `${inn.runs}/${inn.wickets}`;
  const facts: Fact[] = [],
    add = (about: string, weight: Fact['weight'], ...ways: string[]) => {
      facts.push({ about, weight, ways, ...(ways.every((w) => w.includes(score)) && about !== 'score' ? { also: 'score' } : {}) });
    };
  const batter = inn.batters.find((x) => x.name === b.batter)!,
    bowler = inn.bowlers.find((x) => x.name === b.bowler)!,
    B = last(b.batter),
    W = last(b.bowler);
  const over = inn.overRuns.find((o) => o.over === b.over)!,
    scored = b.runsBat + b.extras,
    chasing = b.innings === 2 && s.target !== null;
  const need = chasing ? s.target! - inn.runs : 0,
    left = s.oversPerInnings * 6 - inn.legalBalls,
    own = `${batter.runs} off ${batter.balls}`;
  const overs = inn.legalBalls % 6 ? `${inn.overs} overs` : some(inn.legalBalls / 6, 'over');
  const mine = balls.filter((x) => x.innings === b.innings),
    closed = inningsOver(inn, s.oversPerInnings);

  if (b.innings === 2 && s.result) {
    const won = s.result === 'Match tied' ? 'it ends in a tie' : s.result;
    add('result', 3, `And that is the match: ${won}!`, `It is all over: ${won}!`);
    return facts;
  }
  if (closed) {
    const all = inn.wickets >= 10 ? `${team} are all out for ${inn.runs}` : `${team} finish on ${score}`;
    add(
      'innings',
      3,
      `That is the end of the innings: ${all}, and ${other} need ${inn.runs + 1} to win.`,
      `The innings is over: ${all}, so ${other} need ${inn.runs + 1} to win.`,
    );
    return facts;
  }

  if (b.wicket) {
    // A run out can take the batter at the other end.
    const gone = inn.batters.find((x) => x.name === (b.dismissed ?? b.batter)) ?? batter,
      G = last(gone.name),
      made = `${gone.runs} off ${gone.balls}`;
    const goes = gone.runs === 0 ? [`${G} is out for a duck`, `${G} goes without scoring`] : [`${G} made ${made}`, `${G} goes for ${made}`];
    add('wicket', 2, `${goes[0]}, and ${team} are ${score}.`, `${goes[1]}, and that leaves ${team} on ${score}.`);
    if (b.wicketKind !== 'run out' && bowler.wickets >= 2)
      add(
        'bowler',
        2,
        `That is wicket number ${word(bowler.wickets)} for ${W}, and ${team} are ${score}.`,
        `${W} has ${bowler.wickets} for ${bowler.runs} now, and ${team} are ${score}.`,
      );
    if (chasing)
      add(
        'chase',
        2,
        `${team} are ${score} and need ${need} from ${some(left, 'ball')}.`,
        `That leaves ${team} on ${score}, with ${need} needed from ${some(left, 'ball')}.`,
      );
    return facts;
  }

  if (balls.length && mine.length === 1)
    add(
      'start',
      2,
      ...(chasing
        ? [
            `The chase is under way: ${need} needed from ${some(left, 'ball')}.`,
            `And ${team} have started the chase, with ${need} to get from ${some(left, 'ball')}.`,
          ]
        : ['And the match is under way.', `And ${team} have started their innings.`]),
    );

  // Milestones
  for (const mark of [100, 50])
    if (batter.runs >= mark && batter.runs - b.runsBat < mark)
      add(
        'milestone',
        3,
        `That brings up ${mark === 50 ? 'fifty' : 'a hundred'} for ${B}, off ${some(batter.balls, 'ball')}!`,
        `${mark === 50 ? 'Fifty' : 'A hundred'} for ${B}, and it took him ${some(batter.balls, 'ball')}!`,
      );
  for (const mark of [200, 150, 100, 50])
    if (inn.runs >= mark && inn.runs - scored < mark) {
      add(
        'milestone',
        2,
        `${mark === 50 ? 'Fifty' : mark === 100 ? 'A hundred' : mark} up for ${team}, and they are ${score} after ${overs}.`,
        `That brings up ${mark === 50 ? 'fifty' : mark === 100 ? 'the hundred' : mark} for ${team}, in ${overs}.`,
      );
      break;
    }

  // The end of an over sums it up
  if (b.legal && b.ballInOver === 6) {
    const from = over.runs ? some(over.runs, 'run') : 'nothing';
    add(
      'over',
      2,
      `That is the end of the over, ${from} from it, and ${team} are ${score}.`,
      `${over.runs ? Word(over.runs) : 'Nothing'} off the over, and ${team} are ${score} after ${b.over + 1}.`,
      `${over.runs ? `The over costs ${W} ${from}` : `Nothing off that over from ${W}`}, and ${team} are ${score}.`,
      `End of the over: ${from} from it, and ${team} are ${score} after ${b.over + 1}.`,
    );
    if (chasing)
      add(
        'chase',
        2,
        `At the end of the over ${team} need ${need} from ${some(left, 'ball')}.`,
        `So ${team} need ${need} from the last ${left === 6 ? 'over' : some(left / 6, 'over')}.`,
      );
  } else if (b.legal && b.ballInOver >= 3) {
    if (over.runs >= 10)
      add(
        'over',
        1,
        `That is ${over.runs} off the over already.`,
        `${Word(over.runs)} off this over so far, with ${some(6 - b.ballInOver, 'ball')} to come.`,
      );
    else if (!over.runs)
      add('over', 1, 'Nothing off the over so far.', `Nothing from the over yet, with ${some(6 - b.ballInOver, 'ball')} to come.`);
    else if (over.runs <= 3)
      add(
        'over',
        1,
        `Only ${word(over.runs)} off the over so far.`,
        `Just ${word(over.runs)} from the over, with ${some(6 - b.ballInOver, 'ball')} to come.`,
      );
  }

  // Runs of the same thing
  const dots = inARow(mine, (x) => !x.wicket && x.runsBat + x.extras === 0),
    hits = inARow(mine, (x) => x.runsBat >= 4);
  if (dots >= 3) add('streak', 2, `That is ${word(dots)} dots in a row.`, `${Word(dots)} balls in a row without a run now.`);
  if (hits >= 2)
    add('streak', 2, `That is ${word(hits)} boundaries in a row!`, `${Word(hits)} in a row to the boundary, and ${team} are ${score}!`);

  // The batter
  const before = batter.runs - b.runsBat;
  if (b.runsBat === 6)
    add(
      'batter',
      2,
      ...(batter.sixes > 1
        ? [
            `That is his ${ordinal(batter.sixes)} six, and he has ${own}.`,
            `${Word(batter.sixes)} sixes for ${B} now, and ${batter.runs} runs from ${some(batter.balls, 'ball')}.`,
          ]
        : [`That takes ${B} to ${own}.`, `${B} has ${batter.runs} now, from ${some(batter.balls, 'ball')}.`]),
    );
  else if (b.runsBat === 4)
    add(
      'batter',
      2,
      ...(batter.fours > 1
        ? [
            `That is his ${ordinal(batter.fours)} four, and he has ${own}.`,
            `${Word(batter.fours)} fours for ${B} now, and ${batter.runs} runs from ${some(batter.balls, 'ball')}.`,
          ]
        : [`That takes ${B} to ${own}.`, `${B} has ${batter.runs} now, from ${some(batter.balls, 'ball')}.`]),
    );
  else if (b.runsBat > 0 && !before)
    add(
      'batter',
      2,
      batter.balls === 1 ? `${B} is off the mark at once.` : `${B} is off the mark, from his ${ordinal(batter.balls)} ball.`,
      `And ${B} is off the mark.`,
    );
  else if (b.runsBat > 0)
    add(
      'batter',
      1,
      `That takes ${B} to ${own}.`,
      `${B} moves to ${own}.`,
      `${B} has ${batter.runs} now, from ${some(batter.balls, 'ball')}.`,
      `He has ${own} now, and ${team} are ${score}.`,
      `${B} goes to ${batter.runs}, from ${some(batter.balls, 'ball')}.`,
    );
  else if (!b.extraType && batter.balls >= 4)
    add(
      'batter',
      1,
      ...(batter.runs
        ? [`${B} stays on ${batter.runs}, from ${some(batter.balls, 'ball')}.`, `${B} has ${own} so far.`]
        : [`${B} has yet to score, after ${some(batter.balls, 'ball')}.`, `${batter.balls} balls for ${B}, and no run yet.`]),
    );

  // The match
  if (chasing)
    add(
      'chase',
      left <= 24 || need <= 15 ? 2 : 1,
      `${team} need ${need} from ${some(left, 'ball')}.`,
      `That leaves ${team} ${need} to get from ${some(left, 'ball')}.`,
      `${need} needed now, with ${some(left, 'ball')} left.`,
      `${team} are ${score}, and they need ${need} from ${some(left, 'ball')}.`,
    );
  add(
    'score',
    1,
    ...(scored
      ? [`${team} move on to ${score}.`, `That makes it ${score} for ${team}.`, `${team} are ${score} now.`]
      : [`${team} stay on ${score}.`, `${team} are ${score}.`, `The score stays at ${score}.`]),
  );
  const stand = inn.partnerships.at(-1);
  if (stand?.active && stand.runs >= 15)
    add(
      'stand',
      1,
      `These two have put on ${stand.runs} in ${some(stand.balls, 'ball')}.`,
      `The stand is worth ${stand.runs} now, from ${some(stand.balls, 'ball')}.`,
      `${stand.runs} runs between these two now, from ${some(stand.balls, 'ball')}.`,
    );
  if (inn.legalBalls >= 12)
    add(
      'rate',
      1,
      `${team} are scoring at ${inn.runRate} an over.`,
      `The run rate is ${inn.runRate} now.`,
      `After ${overs} the run rate is ${inn.runRate}.`,
    );
  if (scored <= 1 && bowler.legalBalls >= 4 && bowler.runs <= bowler.legalBalls)
    add(
      'bowler',
      1,
      bowler.runs
        ? `${W} has given away only ${some(bowler.runs, 'run')} in ${some(bowler.legalBalls, 'ball')}.`
        : `${W} has given nothing away in ${some(bowler.legalBalls, 'ball')}.`,
      `${bowler.runs ? `Just ${some(bowler.runs, 'run')}` : 'Nothing'} off ${W} so far, in ${some(bowler.legalBalls, 'ball')}.`,
    );
  if (b.extraType === 'nb') add('free hit', 2, 'And that means a free hit is on the way.', 'The next one is a free hit.');
  if (b.extraType && inn.extras.total >= 3)
    add('extras', 2, `That makes ${word(inn.extras.total)} extras in the innings.`, `${Word(inn.extras.total)} extras for ${team} now.`);
  return facts;
}

/** What the last facts were about, newest first, per match. */
const used = new Map<string, string[]>();
export const forgetFacts = () => used.clear();

/** The words of a sentence that stand out when they come twice: not the names, and not the small ones. */
const heavy = (text: string) =>
  new Set(
    (text.match(/(?<![\p{L}])\p{Ll}{4,}/gu) ?? []).filter(
      (w) => !/^(that|from|with|and|this|have|they|been|into|over|ball|balls|runs?)$/.test(w),
    ),
  );

/** One of them: what matters most, and of equals what hasn't been said for longest, in words the call didn't use. */
export function pickFact(b: Ball, facts: Fact[], call = ''): string | null {
  const before = used.get(b.matchId) ?? [],
    ago = (f: Fact) => {
      const i = before.indexOf(f.about);
      return i < 0 ? 99 : i;
    };
  // Something worth saying at once still loses to other news if the last line said the same kind of thing.
  const rank = (f: Fact) => f.weight * 10 + (f.weight < 3 && ago(f) === 0 ? -11 : 0);
  const f = [...facts].sort((x, y) => rank(y) - rank(x) || ago(y) - ago(x))[0];
  if (!f) return null;
  if (used.size > 200 && !used.has(b.matchId)) used.delete(used.keys().next().value!);
  const now = [f.about, ...(f.also ? [f.also] : [])];
  used.set(b.matchId, [...now, ...before.filter((x) => !now.includes(x))].slice(0, 12));
  const said = heavy(call),
    twice = (way: string) => [...heavy(way)].filter((w) => said.has(w)).length;
  const least = Math.min(...f.ways.map(twice)),
    ways = f.ways.filter((w) => twice(w) === least);
  return ways[b.seq % ways.length];
}

/** The line with its fact. `balls` are all the balls we have, in order; those of other matches and later ones don't count. */
export function withFact(line: string, b: Ball, match: { teams: [string, string]; oversPerInnings: number }, balls: Ball[]): string {
  const until = balls.filter((x) => x.cycle === b.cycle && x.seq <= b.seq),
    first = until[0];
  // Every ball of the match has to be here, from the first one to this: with one missing no number would be right.
  if (until.at(-1)?.seq !== b.seq || until.length !== b.seq - first.seq + 1) return line;
  if (first.seq !== 1 && !balls.some((x) => x.seq === first.seq - 1 && x.cycle < b.cycle)) return line;
  const fact = pickFact(
    b,
    factsAfter(b, buildMatchState(b.matchId, b.cycle, match.teams, match.oversPerInnings, until, b.seq), until),
    line,
  );
  return fact ? `${line} ${fact}` : line;
}
