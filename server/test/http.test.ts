import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp } from '../src/http.js';
import { SlidingWindowLimiter } from '../src/services/chat-limiter.js';
import { DataBudget } from '../src/services/data-budget.js';

const req = (ip: string, cf?: string) => ({ ip, headers: cf ? { 'cf-connecting-ip': cf } : {} }) as any;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('whose limit is it?', () => {
  it('on Render it is the visitor, not the shared proxy in front of us', () => {
    vi.stubEnv('RENDER', 'true');
    expect(clientIp(req('10.0.0.1', '203.0.113.7'))).toBe('203.0.113.7');
    expect(clientIp(req('10.0.0.1', '198.51.100.9'))).toBe('198.51.100.9');
    expect(clientIp(req('10.0.0.1', 'not an address'))).toBe('10.0.0.1');
    expect(clientIp(req('10.0.0.1'))).toBe('10.0.0.1');
  });
  it('anywhere else the header could be forged, so it is ignored', () => {
    vi.stubEnv('RENDER', '');
    expect(clientIp(req('192.0.2.1', '203.0.113.7'))).toBe('192.0.2.1');
  });
  it('an IPv6 household is one visitor, however many addresses it uses', () => {
    vi.stubEnv('RENDER', 'true');
    const a = clientIp(req('x', '2001:db8:1:2:aaaa:bbbb:cccc:1')),
      b = clientIp(req('x', '2001:db8:1:2::9'));
    expect(a).toBe('2001:db8:1:2::/64');
    expect(b).toBe(a);
    expect(clientIp(req('x', '2001:db8:1:3::9'))).not.toBe(a);
    expect(clientIp(req('::ffff:192.0.2.1'))).toBe('::ffff:192.0.2.1'); // IPv4 in IPv6 clothing
  });
});

describe('rate limit memory', () => {
  it('forgets fans who have gone quiet, so it does not grow for ever', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const l = new SlidingWindowLimiter(5, 10_000);
    for (let i = 0; i < 20_000; i++) l.check(`fan${i}`);
    vi.advanceTimersByTime(120_000);
    for (let i = 0; i < 2_000; i++) l.check('someone still here ' + (i % 3));
    expect(l.size).toBeLessThan(100);
  });
  it('tells a fan how many are left', () => {
    const l = new SlidingWindowLimiter(3, 10_000);
    expect(l.remaining('a')).toBe(3);
    l.check('a');
    expect(l.remaining('a')).toBe(2);
    l.check('a');
    l.check('a');
    expect(l.remaining('a')).toBe(0);
    expect(l.check('a')).toBeGreaterThan(0);
  });
  it('counts several at once: all of them or none, and says when there is room for that many', () => {
    const l = new SlidingWindowLimiter(20, 60_000);
    expect([l.checkMany('demo', 6, 0), l.checkMany('demo', 6, 10_000), l.checkMany('demo', 6, 20_000)]).toEqual([0, 0, 0]);
    expect(l.checkMany('demo', 6, 30_000)).toBe(30_000); // four of the first six have to go
    expect(l.checkMany('demo', 2, 30_000)).toBe(0);
    expect(l.checkMany('demo', 1, 30_000)).toBe(30_000);
    expect(l.checkMany('demo', 6, 60_000)).toBe(0);
    expect(l.checkMany('demo', 21, 200_000)).toBe(60_000);
  });
});

describe('data per address: the free host gives 5 GB a month', () => {
  const DAY = 86_400_000,
    MB = 1e6;
  it('a crowd at one venue and a load test go through, a script that never stops does not', () => {
    const d = new DataBudget(1000 * MB, 500 * MB);
    // 200 phones on one address for an evening: about 1 MB an hour each.
    let t = 0;
    for (; t < 4 * 3_600_000; t += 1000) {
      d.spend('venue', (200 * MB) / 3600, t);
      expect(d.wait('venue', t)).toBe(0);
    }
    // A script that takes 10 MB a second as long as it may, for a week.
    let taken = 0;
    for (t = 0; t < 7 * DAY; t += 1000)
      if (!d.wait('script', t)) {
        d.spend('script', 10 * MB, t);
        taken += 10 * MB;
      }
    expect(taken).toBeGreaterThan(4000 * MB);
    expect(taken).toBeLessThan(4600 * MB); // without the budget: 5 GB in under ten minutes
    expect(d.wait('venue', t)).toBe(0);
  });
  it('says how long to wait, and forgets addresses that are quiet again', () => {
    const d = new DataBudget(100 * MB, 86.4 * MB),
      t = Date.now(); // 1,000 bytes a second
    d.spend('a', 100 * MB, t);
    expect(d.wait('a', t)).toBe(1_000_000);
    expect(d.wait('b', t)).toBe(0);
    expect(d.wait('a', t + 1_500)).toBe(0);
    d.spend('c', 1000, t + 61_000);
    expect(d.size).toBe(2);
    d.spend('d', 1, t + 2 * DAY);
    expect(d.size).toBe(1);
  });
});
