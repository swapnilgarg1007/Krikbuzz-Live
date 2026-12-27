/** Pure, deterministic cricket & formatting helpers derived strictly from backend data. */

import type { CSSProperties } from 'react';
import type { Ball, BatterLine, BowlerLine, InningsCard } from '../cricket';

/** What a ball brought. */
export type Outcome = Pick<Ball, 'runsBat' | 'extras' | 'extraType' | 'wicket' | 'wicketKind'>;
export type BallVariant = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';

/** "1 run", "2 runs", "1 six", "2 sixes". */
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : /(s|x|z|ch|sh)$/.test(w) ? 'es' : 's'}`;

/** Scorer's ball number: an illegal delivery takes the number of the next legal ball (4.4nb, then 4.4). */
export const ballNumber = (b: { over: number; ballInOver: number; legal?: boolean; extraType?: string | null }) => {
  const illegal = b.legal === false || b.extraType === 'wd' || b.extraType === 'nb';
  return `${b.over}.${illegal ? Math.min(6, b.ballInOver + 1) : b.ballInOver}`;
};

export function ballLabel(b: Outcome): string {
  if (b.wicket) return `${b.runsBat + b.extras || ''}W`; // run out on the second run: 1W
  if (b.extraType === 'wd') return `${b.extras > 1 ? b.extras : ''}wd`; // as every scorecard has it
  if (b.extraType === 'nb') return `${b.runsBat ? `${b.runsBat}+` : ''}nb`;
  if (b.extraType === 'b' || b.extraType === 'lb') return `${b.extras}${b.extraType}`;
  return String(b.runsBat);
}

export function ballVariant(b: Outcome): BallVariant {
  if (b.wicket) return 'wicket';
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  if (b.extraType) return 'extra';
  if (b.runsBat === 0) return 'dot';
  return 'run';
}

export function ballOutcomeText(b: Outcome): string {
  const off = b.extraType === 'wd' ? 'off a wide' : b.extraType === 'nb' ? 'off a no-ball' : '';
  if (b.wicket) {
    const how = [b.wicketKind, off, b.runsBat && plural(b.runsBat, 'run')].filter(Boolean).join(', ');
    return `WICKET${how ? ` (${how})` : ''}`;
  }
  if (b.runsBat === 6 || b.runsBat === 4) return `${b.runsBat === 6 ? 'SIX' : 'FOUR'}${off && ` ${off}`}`;
  if (b.extraType === 'wd') return b.extras > 1 ? `${b.extras} wides` : 'Wide';
  if (b.extraType === 'nb') return b.runsBat ? `No-ball and ${plural(b.runsBat, 'run')}` : 'No-ball';
  if (b.extraType === 'b') return b.extras > 1 ? `${b.extras} byes` : 'Bye';
  if (b.extraType === 'lb') return b.extras > 1 ? `${b.extras} leg byes` : 'Leg bye';
  if (b.runsBat === 0) return 'Dot ball';
  return `${b.runsBat} run${b.runsBat === 1 ? '' : 's'}`;
}

export function teamInitials(name: string): string {
  if (!name) return 'KB';
  // Letters only, whole ones: not the "(" of "Admin (fan)", nor half an emoji
  const parts = name
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((p) => [...p]);
  if (!parts.length) return 'KB';
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2).join('')).toUpperCase();
}

/** Who has won, and by how much. A tie has neither. */
export const verdict = (result: string | null) => {
  const [, winner = null, by = null] = /^(.+) won (by .+)$/.exec(result ?? '') ?? [];
  return { winner, by };
};

/** A stable colour per team, used for its badge (no logos: the teams are fictional). */
const TEAM_COLOURS: Record<string, string> = { 'Mumbai Mavericks': '#3478F6', 'Chennai Chargers': '#E8B931' };
const FALLBACK_COLOURS = ['#3478F6', '#E8B931', '#22C3A6', '#A78BFA', '#FF914D'];
export function teamColour(name: string): string {
  if (TEAM_COLOURS[name]) return TEAM_COLOURS[name];
  let h = 0;
  for (const c of name ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FALLBACK_COLOURS[h % FALLBACK_COLOURS.length];
}

/**
 * The side that bats owns the colour: of the scoreboard, its fours and sixes, its bars and lines. `fill` is a
 * surface, `ink` what can be read on it, and `line` the colour as text on the dark page.
 */
export const TEAM_PAINT: Record<string, { fill: string; ink: string; line: string }> = {
  '#3478F6': { fill: '#1D5BD8', ink: '#FFFFFF', line: '#8DB3FF' },
  '#E8B931': { fill: '#E8B931', ink: '#10151C', line: '#F0C64A' },
  '#22C3A6': { fill: '#22C3A6', ink: '#10151C', line: '#4AD6BC' },
  '#A78BFA': { fill: '#A78BFA', ink: '#10151C', line: '#B9A3FC' },
  '#FF914D': { fill: '#FF914D', ink: '#10151C', line: '#FFA66F' },
};
const sides = new Map<string, CSSProperties>();
/** The same as custom properties, for the element that shows the side: tokens.css says what they are without one. */
export function sideVars(team: string): CSSProperties {
  let vars = sides.get(team);
  if (!vars) {
    const bar = teamColour(team),
      p = TEAM_PAINT[bar];
    vars = { '--bat': p.fill, '--on-bat': p.ink, '--bat-line': p.line, '--bat-bar': bar } as CSSProperties;
    sides.set(team, vars);
  }
  return vars;
}

export function teamShortCode(name: string): string {
  if (!name) return 'TBD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0].slice(0, 2) + parts[1][0]).toUpperCase();
  return name.slice(0, 3).toUpperCase();
}

// Making a formatter takes about as long as using it a hundred times, and a chat shows up to 100
// messages: it used to be more than half of what the page did for every ball.
const CLOCK = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const DAY_AND_YEAR = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export function formatClock(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return CLOCK.format(d);
}

/** The day a message was sent, as a heading: "Today", "Yesterday", "Mon 21 Dec". */
export function dayLabel(ts: string | undefined, now = new Date()): string {
  const d = new Date(ts ?? NaN);
  if (Number.isNaN(d.getTime())) return '';
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((midnight(now) - midnight(d)) / 86_400_000); // rounded: a day can have 23 or 25 hours
  if (ago <= 0) return 'Today'; // a phone whose clock is behind may think it is tomorrow
  if (ago === 1) return 'Yesterday';
  return (d.getFullYear() === now.getFullYear() ? DAY : DAY_AND_YEAR).format(d).replace(',', '');
}

/** Strike rates, economies and run rates line up in their columns: 100.00, 94.12, 5.40. */
export const rate = (n: number | null | undefined) => Number(n ?? 0).toFixed(2);

export const batterStats = (card: InningsCard, name: string | null): BatterLine | null => card.batters.find((b) => b.name === name) ?? null;

export const bowlerStats = (card: InningsCard, name: string | null): BowlerLine | null => card.bowlers.find((b) => b.name === name) ?? null;

/**
 * Current active over timeline built strictly from stored/live deliveries.
 * Correctly preserves illegal deliveries (wd/nb) alongside remaining legal slots.
 */
export function getCurrentOverTimeline(
  allBalls: Ball[],
  curInnings: InningsCard,
): {
  overIndex: number;
  balls: Ball[];
  legalCount: number;
  remainingLegal: number;
  runs: number;
  wickets: number;
  complete: boolean;
} | null {
  const stateOver = curInnings.overRuns.at(-1);
  // The newest ball can be ahead of the (refetched) state: trust the balls.
  const inInnings = allBalls.filter((b) => b.innings === curInnings.innings);
  const newest = inInnings.reduce<Ball | null>((m, b) => (!m || b.seq > m.seq ? b : m), null);
  const overIndex = newest ? Math.max(newest.over, stateOver?.over ?? 0) : stateOver?.over;
  if (overIndex === undefined) return null;
  const overBalls = inInnings.filter((b) => b.over === overIndex).sort((a, b) => a.seq - b.seq);
  const fromState = stateOver && stateOver.over === overIndex ? stateOver : null;
  const legalCount = overBalls.length ? overBalls.filter((b) => b.legal).length : fromState?.complete ? 6 : curInnings.legalBalls % 6;
  const complete = legalCount >= 6 || !!fromState?.complete;
  return {
    overIndex,
    balls: overBalls,
    legalCount,
    remainingLegal: complete ? 0 : Math.max(0, 6 - legalCount),
    // From the same balls as the chips, so the total never lags them.
    runs: overBalls.length ? overBalls.reduce((n, b) => n + b.runsBat + b.extras, 0) : (fromState?.runs ?? 0),
    wickets: overBalls.length ? overBalls.filter((b) => b.wicket).length : (fromState?.wickets ?? 0),
    complete,
  };
}

/** Compute authoritative running score string after each ball seq for commentary display. */
export function computeRunningScores(balls: Ball[], cycle?: number): Record<number, string> {
  const sorted = [...balls].filter((b) => cycle === undefined || b.cycle === cycle).sort((a, b) => a.seq - b.seq);
  const byInn = new Map<number, { r: number; w: number }>();
  const map: Record<number, string> = {};
  for (const b of sorted) {
    const st = byInn.get(b.innings) ?? { r: 0, w: 0 };
    st.r += b.runsBat + b.extras;
    if (b.wicket) st.w += 1;
    byInn.set(b.innings, st);
    map[b.seq] = `${st.r}/${st.w}`;
  }
  return map;
}

/** An innings after so many legal balls. A wide or a no-ball adds runs without moving on. */
export interface Total {
  balls: number;
  runs: number;
  wickets: number;
}
/** The running total after every ball, from 0/0. If balls are missing (a page opened from an old copy), after every over. */
export function runningTotals(
  balls: { seq: number; legal: boolean; runsBat: number; extras: number; wicket: boolean }[],
  innings: { runs: number; overRuns: { runs: number; wickets: number }[]; legalBalls: number },
): Total[] {
  let t: Total = { balls: 0, runs: 0, wickets: 0 };
  const exact = [
    t,
    ...[...balls]
      .sort((a, b) => a.seq - b.seq)
      .map(
        (b) => (t = { balls: t.balls + (b.legal ? 1 : 0), runs: t.runs + b.runsBat + b.extras, wickets: t.wickets + (b.wicket ? 1 : 0) }),
      ),
  ];
  if (t.runs === innings.runs && t.balls === innings.legalBalls) return exact;
  t = exact[0];
  return [
    t,
    ...innings.overRuns.map(
      (o, i) => (t = { balls: Math.min(innings.legalBalls, (i + 1) * 6), runs: t.runs + o.runs, wickets: t.wickets + o.wickets }),
    ),
  ];
}
/** The total when that many legal balls had been bowled, or the last one, if the innings ended before. */
export const totalAfter = (ts: Total[], balls: number): Total =>
  ts.find((t) => t.balls === balls) ?? ts.findLast((t) => t.balls < balls) ?? ts[0];

/** "CHC 43/1, 5 ahead of MUM (38/2)". Without a chase at that stage, only where the first side was. */
export function aheadText(code: { first: string; chase: string }, first: Omit<Total, 'balls'>, chase: Omit<Total, 'balls'> | null): string {
  if (!chase) return `${code.first} were ${first.runs}/${first.wickets} here`;
  const by = chase.runs - first.runs;
  return `${code.chase} ${chase.runs}/${chase.wickets}, ${by ? `${Math.abs(by)} ${by > 0 ? 'ahead of' : 'behind'}` : 'level with'} ${code.first} at this stage (${first.runs}/${first.wickets})`;
}
