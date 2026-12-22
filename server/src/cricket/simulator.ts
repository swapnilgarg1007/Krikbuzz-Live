import type { ExtraType } from './types.js';

/** Fictional squads (no real players). */
export const SQUADS: Record<string, string[]> = {
  'Mumbai Mavericks': ['Arjun Mehta', 'Rohan Desai', 'Kabir Shah', 'Vikram Rao', 'Ishaan Kulkarni', 'Neel Patil', 'Aditya Joshi', 'Sameer Khan', 'Yash Pawar', 'Dev Nair', 'Tanmay Gokhale'],
  'Chennai Chargers': ['Karthik Iyer', 'Pranav Raghavan', 'Siddharth Menon', 'Aravind Kumar', 'Harish Babu', 'Naveen Subramanian', 'Gokul Rajan', 'Vignesh Murali', 'Ashwath Ramesh', 'Surya Prakash', 'Balaji Venkat'],
};

/** Batting order of a team: the next batter in is the first one who hasn't batted yet. */
export const battingOrder = (team: string) => SQUADS[team] ?? Array.from({ length: 11 }, (_, i) => `${team} ${i + 1}`);

export interface SimBall {
  innings: number; over: number; ballInOver: number; legal: boolean;
  battingTeam: string; batter: string; nonStriker: string; bowler: string;
  runsBat: number; extras: number; extraType: ExtraType;
  wicket: boolean; wicketKind: string | null; dismissed: string | null; fielder: string | null;
}

type Rng = () => number;

/**
 * Deterministic-friendly ball-by-ball simulator for one match (two innings).
 * `next()` returns the next delivery, or null when the match is over.
 */
export class MatchSimulator {
  innings = 1;
  over = 0;
  legalInOver = 0;
  private wickets = 0;
  private runs = [0, 0];
  private order: string[] = [];
  private nextBatterIdx = 2;
  private striker = '';
  private nonStriker = '';
  private bowlers: string[] = [];
  private fielders: string[] = [];
  private bowler = '';
  private lastOverBowler = '';
  private bowlerOvers = new Map<string, number>();
  done = false;

  constructor(
    private teams: [string, string],
    private oversPerInnings: number,
    private rng: Rng = Math.random,
  ) {
    this.startInnings();
  }

  get battingTeam() { return this.teams[this.innings - 1]; }
  get bowlingTeam() { return this.teams[2 - this.innings]; }

  private startInnings() {
    this.over = 0; this.legalInOver = 0; this.wickets = 0;
    this.order = battingOrder(this.battingTeam);
    this.striker = this.order[0]; this.nonStriker = this.order[1]; this.nextBatterIdx = 2;
    const bowl = battingOrder(this.bowlingTeam);
    this.bowlers = bowl.slice(5); // the bottom six bowl
    this.fielders = bowl;         // all eleven field; index 4 keeps wicket
    this.bowlerOvers.clear(); this.lastOverBowler = '';
    this.pickBowler();
  }

  private pickBowler() {
    const maxOvers = Math.max(1, Math.ceil(this.oversPerInnings / 5));
    const options = this.bowlers.filter((b) => b !== this.lastOverBowler && (this.bowlerOvers.get(b) ?? 0) < maxOvers);
    const pool = options.length ? options : this.bowlers.filter((b) => b !== this.lastOverBowler);
    this.bowler = pool[Math.floor(this.rng() * pool.length)];
  }

  private outcome(): { runsBat: number; extras: number; extraType: ExtraType; wicket: boolean; wicketKind: string | null } {
    const r = this.rng();
    // rough T20 distribution
    if (r < 0.035) return { runsBat: 0, extras: 1, extraType: 'wd', wicket: false, wicketKind: null };
    if (r < 0.045) return { runsBat: this.rng() < 0.5 ? 0 : 1, extras: 1, extraType: 'nb', wicket: false, wicketKind: null };
    if (r < 0.055) return { runsBat: 0, extras: 1, extraType: this.rng() < 0.5 ? 'b' : 'lb', wicket: false, wicketKind: null };
    if (r < 0.105) {
      const kinds = ['bowled', 'caught', 'caught', 'lbw', 'run out', 'stumped'];
      return { runsBat: 0, extras: 0, extraType: null, wicket: true, wicketKind: kinds[Math.floor(this.rng() * kinds.length)] };
    }
    const s = this.rng();
    const runsBat = s < 0.33 ? 0 : s < 0.68 ? 1 : s < 0.8 ? 2 : s < 0.82 ? 3 : s < 0.94 ? 4 : 6;
    return { runsBat, extras: 0, extraType: null, wicket: false, wicketKind: null };
  }

  /** Who took the catch / stumping / run-out, from the fielding side (the keeper for stumpings). */
  private fielderFor(kind: string | null): string | null {
    if (kind === 'stumped') return this.fielders[4] ?? null;
    if (kind !== 'caught' && kind !== 'run out') return null;
    if (kind === 'caught' && this.rng() < 0.08) return this.bowler; // caught and bowled
    const pool = this.fielders.filter((f) => f !== this.bowler);
    return pool[Math.floor(this.rng() * pool.length)] ?? null;
  }

  /** Apply a delivery's outcome: runs, wickets, strike, end of over and innings. */
  private settle(b: { runsBat: number; extras: number; extraType: ExtraType; wicket: boolean }) {
    this.runs[this.innings - 1] += b.runsBat + b.extras;

    if (b.wicket) {
      this.wickets += 1;
      if (this.wickets < 10 && this.nextBatterIdx < this.order.length) this.striker = this.order[this.nextBatterIdx++];
    } else {
      const ran = b.extraType === 'b' || b.extraType === 'lb' ? b.extras : b.runsBat;
      if (ran % 2 === 1) [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
    }

    const target = this.innings === 2 ? this.runs[0] + 1 : Infinity;
    const allOut = this.wickets >= 10;
    const chased = this.runs[1] >= target;
    const overDone = this.legalInOver === 6;
    if (overDone) {
      this.bowlerOvers.set(this.bowler, (this.bowlerOvers.get(this.bowler) ?? 0) + 1);
      this.lastOverBowler = this.bowler;
      this.over += 1; this.legalInOver = 0;
      [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
      this.pickBowler();
    }
    const inningsDone = allOut || this.over >= this.oversPerInnings || chased;
    if (inningsDone) {
      if (this.innings === 1) { this.innings = 2; this.startInnings(); }
      else this.done = true;
    }
  }

  /**
   * Rebuild the simulator from stored balls (after a server restart), so the
   * live match carries on where it was instead of starting over.
   */
  resume(stored: { innings: number; legal: boolean; batter: string; nonStriker: string; bowler: string; runsBat: number; extras: number; extraType: ExtraType; wicket: boolean }[]) {
    for (const b of stored) {
      if (this.done) break;
      if (b.innings !== this.innings) continue; // defensive: skip anything out of step
      this.striker = b.batter;
      this.nonStriker = b.nonStriker;
      this.bowler = b.bowler;
      if (b.legal) this.legalInOver += 1;
      this.settle(b);
    }
    return this;
  }

  next(): SimBall | null {
    if (this.done) return null;
    const o = this.outcome();
    const legal = o.extraType !== 'wd' && o.extraType !== 'nb';
    if (legal) this.legalInOver += 1;
    const ball: SimBall = {
      innings: this.innings, over: this.over, ballInOver: this.legalInOver, legal,
      battingTeam: this.battingTeam, batter: this.striker, nonStriker: this.nonStriker, bowler: this.bowler,
      ...o, dismissed: o.wicket ? this.striker : null, fielder: this.fielderFor(o.wicketKind),
    };
    this.settle(ball);
    return ball;
  }
}
