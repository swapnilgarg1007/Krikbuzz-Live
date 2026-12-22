import { describe, it, expect } from 'vitest';
import { SeqTracker, backoffMs, socketUrl } from '../src/useMatchSocket';
import { ballLabel } from '../src/utils/cricket';

describe('socket helpers', () => {
  it('accepts each ball once', () => {
    const t = new SeqTracker(5);
    expect([6, 6, 5, 3, 7].map((s) => t.accept(s))).toEqual([true, false, false, false, true]);
    expect(t.last).toBe(7);
  });
  it('keeps asking from the first missing ball, however far ahead the match is', () => {
    const t = new SeqTracker(10);
    expect(t.accept(13)).toBe(true);
    expect(t).toMatchObject({ last: 10, hasGap: true, newest: 13 }); // `since` stays at 10
    expect(t.accept(12)).toBe(true);
    expect(t.accept(11)).toBe(true);
    expect(t).toMatchObject({ last: 13, hasGap: false });
  });
  it('a full reply from the server closes a gap that can never be filled (pruned balls)', () => {
    const t = new SeqTracker(10);
    t.accept(500);
    t.completeTo(500);
    expect(t).toMatchObject({ last: 500, hasGap: false });
  });
  it('loses nothing when replies arrive late and out of order', () => {
    for (let run = 0; run < 200; run++) {
      const t = new SeqTracker(0); const got = new Set<number>(); let server = 0;
      const inFlight: { since: number; upTo: number }[] = [];
      for (let step = 0; step < 120; step++) {
        server += 1;
        if (Math.random() < 0.6) inFlight.push({ since: t.last, upTo: server });
        if (Math.random() < 0.3) { if (t.accept(server)) got.add(server); }   // a stray socket ball
        if (inFlight.length && Math.random() < 0.5) {
          const [r] = inFlight.splice(Math.floor(Math.random() * inFlight.length), 1);
          for (let s = r.since + 1; s <= r.upTo; s++) if (t.accept(s)) { expect(got.has(s)).toBe(false); got.add(s); }
          t.completeTo(r.upTo);
        }
      }
      for (let s = t.last + 1; s <= server; s++) if (t.accept(s)) got.add(s); // final poll
      expect(got.size).toBe(server);
    }
  });
  it('backs off exponentially, capped at 15 s', () => {
    expect(backoffMs(0)).toBe(1000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(10)).toBe(15_000);
  });
  it('reconnects with since', () => {
    expect(socketUrl('wss', 'kb.app', 'demo', 42)).toBe('wss://kb.app/ws?matchId=demo&since=42');
  });
});

describe('ball labels', () => {
  const b = (p: any) => ({ runsBat: 0, extras: 0, extraType: null, wicket: false, ...p });
  it('labels deliveries like a scorer', () => {
    expect(ballLabel(b({ runsBat: 4 }))).toBe('4');
    expect(ballLabel(b({ wicket: true }))).toBe('W');
    expect(ballLabel(b({ extraType: 'wd', extras: 1 }))).toBe('1wd');
    expect(ballLabel(b({ extraType: 'nb', extras: 1, runsBat: 2 }))).toBe('2+nb');
    expect(ballLabel(b({ extraType: 'lb', extras: 2 }))).toBe('2lb');
  });
});
