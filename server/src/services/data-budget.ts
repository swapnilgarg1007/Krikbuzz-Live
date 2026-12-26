import { config } from '../config.js';

const DAY = 24 * 60 * 60_000;
/** An address that has used everything up may ask again once it has this much. */
const ENOUGH = 1_000_000;

/**
 * How much each address may be sent. The free host gives this site 5 GB a month and stops it
 * when they are gone, and counting requests doesn't protect that: one script that asks for the
 * longest answer over and over, or holds hundreds of sockets open, could use them up. So every
 * byte counts, whichever way it goes out: pages, answers, replays and live balls.
 *
 * An address starts with `burst` bytes and gets them back at `perDay`. That lets a load test or
 * a crowd at one venue through, while one address alone needs nine days to use up a month.
 */
export class DataBudget {
  private accounts = new Map<string, { left: number; at: number }>();
  private lastSweep = Date.now();
  constructor(
    private burst: number,
    private perDay: number,
  ) {}

  private left(a: { left: number; at: number }, now: number) {
    return Math.min(this.burst, a.left + ((now - a.at) / DAY) * this.perDay);
  }

  /** This much has been sent to that address. */
  spend(address: string, bytes: number, now = Date.now()) {
    if (now - this.lastSweep > 60_000) {
      this.lastSweep = now;
      for (const [k, a] of this.accounts) if (this.left(a, now) >= this.burst) this.accounts.delete(k);
    }
    const a = this.accounts.get(address) ?? { left: this.burst, at: now };
    this.accounts.set(address, { left: this.left(a, now) - bytes, at: now });
  }

  /** ms until it may be sent something again, 0 if it may now. */
  wait(address: string, now = Date.now()): number {
    const a = this.accounts.get(address);
    if (!a) return 0;
    const left = this.left(a, now);
    return left > 0 ? 0 : Math.ceil(((ENOUGH - left) / this.perDay) * DAY);
  }
  get size() {
    return this.accounts.size;
  }
}

/** What this server has sent to each address, over HTTP (http.ts) and over sockets (hub.ts). */
export const data = new DataBudget(config.dataPerAddress, config.dataPerAddressADay);
