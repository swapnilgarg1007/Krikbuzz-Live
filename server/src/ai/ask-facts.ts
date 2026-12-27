import { neededRate, type BatterLine, type BowlerLine, type InningsCard, type MatchState } from '../cricket/scorecard.js';
import { ballNumber, type Ball } from '../cricket/types.js';
import type { Parsed } from './ask-parse.js';

/** Counting and wording shared by the answers about players and about the match. */

export type Bat = BatterLine & { innings: number; team: string };
export type Bowl = BowlerLine & { innings: number; team: string };

export interface Ctx {
  p: Parsed;
  s: MatchState;
  balls: Ball[];
  cur: InningsCard;
  inns: InningsCard[];
  bats: Bat[];
  bowls: Bowl[];
  scoped: Ball[];
  /** " for Mumbai Mavericks", " in innings 1" or "". */
  where: string;
  /** Records the balls an answer was worked out from; shown under it. */
  from: (balls: Ball[]) => void;
}

/** "1 six", "2 sixes", "1 wicket"... */
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : /(s|x|z|ch|sh)$/.test(w) ? 'es' : 's'}`;
export const joinNames = (n: string[]) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);

export const isDot = (b: Ball) => b.legal && b.runsBat === 0 && b.extras === 0;
export const conceded = (b: Ball) => b.runsBat + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras : 0);
export const total = (balls: Ball[]) => balls.reduce((n, b) => n + b.runsBat + b.extras, 0);
export const wicketsIn = (balls: Ball[]) => balls.filter((b) => b.wicket).length;
/** A run-out isn't the bowler's wicket. */
export const bowlersWicket = (b: Ball) => b.wicket && b.wicketKind !== 'run out';

/** "(2 fours, 1 six)", "(5 sixes)", or nothing at all. */
const boundaries = (b: BatterLine) => {
  const said = [b.fours && plural(b.fours, 'four'), b.sixes && plural(b.sixes, 'six')].filter(Boolean);
  return said.length ? ` (${said.join(', ')})` : '';
};
export const batLine = (b: BatterLine, short = false) =>
  `${b.name}, ${b.runs} off ${plural(b.balls, 'ball')}${short ? '' : boundaries(b)}, ${b.out ? b.howOut : 'not out'}`;
/** One top scorer, or everyone who shares the lead. */
export const topScorerLine = (top: BatterLine[], where = '') =>
  top.length === 1
    ? `The top scorer${where} is ${batLine(top[0])}.`
    : `Joint top scorers${where} on ${top[0].runs}: ${joinNames(top.map((t) => t.name))}.`;
/** The answer to a question about somebody who isn't playing. */
export const strangerRefusal = (name: string) =>
  `I can only answer from this match's ball-by-ball data, and there's no "${name.slice(0, 60)}" in it.`;
export const bowlLine = (b: BowlerLine) =>
  `${b.name}: ${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')} in ${b.overs} overs (economy ${b.economy})`;
export const scoreLine = (i: InningsCard) => `${i.battingTeam} ${i.runs}/${i.wickets} in ${i.overs} overs (run rate ${i.runRate})`;
export const at = (b: Ball) => `ball ${ballNumber(b)} of the ${b.battingTeam} innings`;

/** W matches if it has every required word and nothing outside required + optional. */
export const fits = (w: Set<string>, required: string[], optional: string[] = []) =>
  required.every((r) => w.has(r)) && [...w].every((x) => required.includes(x) || optional.includes(x));

/** The best (or worst) of a list, with ties named together. */
export function leaders<T>(xs: T[], value: (x: T) => number, dir: 1 | -1 = 1): T[] {
  if (!xs.length) return [];
  const best = Math.max(...xs.map((x) => value(x) * dir));
  return xs.filter((x) => value(x) * dir === best);
}

export interface OverAgg {
  innings: number;
  team: string;
  over: number;
  bowler: string;
  run: number;
  wicket: number;
  six: number;
  four: number;
  boundary: number;
  dot: number;
  legal: number;
  conceded: number;
  balls: Ball[];
}
export function oversFrom(balls: Ball[]): OverAgg[] {
  const m = new Map<string, OverAgg>();
  for (const b of balls) {
    const k = `${b.innings}-${b.over}`;
    let o = m.get(k);
    if (!o) {
      o = {
        innings: b.innings,
        team: b.battingTeam,
        over: b.over,
        bowler: b.bowler,
        run: 0,
        wicket: 0,
        six: 0,
        four: 0,
        boundary: 0,
        dot: 0,
        legal: 0,
        conceded: 0,
        balls: [],
      };
      m.set(k, o);
    }
    o.balls.push(b);
    o.run += b.runsBat + b.extras;
    o.conceded += conceded(b);
    if (b.wicket) o.wicket++;
    if (b.runsBat === 6) {
      o.six++;
      o.boundary++;
    }
    if (b.runsBat === 4) {
      o.four++;
      o.boundary++;
    }
    if (isDot(b)) o.dot++;
    if (b.legal) o.legal++;
  }
  return [...m.values()].sort((a, b) => a.innings - b.innings || a.over - b.over);
}
export const overName = (o: OverAgg) => `over ${o.over + 1} of the ${o.team} innings`;
export const ballSymbol = (b: Ball) =>
  b.wicket ? 'W' : b.extraType ? `${b.extraType === 'nb' && b.runsBat ? `${b.runsBat}+` : ''}${b.extras}${b.extraType}` : String(b.runsBat);

/** Things counted ball by ball. */
export const COUNTED: Record<string, [label: string, test: (b: Ball) => boolean]> = {
  six: ['six', (b) => b.runsBat === 6],
  four: ['four', (b) => b.runsBat === 4],
  boundary: ['boundary', (b) => b.runsBat === 4 || b.runsBat === 6],
  single: ['single', (b) => b.runsBat === 1],
  two: ['two', (b) => b.runsBat === 2],
  three: ['three', (b) => b.runsBat === 3],
  dot: ['dot ball', isDot],
  wide: ['wide', (b) => b.extraType === 'wd'],
  noball: ['no-ball', (b) => b.extraType === 'nb'],
};
export const count = (balls: Ball[], k: string) => balls.filter(COUNTED[k][1]).length;
export const counted = (n: number, k: string) =>
  k === 'boundary' ? `${n} ${n === 1 ? 'boundary' : 'boundaries'}` : plural(n, COUNTED[k][0]);

/** Ways of getting out that fans count: "how many run outs?" */
export const KINDS: Record<string, [kind: string, one: string, many: string]> = {
  runout: ['run out', 'run out', 'run outs'],
  catch: ['caught', 'catch', 'catches'],
  lbw: ['lbw', 'lbw', 'lbws'],
  stumped: ['stumped', 'stumping', 'stumpings'],
};

/** How someone got out, by whom, when, and the score at that moment. */
export function dismissalLine(name: string, c: Ctx): string {
  const bat = c.s.innings.flatMap((i) => i.batters).find((b) => b.name === name);
  if (!bat) return `${name} hasn't batted yet in this match.`;
  if (!bat.out) return `${name} is not out, on ${bat.runs} off ${plural(bat.balls, 'ball')}.`;
  const b = c.balls.find((x) => x.wicket && (x.dismissed ?? x.batter) === name);
  if (!b) return `${name} is out, ${bat.howOut}, after scoring ${bat.runs} off ${plural(bat.balls, 'ball')}.`;
  c.from([b]);
  const f = b.fielder && b.fielder !== b.bowler ? b.fielder : null;
  const how =
    b.wicketKind === 'run out'
      ? `run out${b.fielder ? ` by ${b.fielder}` : ''}`
      : b.wicketKind === 'caught'
        ? f
          ? `caught by ${f} off ${b.bowler}`
          : `caught and bowled by ${b.bowler}`
        : b.wicketKind === 'stumped'
          ? `stumped${f ? ` by ${f}` : ''} off ${b.bowler}`
          : b.wicketKind === 'lbw'
            ? `out lbw to ${b.bowler}`
            : `${b.wicketKind ?? 'dismissed'} by ${b.bowler}`;
  return `${name} was ${how} for ${bat.runs} off ${plural(bat.balls, 'ball')}, at ${at(b)} (${scoreAt(b, c)}).`;
}
/** The score straight after a ball: "17/1". */
export function scoreAt(b: Ball, c: Ctx) {
  const upTo = c.balls.filter((x) => x.innings === b.innings && x.seq <= b.seq);
  return `${total(upTo)}/${wicketsIn(upTo)}`;
}

/** "Chennai Chargers need 46 runs from 29 balls (required run rate 9.52)." Only in a chase. */
export const equation = (c: Ctx) => {
  const { s, cur } = c;
  return s.target === null || cur.innings !== 2 || s.result
    ? null
    : `${cur.battingTeam} need ${plural(Math.max(0, s.target - cur.runs), 'run')} from ${plural(Math.max(0, s.oversPerInnings * 6 - cur.legalBalls), 'ball')} (required run rate ${neededRate(s.requiredRunRate!)})`;
};
export const CHASE_NOT_STARTED = 'The chase has not started yet; the first innings is still in progress.';

/** Balls bowled while a pair were batting together. */
export const standBalls = (balls: Ball[], pair: string[]) => balls.filter((b) => pair.includes(b.batter) && pair.includes(b.nonStriker));

/** "over 3", "overs 3 and 7", "overs 1 to 4, 6 and 9": only the overs that were used. */
export function overList(overs: number[]): string {
  const runs: [from: number, to: number][] = [];
  for (const o of [...new Set(overs)].sort((a, b) => a - b)) {
    const r = runs.at(-1);
    if (r && r[1] === o - 1) r[1] = o;
    else runs.push([o, o]);
  }
  const parts = runs.flatMap(([a, b]) => (a === b ? [String(a)] : b === a + 1 ? [String(a), String(b)] : [`${a} to ${b}`]));
  return `${parts.length === 1 && !parts[0].includes(' ') ? 'over' : 'overs'} ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}`;
}
/** The part of the data an answer rests on: "Chennai over 5 (6 balls)", "Mumbai innings, ball 1.2". */
export function basisOf(balls: Ball[]): string | null {
  if (!balls.length) return null;
  const short = (team: string) => team.split(' ')[0];
  if (balls.length === 1) return `${short(balls[0].battingTeam)} innings, ball ${ballNumber(balls[0])}`;
  const inns = new Map<string, number[]>();
  for (const b of balls) inns.set(b.battingTeam, [...(inns.get(b.battingTeam) ?? []), b.over + 1]);
  const where = [...inns].map(([team, overs]) => `${short(team)} ${overList(overs)}`);
  return `${where.join(', ')} (${balls.length} balls)`;
}

/** "Did he take 3 wickets?", "...hit more than 5 sixes?": yes or no. If it was more than the number asked about, a plain no would mislead. Null if no number was asked about. */
export function verdict(p: Parsed, value: number, over = true): string | null {
  if (p.threshold)
    return value >= p.threshold.min && value <= p.threshold.max ? 'Yes' : over || value > p.threshold.max ? 'No' : 'Not so far';
  if (p.numbers.length !== 1 || !/^\d+$/.test(p.numbers[0])) return null;
  const n = Number(p.numbers[0]);
  return value === n ? 'Yes' : value > n ? 'More than that' : over ? 'No' : 'Not so far';
}
