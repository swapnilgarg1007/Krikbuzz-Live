import type { Ball, Bucket } from './types.js';
import { ballNumber, howOut, runsRun } from './types.js';
import { battingOrder } from './squads.js';

/**
 * Pure scorecard maths. Everything the UI and "Ask the match" show is derived
 * from the stored balls by these functions, so numbers are always consistent.
 *
 * Cricket rules used:
 *  - Total runs of a delivery = runsBat + extras.
 *  - Wides and no-balls are not legal: they don't count towards the over.
 *  - Batter is credited with runsBat. A wide is not a ball faced; a no-ball is.
 *  - Bowler concedes runsBat + wides + no-balls, but not byes / leg-byes.
 *  - Bowler gets the wicket unless it was a run out.
 */

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  howOut: string | null;
  strikeRate: number;
}
export interface BowlerLine {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}
export interface InningsCard {
  innings: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string; // "12.3"
  runRate: number;
  extras: { wd: number; nb: number; b: number; lb: number; total: number };
  fours: number;
  sixes: number;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  overRuns: { over: number; runs: number; wickets: number; complete: boolean }[];
  /** Score at the moment each wicket fell. Built here, from every ball, so it always agrees with the total. */
  fallOfWickets: { wicketNumber: number; score: number; overLabel: string; batter: string; kind: string | null }[];
  partnerships: { batters: [string, string]; runs: number; balls: number; active: boolean }[];
}

export const oversString = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
export const runRate = (runs: number, legalBalls: number) => (legalBalls === 0 ? 0 : round2((runs * 6) / legalBalls));
/** Six sixes: what an over can bring at most, off the bat. */
const MOST_AN_OVER = 36;
/** The required rate as a fan reads it: "9.52", and ">36" once it is out of reach. "246" would say no more. */
export const neededRate = (n: number, written: (n: number) => string = String) => (n > MOST_AN_OVER ? `>${MOST_AN_OVER}` : written(n));

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const ORDER: Bucket[] = ['0-5', '6-10', '11+'];
/** 10 for the right bucket, 3 for the adjacent ("next") bucket, else 0. */
export function predictionPoints(predicted: Bucket, actualRuns: number): number {
  const a = ORDER.indexOf(bucketFor(actualRuns));
  const p = ORDER.indexOf(predicted);
  if (a === p) return 10;
  if (Math.abs(a - p) === 1) return 3;
  return 0;
}

export function buildInnings(balls: Ball[], innings: number, oversPerInnings = Infinity): InningsCard {
  const card: InningsCard = {
    innings,
    battingTeam: '',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    extras: { wd: 0, nb: 0, b: 0, lb: 0, total: 0 },
    fours: 0,
    sixes: 0,
    batters: [],
    bowlers: [],
    striker: null,
    nonStriker: null,
    currentBowler: null,
    overRuns: [],
    fallOfWickets: [],
    partnerships: [],
  };
  let stand: InningsCard['partnerships'][number] | null = null;
  const bat = new Map<string, BatterLine>();
  const bowl = new Map<string, BowlerLine>();
  const overs = new Map<number, { over: number; runs: number; wickets: number; complete: boolean }>();
  const getBat = (n: string) => {
    let b = bat.get(n);
    if (!b) {
      b = { name: n, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null, strikeRate: 0 };
      bat.set(n, b);
    }
    return b;
  };
  const getBowl = (n: string) => {
    let b = bowl.get(n);
    if (!b) {
      b = { name: n, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
      bowl.set(n, b);
    }
    return b;
  };

  for (const b of balls) {
    if (b.innings !== innings) continue;
    card.battingTeam = b.battingTeam;
    const total = b.runsBat + b.extras;
    card.runs += total;
    if (b.legal) card.legalBalls += 1;

    const striker = getBat(b.batter); // the striker first, so the openers are listed in batting order
    getBat(b.nonStriker);
    striker.runs += b.runsBat;
    if (b.extraType !== 'wd') striker.balls += 1;
    if (b.runsBat === 4) {
      striker.fours += 1;
      card.fours += 1;
    }
    if (b.runsBat === 6) {
      striker.sixes += 1;
      card.sixes += 1;
    }

    if (b.extraType) {
      (card.extras as any)[b.extraType] += b.extras;
      card.extras.total += b.extras;
    }

    if (!stand) {
      stand = { batters: [b.batter, b.nonStriker], runs: 0, balls: 0, active: true };
      card.partnerships.push(stand);
    }
    stand.runs += total;
    if (b.legal) stand.balls += 1;

    const bw = getBowl(b.bowler);
    if (b.legal) bw.legalBalls += 1;
    bw.runs += b.runsBat + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras : 0);

    const o = overs.get(b.over) ?? { over: b.over, runs: 0, wickets: 0, complete: false };
    o.runs += total;
    if (b.ballInOver === 6 && b.legal) o.complete = true;

    if (b.wicket) {
      card.wickets += 1;
      o.wickets += 1;
      const outName = b.dismissed ?? b.batter;
      const out = getBat(outName);
      out.out = true;
      out.howOut = howOut(b);
      if (b.wicketKind !== 'run out') bw.wickets += 1;
      card.fallOfWickets.push({
        wicketNumber: card.wickets,
        score: card.runs,
        overLabel: ballNumber(b),
        batter: outName,
        kind: b.wicketKind,
      });
      stand.active = false;
      stand = null;
    }
    overs.set(b.over, o);
    card.currentBowler = b.bowler;
  }

  const last = [...balls].reverse().find((b) => b.innings === innings);
  if (last) {
    // Who faces the NEXT ball. The batters cross on an odd number of runs (see runsRun),
    // the next batter in the order takes the place of the one who is out, and everyone
    // changes ends at the end of an over.
    let [on, off]: (string | null)[] = [last.batter, last.nonStriker];
    if (runsRun(last) % 2 === 1) [on, off] = [off, on];
    if (last.wicket) {
      const outName = last.dismissed ?? last.batter;
      const closed = card.wickets >= 10 || card.legalBalls >= oversPerInnings * 6;
      const next = closed ? null : (battingOrder(last.battingTeam).find((n) => !bat.has(n)) ?? null);
      if (next) getBat(next); // on the scorecard from the moment they walk in
      if (on === outName) on = next;
      else if (off === outName) off = next;
    }
    if (last.legal && last.ballInOver === 6) [on, off] = [off, on];
    card.striker = on;
    card.nonStriker = off;
  }

  for (const b of bat.values()) b.strikeRate = b.balls ? round2((b.runs * 100) / b.balls) : 0;
  for (const b of bowl.values()) {
    b.overs = oversString(b.legalBalls);
    b.economy = runRate(b.runs, b.legalBalls);
  }
  card.batters = [...bat.values()];
  card.bowlers = [...bowl.values()];
  card.overs = oversString(card.legalBalls);
  card.runRate = runRate(card.runs, card.legalBalls);
  card.overRuns = [...overs.values()].sort((a, b) => a.over - b.over);
  return card;
}

export interface MatchState {
  matchId: string;
  cycle: number;
  /** The side that bats first comes first. */
  teams: [string, string];
  oversPerInnings: number;
  innings: InningsCard[];
  currentInnings: number;
  target: number | null;
  requiredRunRate: number | null;
  result: string | null;
  /** First ball of this match (null before it's bowled) and the newest one these numbers include. */
  firstSeq: number | null;
  lastSeq: number;
  /** The next over that fans can still predict (not started yet). */
  nextOver: { innings: number; over: number } | null;
  /** The first over of the demo's next match, while it can be predicted. */
  nextMatchOver: { cycle: number; innings: number; over: number } | null;
}

/**
 * How an over turned out for the people who predicted it: its runs, or 'not bowled' if it never
 * will be. Null while it can still change. The server gives points by this, and the page shows them by it.
 */
export function overOutcome(s: MatchState, innings: number, over: number, matchIsPast = false): { runs: number } | 'not bowled' | null {
  const inn = s.innings.find((i) => i.innings === innings),
    o = inn?.overRuns.find((x) => x.over === over);
  const closed = matchIsPast || !!s.result || s.currentInnings > innings || (!!inn && inningsOver(inn, s.oversPerInnings));
  if (o) return o.complete || closed ? { runs: o.runs } : null;
  return closed ? 'not bowled' : null;
}

/** Only the looping demo has a next match: its first over opens for predictions during the second innings. */
export const nextMatchOver = (s: Pick<MatchState, 'matchId' | 'cycle' | 'currentInnings'>) =>
  s.matchId === 'demo' && s.currentInnings === 2 ? { cycle: s.cycle + 1, innings: 1, over: 0 } : null;

/** Heads or tails for each match of the demo: the same on every server and every page, without asking. */
const tossOf = (cycle: number) => (Math.imul(cycle ^ (cycle >>> 7), 0x9e3779b1) >>> 29) & 1;

/**
 * The two sides, the one that bats first in front. The balls say which one it is. Before its first ball,
 * a match of the demo has it from the toss, and a test match from the order the sides were given in.
 */
export function battingOrderOf(matchId: string, cycle: number, teams: [string, string], first: Ball | undefined): [string, string] {
  if (first) {
    const other = teams.find((t) => t !== first.battingTeam)!;
    return first.innings === 1 ? [first.battingTeam, other] : [other, first.battingTeam];
  }
  if (matchId !== 'demo') return teams;
  const [a, b] = [...teams].sort(); // whatever order they come in
  return tossOf(cycle) ? [b, a] : [a, b];
}

export function buildMatchState(
  matchId: string,
  cycle: number,
  sides: [string, string],
  oversPerInnings: number,
  balls: Ball[],
  lastSeq: number,
): MatchState {
  const cycleBalls = balls.filter((b) => b.cycle === cycle);
  const teams = battingOrderOf(matchId, cycle, sides, cycleBalls[0]);
  const i1 = buildInnings(cycleBalls, 1, oversPerInnings);
  const i2 = buildInnings(cycleBalls, 2, oversPerInnings);
  const hasI2 = cycleBalls.some((b) => b.innings === 2);
  const innings = hasI2 ? [i1, i2] : [i1];
  if (!i1.battingTeam) i1.battingTeam = teams[0];
  const target = hasI2 || inningsOver(i1, oversPerInnings) ? i1.runs + 1 : null;
  let result: string | null = null;
  if (hasI2 && target !== null) {
    if (i2.runs >= target) result = `${i2.battingTeam} won by ${10 - i2.wickets} wicket${10 - i2.wickets === 1 ? '' : 's'}`;
    else if (inningsOver(i2, oversPerInnings))
      result =
        i2.runs === i1.runs ? 'Match tied' : `${i1.battingTeam} won by ${i1.runs - i2.runs} run${i1.runs - i2.runs === 1 ? '' : 's'}`;
  }
  const cur = innings[innings.length - 1];
  const ballsLeft = oversPerInnings * 6 - i2.legalBalls;
  const requiredRunRate = hasI2 && target !== null && !result && ballsLeft > 0 ? runRate(target - i2.runs, ballsLeft) : null;

  let nextOver: MatchState['nextOver'] = null;
  if (!result) {
    if (inningsOver(cur, oversPerInnings)) nextOver = cur.innings === 1 ? { innings: 2, over: 0 } : null;
    else {
      const started = cur.overRuns.length ? cur.overRuns[cur.overRuns.length - 1] : null;
      // the over in progress is locked; the next one is open
      const nxt = started ? started.over + 1 : 0;
      nextOver = nxt < oversPerInnings ? { innings: cur.innings, over: nxt } : cur.innings === 1 ? { innings: 2, over: 0 } : null;
    }
  }
  return {
    matchId,
    cycle,
    teams,
    oversPerInnings,
    innings,
    currentInnings: cur.innings,
    target,
    requiredRunRate,
    result,
    firstSeq: cycleBalls[0]?.seq ?? null,
    lastSeq,
    nextOver,
    nextMatchOver: nextMatchOver({ matchId, cycle, currentInnings: cur.innings }),
  };
}

export const inningsOver = (c: InningsCard, oversPerInnings: number) => c.wickets >= 10 || c.legalBalls >= oversPerInnings * 6;
