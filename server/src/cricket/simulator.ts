import { runsRun, type ExtraType } from './types.js';

import { battingOrder } from './squads.js';
export { SQUADS } from './squads.js';

export interface SimBall {
  innings: number;
  over: number;
  ballInOver: number;
  legal: boolean;
  battingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  wicket: boolean;
  wicketKind: string | null;
  dismissed: string | null;
  fielder: string | null;
}

type Rng = () => number;
/** What a delivery brings. `other`: the batter at the bowler's end is the one who is out. */
type Outcome = Pick<SimBall, 'runsBat' | 'extras' | 'extraType' | 'wicket' | 'wicketKind'> & { other?: boolean };
const NOTHING: Outcome = { runsBat: 0, extras: 0, extraType: null, wicket: false, wicketKind: null };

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
  /** After a no-ball, until the next legal ball: the batter can only be run out. */
  private freeHit = false;
  done = false;

  constructor(
    private teams: [string, string],
    private oversPerInnings: number,
    private rng: Rng = Math.random,
  ) {
    this.startInnings();
  }

  get battingTeam() {
    return this.teams[this.innings - 1];
  }
  get bowlingTeam() {
    return this.teams[2 - this.innings];
  }

  private startInnings() {
    this.over = 0;
    this.legalInOver = 0;
    this.wickets = 0;
    this.freeHit = false;
    this.order = battingOrder(this.battingTeam);
    this.striker = this.order[0];
    this.nonStriker = this.order[1];
    this.nextBatterIdx = 2;
    const bowl = battingOrder(this.bowlingTeam);
    this.bowlers = bowl.slice(5); // the bottom six bowl
    this.fielders = bowl; // all eleven field; index 4 keeps wicket
    this.bowlerOvers.clear();
    this.lastOverBowler = '';
    this.pickBowler();
  }

  private pickBowler() {
    const maxOvers = Math.max(1, Math.ceil(this.oversPerInnings / 5));
    const options = this.bowlers.filter((b) => b !== this.lastOverBowler && (this.bowlerOvers.get(b) ?? 0) < maxOvers);
    const pool = options.length ? options : this.bowlers.filter((b) => b !== this.lastOverBowler);
    this.bowler = pool[Math.floor(this.rng() * pool.length)];
  }

  /** One of these, each as often as its number says: pick([1, 90], [2, 10]) is 2 one time in ten. */
  private pick<T>(...from: [T, number][]): T {
    let r = this.rng() * from.reduce((n, [, often]) => n + often, 0);
    for (const [what, often] of from) if ((r -= often) < 0) return what;
    return from[0][0];
  }

  /** Roughly as often as in a T20 match. The rare ones (a stumping off a wide, a run out off a no-ball) come up every few hours. */
  private outcome(): Outcome {
    const r = this.rng();
    if (r < 0.035) {
      if (!this.freeHit && this.rng() < 0.015) return { ...NOTHING, extras: 1, extraType: 'wd', wicket: true, wicketKind: 'stumped' };
      return { ...NOTHING, extras: this.pick([1, 93], [2, 3], [5, 4]), extraType: 'wd' }; // two: they ran one. Five: it went to the rope
    }
    if (r < 0.045) {
      if (this.rng() < 0.02) return { ...this.runOut(), extras: 1, extraType: 'nb' };
      return { ...NOTHING, runsBat: this.pick([0, 45], [1, 30], [2, 6], [4, 12], [6, 7]), extras: 1, extraType: 'nb' };
    }
    if (r < 0.055) return { ...NOTHING, extras: this.pick([1, 74], [2, 12], [4, 14]), extraType: this.rng() < 0.5 ? 'b' : 'lb' };
    if (r < 0.105) {
      const kinds = ['bowled', 'caught', 'caught', 'lbw', 'run out', 'stumped'];
      const wicketKind = kinds[Math.floor(this.rng() * kinds.length)];
      if (wicketKind === 'run out') return this.runOut();
      if (!this.freeHit) return { ...NOTHING, wicket: true, wicketKind };
    }
    return { ...NOTHING, runsBat: this.pick([0, 33], [1, 35], [2, 12], [3, 2], [4, 12], [6, 6]) };
  }

  /** Either batter, on the first run or on the second. A run that was completed counts. */
  private runOut(): Outcome {
    return { ...NOTHING, runsBat: this.rng() < 0.35 ? 1 : 0, wicket: true, wicketKind: 'run out', other: this.rng() < 0.35 };
  }

  /** The match is over with the winning run: no second one is run after it, and nobody is out any more. A four still counts as four. */
  private untilWon(o: Outcome): Outcome {
    const need = this.innings === 2 ? this.runs[0] + 1 - this.runs[1] : Infinity,
      total = o.runsBat + o.extras;
    if (total < need) return o;
    const won = { ...o, wicket: false, wicketKind: null, other: false };
    if (need === 1 && (o.extraType === 'wd' || o.extraType === 'nb')) return { ...won, runsBat: 0, extras: 1 }; // the call wins it
    if (o.runsBat > 0) return o.runsBat < 4 ? { ...won, runsBat: o.runsBat - (total - need) } : won;
    return o.extras < 4 ? { ...won, extras: need } : won;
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
  private settle(b: Pick<SimBall, 'batter' | 'runsBat' | 'extras' | 'extraType' | 'wicket' | 'dismissed'>) {
    this.runs[this.innings - 1] += b.runsBat + b.extras;
    this.freeHit = b.extraType === 'nb' || (b.extraType === 'wd' && this.freeHit); // a wide doesn't use it up

    if (runsRun(b) % 2 === 1) [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
    if (b.wicket) {
      this.wickets += 1;
      // The next one in takes the place of the one who is out.
      const next = this.wickets < 10 ? this.order[this.nextBatterIdx] : undefined;
      if (next) {
        this.nextBatterIdx += 1;
        if (this.nonStriker === (b.dismissed ?? b.batter)) this.nonStriker = next;
        else this.striker = next;
      }
    }

    const target = this.innings === 2 ? this.runs[0] + 1 : Infinity;
    const allOut = this.wickets >= 10;
    const chased = this.runs[1] >= target;
    const overDone = this.legalInOver === 6;
    if (overDone) {
      this.bowlerOvers.set(this.bowler, (this.bowlerOvers.get(this.bowler) ?? 0) + 1);
      this.lastOverBowler = this.bowler;
      this.over += 1;
      this.legalInOver = 0;
      [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
      this.pickBowler();
    }
    const inningsDone = allOut || this.over >= this.oversPerInnings || chased;
    if (inningsDone) {
      if (this.innings === 1) {
        this.innings = 2;
        this.startInnings();
      } else this.done = true;
    }
  }

  /**
   * Rebuild the simulator from stored balls (after a server restart), so the
   * live match carries on where it was instead of starting over.
   */
  resume(
    stored: {
      innings: number;
      legal: boolean;
      batter: string;
      nonStriker: string;
      bowler: string;
      runsBat: number;
      extras: number;
      extraType: ExtraType;
      wicket: boolean;
      dismissed: string | null;
    }[],
  ) {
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
    const { other, ...o } = this.untilWon(this.outcome());
    const legal = o.extraType !== 'wd' && o.extraType !== 'nb';
    if (legal) this.legalInOver += 1;
    const ball: SimBall = {
      innings: this.innings,
      over: this.over,
      ballInOver: this.legalInOver,
      legal,
      battingTeam: this.battingTeam,
      batter: this.striker,
      nonStriker: this.nonStriker,
      bowler: this.bowler,
      ...o,
      dismissed: o.wicket ? (other ? this.nonStriker : this.striker) : null,
      fielder: this.fielderFor(o.wicketKind),
    };
    this.settle(ball);
    return ball;
  }
}
