/** Pure, deterministic cricket & formatting helpers derived strictly from backend data. */

export type BallVariant = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';

/** "1 run", "2 runs", "1 six", "2 sixes". */
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : /(s|x|z|ch|sh)$/.test(w) ? 'es' : 's'}`;

/** Scorer's ball number: an illegal delivery takes the number of the next legal ball (4.4nb, then 4.4). */
export const ballNumber = (b: { over: number; ballInOver: number; legal?: boolean; extraType?: string | null }) => {
  const illegal = b.legal === false || b.extraType === 'wd' || b.extraType === 'nb';
  return `${b.over}.${illegal ? Math.min(6, b.ballInOver + 1) : b.ballInOver}`;
};

export function ballLabel(b: any): string {
  if (b.wicket) return 'W';
  if (b.extraType === 'wd') return `${b.extras}wd`;
  if (b.extraType === 'nb') return `${b.runsBat ? `${b.runsBat}+` : ''}nb`;
  if (b.extraType === 'b' || b.extraType === 'lb') return `${b.extras}${b.extraType}`;
  return String(b.runsBat);
}

export function ballVariant(b: any): BallVariant {
  if (b.wicket) return 'wicket';
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  if (b.extraType) return 'extra';
  if (b.runsBat === 0) return 'dot';
  return 'run';
}

export function ballOutcomeText(b: any): string {
  if (b.wicket) return `WICKET${b.wicketKind ? ` (${b.wicketKind})` : ''}`;
  if (b.runsBat === 6) return 'SIX';
  if (b.runsBat === 4) return 'FOUR';
  if (b.extraType === 'wd') return 'Wide';
  if (b.extraType === 'nb') return 'No-ball';
  if (b.extraType === 'b') return 'Bye';
  if (b.extraType === 'lb') return 'Leg bye';
  if (b.runsBat === 0) return 'Dot ball';
  return `${b.runsBat} run${b.runsBat === 1 ? '' : 's'}`;
}

export function teamInitials(name: string): string {
  if (!name) return 'KB';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/** A stable colour per team, used for its badge (no logos: the teams are fictional). */
const TEAM_COLOURS: Record<string, string> = { 'Mumbai Mavericks': '#3478F6', 'Chennai Chargers': '#E8B931' };
const FALLBACK_COLOURS = ['#3478F6', '#E8B931', '#22C3A6', '#A78BFA', '#FF914D'];
export function teamColour(name: string): string {
  if (TEAM_COLOURS[name]) return TEAM_COLOURS[name];
  let h = 0;
  for (const c of name ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FALLBACK_COLOURS[h % FALLBACK_COLOURS.length];
}

export function teamShortCode(name: string): string {
  if (!name) return 'TBD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0].slice(0, 2) + parts[1][0]).toUpperCase();
  return name.slice(0, 3).toUpperCase();
}

export function formatClock(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function batterStats(inningsCard: any, name: string | null) {
  if (!inningsCard || !name) return null;
  return inningsCard.batters?.find((b: any) => b.name === name) ?? null;
}

export function bowlerStats(inningsCard: any, name: string | null) {
  if (!inningsCard || !name) return null;
  return inningsCard.bowlers?.find((b: any) => b.name === name) ?? null;
}

/**
 * Current active over timeline built strictly from stored/live deliveries.
 * Correctly preserves illegal deliveries (wd/nb) alongside remaining legal slots.
 */
export function getCurrentOverTimeline(allBalls: any[], curInnings?: any): {
  overIndex: number;
  balls: any[];
  legalCount: number;
  remainingLegal: number;
  runs: number;
  wickets: number;
  complete: boolean;
} | null {
  if (!curInnings) return null;
  const stateOver = curInnings.overRuns?.[curInnings.overRuns.length - 1];
  // The newest ball can be ahead of the (refetched) state: trust the balls.
  const inInnings = allBalls.filter((b) => b.innings === curInnings.innings);
  const newest = inInnings.reduce((m: any, b: any) => (!m || b.seq > m.seq ? b : m), null);
  const overIndex = newest ? Math.max(newest.over, stateOver?.over ?? 0) : stateOver?.over;
  if (overIndex === undefined) return null;
  const overBalls = inInnings.filter((b) => b.over === overIndex).sort((a, b) => a.seq - b.seq);
  const isLegal = (b: any) => b.legal !== false && b.extraType !== 'wd' && b.extraType !== 'nb';
  const fromState = stateOver && stateOver.over === overIndex ? stateOver : null;
  const legalCount = overBalls.length ? overBalls.filter(isLegal).length : fromState?.complete ? 6 : curInnings.legalBalls % 6;
  const complete = legalCount >= 6 || !!fromState?.complete;
  return {
    overIndex,
    balls: overBalls,
    legalCount,
    remainingLegal: complete ? 0 : Math.max(0, 6 - legalCount),
    // From the same balls as the chips, so the total never lags them.
    runs: overBalls.length ? overBalls.reduce((n, b) => n + (b.runsBat ?? 0) + (b.extras ?? 0), 0) : fromState?.runs ?? 0,
    wickets: overBalls.length ? overBalls.filter((b) => b.wicket).length : fromState?.wickets ?? 0,
    complete,
  };
}

/** Derive Fall of Wickets strictly from stored ball rows for one innings. */
export interface FowEntry {
  wicketNumber: number;
  score: number;
  overLabel: string;
  batter: string;
  kind: string | null;
}

export function computeFallOfWickets(balls: any[], innings: number, cycle?: number): FowEntry[] {
  const list = balls
    .filter((b) => b.innings === innings && (cycle === undefined || b.cycle === cycle))
    .sort((a, b) => a.seq - b.seq);
  const fow: FowEntry[] = [];
  let runs = 0;
  let wickets = 0;
  for (const b of list) {
    runs += (b.runsBat ?? 0) + (b.extras ?? 0);
    if (b.wicket) {
      wickets += 1;
      fow.push({
        wicketNumber: wickets,
        score: runs,
        overLabel: ballNumber(b),
        batter: b.dismissed ?? b.batter,
        kind: b.wicketKind ?? null,
      });
    }
  }
  return fow;
}

/** Derive Partnerships strictly from stored ball rows for one innings. */
export interface PartnershipEntry {
  batters: [string, string];
  runs: number;
  balls: number;
  active: boolean;
}

export function computePartnerships(balls: any[], innings: number, cycle?: number): PartnershipEntry[] {
  const list = balls
    .filter((b) => b.innings === innings && (cycle === undefined || b.cycle === cycle))
    .sort((a, b) => a.seq - b.seq);
  const out: PartnershipEntry[] = [];
  let current: PartnershipEntry | null = null;
  let lastEndedWithWicket = false;

  for (const b of list) {
    const pairKey = [b.batter, b.nonStriker].sort().join('|');
    const curKey = current ? [...current.batters].sort().join('|') : '';
    if (!current || pairKey !== curKey) {
      if (current) current.active = false;
      current = { batters: [b.batter, b.nonStriker], runs: 0, balls: 0, active: true };
      out.push(current);
    }
    current.runs += (b.runsBat ?? 0) + (b.extras ?? 0);
    if (b.legal !== false && b.extraType !== 'wd' && b.extraType !== 'nb') current.balls += 1;
    lastEndedWithWicket = !!b.wicket;
    if (b.wicket) {
      current.active = false;
      current = null;
    }
  }
  if (current && !lastEndedWithWicket) current.active = true;
  return out;
}

/** Compute authoritative running score string after each ball seq for commentary display. */
export function computeRunningScores(balls: any[], cycle?: number): Record<number, string> {
  const sorted = [...balls]
    .filter((b) => cycle === undefined || b.cycle === cycle)
    .sort((a, b) => a.seq - b.seq);
  const byInn = new Map<number, { r: number; w: number }>();
  const map: Record<number, string> = {};
  for (const b of sorted) {
    const st = byInn.get(b.innings) ?? { r: 0, w: 0 };
    st.r += (b.runsBat ?? 0) + (b.extras ?? 0);
    if (b.wicket) st.w += 1;
    byInn.set(b.innings, st);
    map[b.seq] = `${st.r}/${st.w}`;
  }
  return map;
}
