/** The hub by itself: what a fan gets when a ball can't be found anywhere. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import type { Ball } from '../src/cricket/types.js';

const { match, reads } = vi.hoisted(() => {
  const reads = { n: 0 };
  const ball = (seq: number) => ({ matchId: 'demo', seq, cycle: 1 }) as unknown as Ball;
  const balls = [1, 2, 3, 4, 5].map(ball);
  const match = {
    id: 'demo',
    cycle: 1,
    lastSeq: 5,
    oldest: 1,
    ball,
    balls,
    since: (seq: number) => {
      reads.n++;
      return balls.filter((b) => b.seq > seq);
    },
  };
  return { match, reads };
});
vi.mock('../src/services/live.js', () => ({
  ballText: (b: Ball) => JSON.stringify(b),
  hear: () => {},
  knownMatch: async () => match,
  viewMatch: async () => match,
  peekMatch: () => match,
}));
vi.mock('../src/services/balls.js', () => ({ getBallsSince: async () => [] }));
vi.mock('../src/services/chat.js', () => ({ chatChanged: () => {}, newestChat: () => 0 }));
vi.mock('../src/services/predictions.js', () => ({ boardChanged: () => {} }));

const { attachHub } = await import('../src/hub.js');
const { publish } = await import('../src/bus.js');

let server: Server, url: string;
beforeAll(async () => {
  server = createServer();
  attachHub(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws?matchId=demo&since=`;
});
afterAll(() => {
  server.close();
});

/** A fan who has caught up: the balls received so far, and how the socket ended. */
async function fan(since: number) {
  const ws = new WebSocket(url + since),
    seqs: number[] = [];
  const closed = new Promise<number>((ok) => ws.on('close', ok));
  await new Promise<void>((ok) =>
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'ball') seqs.push(m.seq);
      if (m.type === 'synced') ok();
    }),
  );
  return { ws, seqs, closed };
}
const bowl = (seq: number) => publish({ matchId: 'demo', payload: { type: 'ball', ...match.ball(seq) } });

describe('a live ball that does not follow the last one', () => {
  it('the ball between them is read again, and both arrive in order', async () => {
    const f = await fan(3);
    match.balls.push(match.ball(6), match.ball(7));
    match.lastSeq = 7;
    bowl(7);
    await vi.waitFor(() => expect(f.seqs).toEqual([4, 5, 6, 7]));
    f.ws.close();
    await f.closed;
  });
  it('if it cannot be found, the socket is closed: the fan never goes on with a ball missing', async () => {
    const f = await fan(6);
    reads.n = 0;
    bowl(9); // 8 is nowhere
    expect(await f.closed).toBe(1011); // the page reconnects with since=7
    expect(f.seqs).toEqual([7]);
    expect(reads.n).toBe(4); // looked again three times first
  });
});
