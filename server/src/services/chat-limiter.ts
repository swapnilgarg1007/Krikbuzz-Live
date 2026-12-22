/** Sliding-window rate limiter: at most `limit` events per `windowMs` per key. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  private lastSweep = Date.now();
  constructor(private limit: number, private windowMs: number) {}

  private live(key: string, now: number) {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length) this.hits.set(key, arr); else this.hits.delete(key);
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

  /** How many more are allowed right now. */
  remaining(key: string, now = Date.now()) { return Math.max(0, this.limit - this.live(key, now).length); }

  /** Take back the last recorded hit. */
  undo(key: string) { const arr = this.hits.get(key); arr?.pop(); if (!arr?.length) this.hits.delete(key); }
  forget(key: string) { this.hits.delete(key); }

  get size() { return this.hits.size; }

  /** Drop keys nobody has used lately, so the map can't grow for ever. */
  private sweep(now: number) {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const key of [...this.hits.keys()]) this.live(key, now);
  }
}
