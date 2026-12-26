/** Sliding-window rate limiter: at most `limit` events per `windowMs` per key. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  private lastSweep = Date.now();
  constructor(
    private limit: number,
    private windowMs: number,
  ) {}

  private live(key: string, now: number) {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length) this.hits.set(key, arr);
    else this.hits.delete(key);
    return arr;
  }

  /** ms to wait if the key is at its limit, else 0. Doesn't record anything. */
  wait(key: string, now = Date.now()): number {
    const arr = this.live(key, now);
    return arr.length >= this.limit ? this.windowMs - (now - arr[0]) : 0;
  }

  /** Returns ms to wait if limited, or 0 if allowed (and records the hit). */
  check(key: string, now = Date.now()): number {
    this.sweep(now);
    const wait = this.wait(key, now);
    if (!wait) this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
    return wait;
  }

  /** The same for `n` hits together: all of them, or none. */
  checkMany(key: string, n: number, now = Date.now()): number {
    this.sweep(now);
    const arr = this.live(key, now),
      over = arr.length + n - this.limit;
    if (over > 0) return n > this.limit ? this.windowMs : this.windowMs - (now - arr[over - 1]);
    this.hits.set(key, [...arr, ...Array<number>(n).fill(now)]);
    return 0;
  }

  /** How many more are allowed right now. */
  remaining(key: string, now = Date.now()) {
    return Math.max(0, this.limit - this.live(key, now).length);
  }

  /** Take back the last recorded hit. */
  undo(key: string) {
    const arr = this.hits.get(key);
    arr?.pop();
    if (!arr?.length) this.hits.delete(key);
  }
  forget(key: string) {
    this.hits.delete(key);
  }

  get size() {
    return this.hits.size;
  }

  /** Drop keys nobody has used lately, so the map can't grow for ever. */
  private sweep(now: number) {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const key of [...this.hits.keys()]) this.live(key, now);
  }
}

/**
 * So many a second on average, with bursts of a few seconds' worth. A crowd that arrives
 * together (a venue opening the page at the toss) is a burst; a script that never stops isn't.
 */
export class RateLimiter {
  private keys = new Map<string, { left: number; at: number }>();
  private lastSweep = Date.now();
  constructor(
    private perSecond: number,
    private burst: number,
  ) {}

  /** ms to wait if this key has used up its burst, or 0 if allowed (and counted). */
  check(key: string, now = Date.now()): number {
    if (now - this.lastSweep > 10_000) {
      this.lastSweep = now;
      for (const [k, v] of this.keys) if (this.now(v, now) >= this.burst) this.keys.delete(k);
    }
    const k = this.keys.get(key) ?? { left: this.burst, at: now };
    const left = this.now(k, now),
      allowed = left >= 1;
    this.keys.set(key, { left: allowed ? left - 1 : left, at: now });
    return allowed ? 0 : Math.ceil(((1 - left) * 1000) / this.perSecond);
  }
  private now(k: { left: number; at: number }, now: number) {
    return Math.min(this.burst, k.left + ((now - k.at) * this.perSecond) / 1000);
  }
  get size() {
    return this.keys.size;
  }
}
