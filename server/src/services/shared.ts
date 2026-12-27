/**
 * Two ways to keep a crowd from becoming a crowd of database queries.
 * There are only a few connections, and every query costs a round trip.
 */

/**
 * One answer for everybody who asks the same thing at the same moment. The first caller
 * does the work, the others wait for the same result, and it is kept for `keepMs`, then thrown
 * away: a page of old balls is megabytes, and there are as many of them as anybody cares to ask for.
 * After forget(), the next caller gets a new answer, never one whose work had already begun.
 */
export class Shared<T> {
  private kept = new Map<string, { until: number; value: Promise<T> }>();
  get size() {
    return this.kept.size;
  }
  constructor(
    private keepMs: number,
    private work: (key: string) => Promise<T>,
  ) {}

  get(key = ''): Promise<T> {
    const hit = this.kept.get(key);
    if (hit && Date.now() < hit.until) return hit.value;
    const mine = { until: Infinity, value: this.work(key) };
    this.kept.set(key, mine);
    const drop = () => {
      if (this.kept.get(key) === mine) this.kept.delete(key);
    };
    mine.value.then(() => {
      mine.until = Date.now() + this.keepMs;
      if (this.keepMs) setTimeout(drop, this.keepMs).unref();
      else drop();
    }, drop); // a failure isn't kept
    return mine.value;
  }

  /** This key, and those that go into detail about it: "demo" is also "demo 312". */
  forget(key = '') {
    for (const k of this.kept.keys()) if (k === key || k.startsWith(`${key} `)) this.kept.delete(k);
  }
}

/**
 * Work that differs per fan, in as few queries as possible. The first item goes out at once;
 * whatever arrives while it is on its way goes out together in the next one. So 500 fans
 * predicting as an over starts are two or three queries, and a fan alone never waits.
 * `run` gets the items and returns one result for each, in the same order.
 */
export function grouped<I, O>(run: (items: I[]) => Promise<O[]>, max = 1000): (item: I) => Promise<O> {
  const waiting: { item: I; done: (o: O) => void; failed: (e: unknown) => void }[] = [];
  let busy = false;
  const go = async () => {
    busy = true;
    while (waiting.length) {
      const group = waiting.splice(0, max);
      try {
        const results = await run(group.map((w) => w.item));
        group.forEach((w, i) => w.done(results[i]));
      } catch (e) {
        group.forEach((w) => w.failed(e));
      }
    }
    busy = false;
  };
  return (item) =>
    new Promise<O>((done, failed) => {
      waiting.push({ item, done, failed });
      if (!busy) void go();
    });
}
