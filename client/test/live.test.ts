import { describe, expect, it } from 'vitest';
import { addBalls, addLine, addMessages, KEEP_BALLS, missedText, stateFromBalls } from '../src/live';
import { refusal, stillUnsent } from '../src/hooks/useChatBox';
import { examples, suggestions } from '../src/components/ai/questions';
import { ballsUntilLock, lastOutcome, settle, type Prediction } from '../src/hooks/usePredictions';
import { answerFromData, isRefusal } from '../../server/src/ai/ask';
import { buildMatchState, type Ball, type MatchState } from '../src/cricket';
import { MatchSimulator } from '../../server/src/cricket/simulator';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
function rng(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}
/** Several matches in a row, as the demo plays them: seq never restarts, and the other side bats first in every second one. */
function season(matches: number, seed = 5) {
  const all: Ball[] = [];
  for (let cycle = 1; cycle <= matches; cycle++) {
    const sides: [string, string] = cycle % 2 ? TEAMS : [TEAMS[1], TEAMS[0]];
    const sim = new MatchSimulator(sides, 10, rng(seed + cycle * 97));
    let b;
    while ((b = sim.next())) all.push({ matchId: 'demo', seq: all.length + 1, cycle, ...b } as Ball);
  }
  return all;
}
/** What the server would answer after `seq` balls. */
const serverAt = (all: Ball[], seq: number): MatchState => {
  const cycle = all[seq - 1].cycle;
  return buildMatchState(
    'demo',
    cycle,
    TEAMS,
    10,
    all.filter((b) => b.cycle === cycle && b.seq <= seq),
    seq,
  );
};
const withScore = (all: Ball[], seq: number): Ball => {
  const c = serverAt(all, seq).innings.at(-1)!;
  return { ...all[seq - 1], score: { innings: c.innings, runs: c.runs, wickets: c.wickets, overs: c.overs, runRate: c.runRate } };
};

describe('the score, worked out in the browser', () => {
  const all = season(3);
  it('is exactly what the server says after every ball, across three matches', () => {
    const start = 40,
      opened = serverAt(all, start);
    let mine = all.filter((b) => b.cycle === opened.cycle && b.seq <= start);
    for (let seq = start + 1; seq <= all.length; seq++) {
      mine = addBalls(mine, [withScore(all, seq)]);
      const s = stateFromBalls(opened, mine)!;
      expect(s, `after ball ${seq}`).toEqual(serverAt(all, seq));
      expect(s.teams[0], 'who bats first stands first').toBe(s.innings[0].battingTeam);
    }
  });
  it('is not guessed while a ball is missing, and right again once it arrives', () => {
    const opened = serverAt(all, 40),
      have = all.slice(0, 40);
    const gap = addBalls(have, [withScore(all, 42)]);
    expect(stateFromBalls(opened, gap)).toBeNull();
    expect(stateFromBalls(opened, addBalls(gap, [withScore(all, 41)]))).toEqual(serverAt(all, 42));
  });
  it('is not guessed for a match we joined half way without its first balls', () => {
    const next = all.findIndex((b) => b.cycle === 2) + 1;
    const opened = serverAt(all, 40);
    expect(stateFromBalls(opened, addBalls(all.slice(0, 40), all.slice(next + 5, next + 9)))).toBeNull();
  });
  it('gives way to the server if the score sent with a ball is a different one', () => {
    const opened = serverAt(all, 40),
      b = withScore(all, 41);
    expect(stateFromBalls(opened, addBalls(all.slice(0, 40), [{ ...b, score: { ...b.score!, runs: b.score!.runs + 1 } }]))).toBeNull();
  });
  it('adding balls keeps them in order, once each, and bounded', () => {
    const shuffled = [...all].sort(() => Math.random() - 0.5);
    let have: Ball[] = [];
    for (let i = 0; i < shuffled.length; i += 7) have = addBalls(have, [...shuffled.slice(i, i + 7), ...shuffled.slice(0, 3)]);
    expect(have.map((b) => b.seq)).toEqual(all.slice(-600).map((b) => b.seq));
    expect(addBalls(have, have.slice(5, 9))).toBe(have);
  });
});

describe('lines of commentary', () => {
  it('a page that stays open all day drops those of old matches, and keeps the newest', () => {
    let lines: Record<number, string> = {};
    for (let seq = 1; seq <= 5000; seq++) lines = addLine(lines, seq, `line ${seq}`);
    const kept = Object.keys(lines).map(Number);
    expect(kept.length).toBeLessThanOrEqual(2 * KEEP_BALLS);
    expect(kept.at(-1)).toBe(5000);
    expect(kept.at(-1)! - kept[0]).toBe(kept.length - 1);
    expect(kept.length).toBeGreaterThanOrEqual(KEEP_BALLS); // every ball the page still has keeps its line
  });
});

describe('chat messages', () => {
  const m = (id: number, text = `m${id}`, userId = 7) => ({ id, userId, name: 'Meera', text });
  it('are added once each and in order, whichever way they come', () => {
    const have = addMessages([m(1), m(4)], [m(3), m(4), m(2), m(3)]);
    expect(have.map((x) => x.id)).toEqual([1, 2, 3, 4]);
    expect(addMessages(have, [m(2)])).toBe(have); // nothing new: nothing to draw again
    expect(
      addMessages(
        Array.from({ length: 100 }, (_, i) => m(i + 1)),
        [m(101)],
      ).map((x) => x.id),
    ).toEqual(Array.from({ length: 100 }, (_, i) => i + 2));
  });
  const sent = (key: number, text: string, more = {}) => ({ key, text, userId: 7, after: 10, ...more });
  it('a message stands once: on its way, or in the room', () => {
    expect(stillUnsent([sent(1, 'Six!')], [m(9, 'Six!')])).toHaveLength(1); // an older one with the same words is another message
    expect(stillUnsent([sent(1, 'Six!')], [m(11, 'Six!', 8)])).toHaveLength(1); // so is somebody else's
    expect(stillUnsent([sent(1, 'Six!'), sent(2, 'Six!'), sent(3, 'Out!')], [m(11, 'Six!')]).map((u) => u.key)).toEqual([2, 3]);
    expect(stillUnsent([sent(1, 'Six!', { refused: { why: '', retry: true } })], [m(11, 'Six!')])).toHaveLength(1); // one that was turned down stays
  });
  it('one that is turned down says why, and whether to change it or to try again', () => {
    const e = (status: number, message = '', body: any = null) => refusal({ status, message, body });
    expect(e(422, 'blocked', { reason: 'personal attack' })).toEqual({
      why: 'Blocked by moderation (personal attack). Keep the banter friendly!',
      retry: false,
    });
    expect(e(429, 'slow down', { retryAfterMs: 6200 })).toEqual({
      why: 'Rate limit: up to 5 messages in 10 seconds. The next one can go in 7s.',
      retry: true,
    });
    expect(e(503, "We couldn't check that message just now.", { held: true })).toEqual({
      why: "We couldn't check that message just now.",
      retry: true,
    });
    expect(e(0, 'You appear to be offline.').retry).toBe(true);
    expect(e(400, 'Message is empty').retry).toBe(false);
  });
});

describe('what a fan missed', () => {
  const b = (p: Partial<Ball> = {}) => ({ cycle: 1, runsBat: 0, extras: 0, wicket: false, ...p }) as Ball;
  it('counts the big moments', () => {
    expect(missedText([...Array(11).fill(b({ runsBat: 1 })), b({ wicket: true }), b({ runsBat: 4 }), b({ runsBat: 4 })])).toBe(
      'You missed 14 balls: 1 wicket, 2 fours.',
    );
    expect(missedText([b({ runsBat: 6 }), b({ runsBat: 6 }), b({ wicket: true }), b({ wicket: true })])).toBe(
      'You missed 4 balls: 2 wickets, 2 sixes.',
    );
  });
  it('gives the runs when nothing big happened', () => {
    expect(missedText([b({ runsBat: 1 }), b({ extras: 1 }), b()])).toBe('You missed 3 balls: 2 runs, no wicket.');
    expect(missedText([b({ runsBat: 1 }), b()])).toBe('You missed 2 balls: 1 run, no wicket.');
  });
  it('says so if a new match began meanwhile', () => {
    expect(missedText([b({ wicket: true }), b({ cycle: 2, runsBat: 4 })])).toBe(
      'You missed 2 balls: 1 wicket, 1 four. A new match has started.',
    );
  });
});

describe('the points of a pick, worked out in the browser', () => {
  const all = season(12),
    pick = (p: Partial<Prediction>): Prediction => ({ cycle: 1, innings: 1, over: 0, bucket: '6-10', points: null, voided: false, ...p });
  const lastOf = (cycle: number, innings: number) => all.filter((b) => b.cycle === cycle && b.innings === innings).at(-1)!;
  it('a pick is settled as soon as its over is on the scorecard, whoever saw it being bowled', () => {
    for (const b of all.filter((x) => x.cycle === 1)) {
      const s = serverAt(all, b.seq);
      for (const i of s.innings)
        for (const o of i.overRuns) {
          const [p] = settle([pick({ innings: i.innings, over: o.over })], s),
            over = o.complete || i.innings < b.innings || !!s.result;
          expect(p.points, `ball ${b.seq}, over ${o.over}`).toBe(!over ? null : o.runs >= 6 && o.runs <= 10 ? 10 : 3);
          expect(p.voided).toBe(false);
        }
    }
  });
  it('an over that will never be bowled is void, as on the server', () => {
    const short = Array.from({ length: 12 }, (_, i) => i + 1)
      .map((cycle) => lastOf(cycle, 2))
      .find((b) => b.over < 8)!; // a chase won with overs to spare
    const s = serverAt(all, short.seq);
    expect(settle([pick({ cycle: short.cycle, innings: 2, over: short.over + 1 })], s)[0]).toMatchObject({ points: null, voided: true });
    expect(settle([pick({ cycle: short.cycle, innings: 2, over: short.over })], s)[0].points).not.toBeNull();
    expect(settle([pick({ cycle: short.cycle + 1 })], s)[0]).toMatchObject({ points: null, voided: false }); // the next match hasn't begun
  });
  it('shows how the last pick turned out until another over ends', () => {
    const over3 = all.find((b) => b.over === 3)!.seq,
      s = (seq: number) => serverAt(all, seq),
      mine = (seq: number) => settle([pick({ over: 2 })], s(seq));
    expect(lastOutcome(mine(over3 - 2), s(over3 - 2))).toBeNull();
    expect(lastOutcome(mine(over3), s(over3))).toMatchObject({ over: 2, bucket: '6-10' });
    const over4 = all.find((b) => b.over === 4)!.seq;
    expect(lastOutcome(mine(over4), s(over4))).toBeNull();
  });
  it('is mentioned with the balls the fan missed', () => {
    const missed = all.filter((b) => b.cycle === 1 && b.innings === 1 && (b.over === 2 || b.over === 3)),
      text = (picks: Prediction[]) => missedText(missed, picks);
    expect(text([pick({ over: 2, points: 10 })])).toMatch(/^You missed \d+ balls: .*\. Your pick on over 3: \+10 points\.$/);
    expect(text([pick({ over: 2, points: 10 }), pick({ over: 3, points: 3 })])).toMatch(/ Your 2 picks: \+13 points\.$/);
    expect(text([pick({ over: 3, points: 0 })])).toMatch(/ Your pick on over 4: no points\.$/);
    expect(text([pick({ over: 4 }), pick({ over: 1, points: 3 })])).not.toContain('Your');
  });
});

describe('Ask: what the page suggests', () => {
  const all = season(2),
    stages = Array.from({ length: Math.floor(all.length / 4) }, (_, i) => i * 4 + 1);
  const at = (seq: number) => {
    const state = serverAt(all, seq);
    return { state, balls: all.filter((b) => b.cycle === state.cycle && b.seq <= seq) };
  };
  it('every suggested question gets a real answer, at any point of a match', () => {
    for (const seq of stages) {
      const { state, balls } = at(seq);
      for (const q of suggestions(state)) {
        const a = answerFromData(q, state, balls);
        expect(a !== null && !isRefusal(a), `ball ${seq}: ${q} -> ${a}`).toBe(true);
      }
    }
  });
  it('the two examples say exactly what the server would answer', () => {
    for (const seq of stages) {
      const { state, balls } = at(seq);
      for (const x of examples(state)) {
        const a = answerFromData(x.q, state, balls);
        expect(x.a, x.q).toBe(a);
        expect(isRefusal(a!)).toBe(!x.known);
      }
    }
  });
});

describe('when the next pick locks', () => {
  it('is counted right after every ball, the last over of the first innings included', () => {
    const all = season(6);
    for (let n = 1; n <= all.length; n++) {
      const s = serverAt(all, n),
        now = all[n - 1];
      if (!s.nextOver) continue;
      const over = all.filter((b) => b.cycle === now.cycle && b.innings === now.innings && b.over === now.over),
        rest = over.filter((b) => b.seq > now.seq);
      // All out, or the target reached, in the middle of it: it locks sooner than anybody could know.
      if (rest.length && !over.some((b) => b.legal && b.ballInOver === 6)) continue;
      expect(ballsUntilLock(s), `after ball ${n}, ${s.innings.at(-1)!.overs} overs`).toBe(rest.filter((b) => b.legal).length);
    }
  });
});
