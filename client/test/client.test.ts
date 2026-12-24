import { describe, it, expect } from 'vitest';
import { SeqTracker, backoffMs, downStatus, shouldRest, socketUrl } from '../src/useMatchSocket';
import { alertHash, parseHash } from '../src/hooks/useRoute';
import { spoken } from '../src/speech';
import { ballLabel, dayLabel, rate, teamInitials } from '../src/utils/cricket';
import { howOut } from '../../server/src/cricket/types';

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

describe('the badge while the socket is down', () => {
  const at = (p: Partial<Parameters<typeof downStatus>[0]>) => downStatus({ online: true, quietMs: 900, updated: true, attempt: 3, ...p });
  it('stays Live through every retry while updates arrive once a second', () => {
    for (let attempt = 0; attempt < 50; attempt++) expect(at({ attempt })).toBe('polling');
  });
  it('says so once updates stop: reconnecting, then offline', () => {
    expect(at({ quietMs: 5_900 })).toBe('polling');
    expect(at({ quietMs: 6_100 })).toBe('reconnecting');
    expect(at({ quietMs: 15_100 })).toBe('offline');
    expect(at({ online: false, quietMs: 0 })).toBe('offline');
  });
  it('is only connecting until something has arrived', () => {
    expect(at({ updated: false, attempt: 0 })).toBe('connecting');
    expect(at({ updated: false, attempt: 1 })).toBe('reconnecting');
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

describe('the chat\'s day headings', () => {
  const now = new Date(2026, 11, 23, 0, 10); // ten past midnight
  const at = (...a: [number, number, number, number?, number?]) => dayLabel(new Date(...a).toISOString(), now);
  it('go by the calendar day, not by 24 hours', () => {
    expect(at(2026, 11, 23, 0, 5)).toBe('Today');
    expect(at(2026, 11, 22, 23, 59)).toBe('Yesterday');
    expect(at(2026, 11, 22, 0, 1)).toBe('Yesterday');
    expect(at(2026, 11, 21, 23, 59)).toBe('Mon 21 Dec');
    expect(at(2025, 11, 31)).toBe('Wed 31 Dec 2025');
  });
  it('a clock that is a little behind still says Today, and nonsense says nothing', () => {
    expect(at(2026, 11, 24, 0, 1)).toBe('Today');
    expect(dayLabel(undefined, now)).toBe(''); expect(dayLabel('soon', now)).toBe('');
  });
});

describe('page addresses', () => {
  it('open the page they name, also under its everyday name', () => {
    const tab = (h: string) => (parseHash(h) as any).tab;
    expect(['predict', 'predictions', 'leaderboard', 'ask', 'chat', 'scorecard'].map((t) => tab(`#/match/demo/${t}`))).toEqual(['predict', 'predict', 'leaderboard', 'ask', 'chat', 'scorecard']);
    expect(['', 'nope', 'constructor', '__proto__'].map((t) => tab(`#/match/demo/${t}`))).toEqual(Array(4).fill('live'));
    expect(parseHash('#/')).toEqual({ view: 'home' });
  });
});

describe('rates', () => {
  it('always have two decimals', () => expect([100, 94.12, 5.4, 0, null].map(rate)).toEqual(['100.00', '94.12', '5.40', '0.00', '0.00']));
});

it('initials are letters, whole ones', () => {
  expect(['Swapnil Garg', 'Admin (fan)', '🔥 Raj Kumar', 'king_kohli_18', 'x', 'Mumbai Mavericks', "O'Brien", '🔥', ''].map(teamInitials)).toEqual(['SG', 'AD', 'RK', 'KK', 'X', 'MM', 'OB', 'KB', 'KB']);
});

describe('a tab nobody looks at', () => {
  const MIN = 60_000;
  it('rests after five minutes in the background, or an hour without a touch', () => {
    expect(shouldRest({ hiddenMs: 0, untouchedMs: 59 * MIN })).toBe(false); expect(shouldRest({ hiddenMs: 4 * MIN, untouchedMs: 4 * MIN })).toBe(false);
    expect(shouldRest({ hiddenMs: 5 * MIN, untouchedMs: 5 * MIN })).toBe(true); expect(shouldRest({ hiddenMs: 0, untouchedMs: 60 * MIN })).toBe(true);
  });
});

describe('answers read aloud', () => {
  const at = { bowler: 'Naveen Subramanian', fielder: 'Harish Babu' };
  it('says how somebody was out in words, for every way of getting out', () => {
    const said = (wicketKind: string, fielder: string | null = at.fielder) => spoken(`The top scorer is Arjun Mehta, 34 off 23 balls (2 fours), ${howOut({ wicketKind, bowler: at.bowler, fielder })}.`).split('(2 fours), ')[1];
    expect(said('caught')).toBe('caught Harish Babu, bowled Naveen Subramanian.');
    expect(said('caught', at.bowler)).toBe('caught and bowled Naveen Subramanian.');
    expect(said('stumped')).toBe('stumped Harish Babu, bowled Naveen Subramanian.');
    expect(said('lbw')).toBe('l b w, bowled Naveen Subramanian.');
    expect(said('bowled')).toBe('bowled Naveen Subramanian.');
    expect(said('run out')).toBe('run out (Harish Babu).');
  });
  it('reads a score as people say it, and leaves the rest alone', () => {
    expect(spoken('Mumbai Mavericks are 83/2 after 9.4 overs.')).toBe('Mumbai Mavericks are 83 for 2 after 9.4 overs.');
    expect(spoken('Karthik Iyer 31* (17)')).toBe('Karthik Iyer 31, not out (17)');
    expect(spoken('Over 6 brought 12 runs: 4, 1, 0, 6, 1, 0.')).toBe('Over 6 brought 12 runs: 4, 1, 0, 6, 1, 0.');
  });
});

describe('a click on a wicket alert', () => {
  const alert = '/#/match/demo/live';
  it('takes a tab on another page to the match', () => {
    expect(['', '#/', '#/match/other/live', '#/match/m_1/chat'].map((h) => alertHash(h, alert))).toEqual(Array(4).fill('#/match/demo/live'));
  });
  it('leaves a tab that shows the match where it is', () => {
    expect(['#/match/demo/live', '#/match/demo/chat', '#/match/demo'].map((h) => alertHash(h, alert))).toEqual([null, null, null]);
  });
  it('goes nowhere for an address that is not a match', () => {
    expect(['/', '', 'https://elsewhere.example/'].map((u) => alertHash('#/', u))).toEqual([null, null, null]);
  });
});
