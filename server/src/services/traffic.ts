import fs from 'node:fs';
import { config } from '../config.js';
import { q } from '../db.js';

/**
 * The free host gives this site 5 GB of traffic a month, and stops it for the rest of the month when
 * they are gone. data-budget.ts keeps one visitor from using them up. This keeps all of them
 * together, and the server's own work, from it.
 *
 * - Everything that leaves this machine counts: pages, live balls, what goes to Postgres and to the
 *   AI. Linux keeps that count itself, for each network card, so nothing is forgotten.
 * - The month's total is in the database: a server only lives until the next deploy, and for a
 *   minute there are two of them. Each adds what it has sent since the last time.
 * - The total is held against an even pace: a fifth of the month's data in hand, the rest spread
 *   over its days. A site that gets ahead of that becomes thrifty instead of going dark: each
 *   address may be sent less (`share`), and the AI writes lines for the big moments only.
 */

/** Bytes sent over the network cards since this machine started; null where there is no such count (not Linux). */
export function bytesSent(file = '/proc/net/dev'): number | null {
  try {
    const cards = fs.readFileSync(file, 'utf8').split('\n').slice(2);
    return cards
      .map((line) => line.trim().split(/[:\s]+/))
      .reduce((sum, [card, ...n]) => sum + (card && card !== 'lo' ? Number(n[8]) : 0), 0);
  } catch {
    return null;
  }
}

/** Adds to a month's total, for all servers at once, and says what it is. `first` is where a month that nobody has counted yet begins. */
async function store(month: string, bytes: number, first: number): Promise<number> {
  const r = await q(
    `INSERT INTO settings (key, value) VALUES ($1, ($2::numeric + $3::numeric)::text)
     ON CONFLICT (key) DO UPDATE SET value = (settings.value::numeric + $2::numeric)::text RETURNING value`,
    [`sent ${month}`, Math.round(bytes), Math.round(first)],
  );
  return Number(r.rows[0].value);
}

/** The least an address is still given: a visitor can go on watching for hours with it. */
const LEAST = 0.02;
const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7);

export class MonthMeter {
  /** 1 while the month is on course; less the further it is ahead, down to a fiftieth when that is a tenth of the month's data. */
  share = 1;
  private month = '';
  private total = 0; // of all servers, when we last wrote to the database
  private counted: number; // our own count at that moment
  private ticks = 0;
  private lookedAt = 0;

  /** `allowance`: bytes a month, 0 for no limit. */
  constructor(
    private allowance: number,
    private sent: () => number,
    private add: typeof store = store,
  ) {
    this.counted = sent();
  }

  /** What an even pace would have used by now. */
  private even(now: number) {
    const d = new Date(now),
      [from, to] = [0, 1].map((m) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m));
    return (this.allowance * 0.8 * (now - from)) / (to - from);
  }

  /** The clock by which addresses get their data back, in ms. It slows down with the share: an hour in which data was short gives little, also later. */
  clock(now = Date.now()) {
    return this.ticks + (now - this.lookedAt) * this.share;
  }

  /** Works out the share again. Cheap, so it can be done every few seconds. */
  look(now = Date.now()) {
    this.ticks = this.clock(now);
    this.lookedAt = now;
    const used = (this.month === monthOf(now) ? this.total : 0) + this.sent() - this.counted,
      ahead = used - (this.even(now) + this.allowance * 0.2);
    this.share = this.allowance ? Math.min(1, Math.max(LEAST, 1 - ahead / (this.allowance * 0.1))) : 1;
    return used;
  }

  /** Adds what this server has sent since the last time. If the database is away, the next time has it. */
  async save(now = Date.now()) {
    const count = this.sent(),
      month = monthOf(now);
    // First seen in the middle of a month: what was sent before isn't known, so say it was the even pace.
    this.total = await this.add(month, count - this.counted, this.even(now));
    this.month = month;
    this.counted = count;
    this.look(now);
  }

  /** For the admin page. */
  report(now = Date.now()) {
    return { month: monthOf(now), sent: this.look(now), allowance: this.allowance, share: this.share };
  }
}

export const month = new MonthMeter(config.trafficAMonth, () => bytesSent() ?? 0);

/** A month that is tight: the AI's line for every ball is the first thing to save on, because it costs more than all fans together. */
export const thrifty = () => (month.share <= LEAST ? 'very' : month.share < 0.5 ? 'yes' : null);

export async function startMeter() {
  if (!config.trafficAMonth) return;
  const save = () => month.save().catch((e) => console.warn('[traffic] not saved, trying again later:', e.message));
  await save();
  setInterval(() => month.look(), 10_000).unref();
  setInterval(save, 5 * 60_000).unref();
}
