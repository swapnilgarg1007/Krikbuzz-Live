import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp } from '../src/http.js';
import { SlidingWindowLimiter } from '../src/services/chat-limiter.js';
import { DataBudget } from '../src/services/data-budget.js';
import { MonthMeter, bytesSent, month, thrifty } from '../src/services/traffic.js';
import { wantsAi } from '../src/ai/commentary.js';
import { config } from '../src/config.js';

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

describe('data for the whole site: the month has to last', () => {
  const MB = 1e6,
    ALLOWANCE = 4500 * MB;
  /** The database: one total a month, for all servers. */
  const shared = () => {
    const totals: Record<string, number> = {};
    return { totals, add: async (m: string, bytes: number, first: number) => (totals[m] = (totals[m] ?? first) + bytes) };
  };
  const server = (db: ReturnType<typeof shared>) => {
    let sent = 0;
    const meter = new MonthMeter(ALLOWANCE, () => sent, db.add);
    return { meter, send: (bytes: number) => (sent += bytes) };
  };
  const at = (day: number, hour = 0) => Date.UTC(2027, 0, day, hour); // January: 31 days

  it('reads what the network cards have sent, and not what stayed on this machine', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kb-')), 'dev');
    fs.writeFileSync(
      file,
      `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 8599100   19940    0    0    0     0          0         0  8599100   19940    0    0    0     0       0          0
  eth0: 8016285    2424    0    0    0     0          0         0  2295212    2627    0    0    0     0       0          0
  eth1:     100       1    0    0    0     0          0         0     1000       1    0    0    0     0       0          0
`,
    );
    expect(bytesSent(file)).toBe(2_296_212);
    expect(bytesSent('/no/such/file')).toBeNull(); // a Mac or Windows laptop: nothing to save there
  });
  it('an ordinary month is never thrifty', async () => {
    const db = shared(),
      s = server(db);
    await s.meter.save(at(1));
    for (let day = 1; day <= 31; day++)
      for (let hour = 0; hour < 24; hour++) {
        s.send(4 * MB); // 3 GB a month
        if (day === 3 && hour < 8) s.send(80 * MB); // and one heavy day
        await s.meter.save(at(day, hour));
        expect(s.meter.share, `day ${day}`).toBe(1);
      }
    expect(db.totals['2027-01']).toBe((31 * 24 * 4 + 8 * 80) * MB);
  });
  it('visitors who take all they can get never use up the 5 GB, nor lock everybody else out', async () => {
    const db = shared(),
      s = server(db),
      d = new DataBudget(300 * MB, 100 * MB, s.meter);
    await s.meter.save(at(1));
    let ordinary = 0;
    for (let min = 0; min < 31 * 1440; min++) {
      const now = at(1) + min * 60_000;
      s.send(0.023 * MB); // the server's own work: 1 GB a month
      // Day and night, as fast as they may: the longest answer (5,000 balls) is under 3 MB.
      for (let who = 0; who < 25; who++)
        if (!d.wait(`greedy ${who}`, now)) {
          d.spend(`greedy ${who}`, 3 * MB, now);
          s.send(3 * MB);
        }
      if (min % 1440 === 720) {
        // Somebody new opens the page and watches for an hour, every day.
        d.spend(`new ${min}`, 2 * MB, now);
        s.send(2 * MB);
        if (!d.wait(`new ${min}`, now)) ordinary++;
      }
      if (min % 5) s.meter.look(now);
      else await s.meter.save(now);
    }
    expect(db.totals['2027-01']).toBeLessThan(5000 * MB); // without this: 25 x (300 + 30 x 100) = 82 GB
    expect(db.totals['2027-01']).toBeGreaterThan(4500 * MB);
    expect(ordinary).toBe(31);
  });
  it('goes on counting after a restart, with two servers, and when the database was away', async () => {
    const db = shared(),
      a = server(db);
    await a.meter.save(at(1));
    a.send(700 * MB);
    await a.meter.save(at(1, 1));
    const b = server(db); // a deploy: for a minute there are two
    await b.meter.save(at(1, 1));
    expect(b.meter.report(at(1, 1)).sent).toBe(700 * MB);
    b.send(100 * MB);
    a.send(50 * MB);
    const add = db.add;
    db.add = async () => {
      throw new Error('the database is restarting');
    };
    const c = new MonthMeter(
      ALLOWANCE,
      () => 0,
      (...x) => db.add(...x),
    );
    await expect(c.save(at(1, 2))).rejects.toThrow('restarting');
    db.add = add;
    await a.meter.save(at(1, 2));
    await b.meter.save(at(1, 2));
    expect(db.totals['2027-01']).toBe(850 * MB);
    // A failed save loses nothing: the next one has it.
    let fail = true,
      sent = 0;
    const e = new MonthMeter(
      ALLOWANCE,
      () => sent,
      async (...x) => {
        if (fail) throw new Error('away');
        return add(...x);
      },
    );
    sent = 30 * MB;
    await expect(e.save(at(1, 3))).rejects.toThrow('away');
    fail = false;
    await e.save(at(1, 3));
    expect(db.totals['2027-01']).toBe(880 * MB);
  });
  it('a new month begins at nothing, and one first seen half way through at the even pace', async () => {
    const db = shared(),
      s = server(db);
    await s.meter.save(at(16, 12));
    expect(s.meter.report(at(16, 12)).sent / MB).toBeCloseTo(1800, 0); // half of 80% of 4,500
    expect(s.meter.share).toBe(1);
    s.send(1100 * MB);
    s.meter.look(at(16, 12)); // between two saves too
    expect(s.meter.share).toBeCloseTo(1 - 200 / 450, 2);
    s.send(1000 * MB);
    await s.meter.save(at(16, 13));
    expect(s.meter.share).toBe(0.02);
    s.meter.look(Date.UTC(2027, 1, 1)); // the first moment of February
    expect(s.meter.share).toBe(1);
    s.send(5 * MB);
    await s.meter.save(Date.UTC(2027, 1, 1, 0, 1));
    expect(db.totals['2027-02'] / MB).toBeCloseTo(5, 0);
    expect(db.totals['2027-01'] / MB).toBeCloseTo(3900, 0);
  });
  it('no limit where the host sets none', () => {
    const m = new MonthMeter(0, () => 1e15);
    m.look(at(5));
    expect(m.share).toBe(1);
  });
  it('the AI writes lines for the big moments only, and then none', () => {
    const was = config.commentaryAi;
    config.commentaryAi = 'all';
    const dot = { matchId: 'demo', runsBat: 0, wicket: false } as any,
      six = { matchId: 'demo', runsBat: 6, wicket: false } as any;
    try {
      const seen = [1, 0.7, 0.4, 0.02].map((share) => {
        month.share = share;
        return [thrifty(), wantsAi(dot, true), wantsAi(six, true)];
      });
      expect(seen.map(([t]) => t)).toEqual([null, null, 'yes', 'very']);
      expect(seen[2].slice(1)).toEqual([false, true]);
      expect(seen[3].slice(1)).toEqual([false, false]);
    } finally {
      month.share = 1;
      config.commentaryAi = was;
    }
  });
});
