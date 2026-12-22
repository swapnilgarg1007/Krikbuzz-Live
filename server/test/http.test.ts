import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp } from '../src/http.js';
import { SlidingWindowLimiter } from '../src/services/chat-limiter.js';

const req = (ip: string, cf?: string) => ({ ip, headers: cf ? { 'cf-connecting-ip': cf } : {} }) as any;
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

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
    const a = clientIp(req('x', '2001:db8:1:2:aaaa:bbbb:cccc:1')), b = clientIp(req('x', '2001:db8:1:2::9'));
    expect(a).toBe('2001:db8:1:2::/64'); expect(b).toBe(a);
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
    expect(l.remaining('a')).toBe(3); l.check('a'); expect(l.remaining('a')).toBe(2); l.check('a'); l.check('a'); expect(l.remaining('a')).toBe(0);
    expect(l.check('a')).toBeGreaterThan(0);
  });
});
