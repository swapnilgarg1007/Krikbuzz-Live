import { describe, it, expect } from 'vitest';
import { isNewBall, backoffMs, socketUrl } from '../src/useMatchSocket';
import { ballLabel } from '../src/App';

describe('socket helpers', () => {
  it('accepts only newer balls (dedupe + order)', () => {
    expect(isNewBall(null, 1)).toBe(true);
    expect(isNewBall(5, 6)).toBe(true);
    expect(isNewBall(5, 5)).toBe(false);
    expect(isNewBall(5, 3)).toBe(false);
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
