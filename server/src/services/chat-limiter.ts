/** Sliding-window rate limiter: at most `limit` events per `windowMs` per key. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number) {}
  /** Returns ms to wait if limited, or 0 if allowed (and records the hit). */
  check(key: string, now = Date.now()): number {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) { this.hits.set(key, arr); return this.windowMs - (now - arr[0]); }
    arr.push(now);
    this.hits.set(key, arr);
    return 0;
  }
}

