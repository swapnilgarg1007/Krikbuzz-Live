/**
 * Names on the leaderboard are read like the chat filter reads a message, which takes some 0.04 ms each.
 * With 10,000 fans on a free host that was four seconds in which no ball went out, after every over.
 */
import { expect, it, vi } from 'vitest';

let checked = 0;
vi.mock('../src/services/names.js', async (orig) => {
  const real = await orig<any>();
  return {
    ...real,
    shownName: (u: any) => {
      checked++;
      return real.shownName(u);
    },
  };
});
const FANS = Array.from({ length: 10_000 }, (_, i) => ({
  id: i + 1,
  name: i === 4 ? 'madar.chod' : `Fan of the game ${i + 1}`,
  role: 'fan',
  points: 10_000 - i,
  predictions: 3,
  exact: 1,
  rank: i + 1,
}));
vi.mock('../src/db.js', () => ({ q: async () => ({ rows: FANS, rowCount: FANS.length }), pool: {}, feed: {} }));

const { leaderboard, standing } = await import('../src/services/predictions.js');

it('only the names on show are checked, however many fans there are', async () => {
  const top = await leaderboard('demo');
  expect(top).toHaveLength(20);
  expect(top[0]).toEqual({ rank: 1, userId: 1, name: 'Fan of the game 1', points: 10_000, predictions: 3, exact: 1 });
  expect(top[4].name).toBe('Fan 5'); // and they are checked
  expect(await standing('demo', 7_000)).toEqual({
    fans: 10_000,
    me: { rank: 7_000, userId: 7_000, name: 'Fan of the game 7000', points: 3_001, predictions: 3, exact: 1 },
  });
  expect(await standing('demo', 20_000)).toEqual({ fans: 10_000, me: null });
  expect(await standing('demo', null)).toEqual({ fans: 10_000, me: null });
  expect(checked).toBe(21);
});
