import { randomBytes, createECDH } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as webpush from 'web-push';

vi.mock('../src/db.js', () => ({ q: vi.fn(async () => ({ rows: [], rowCount: 1 })), pool: {}, simPool: {} }));
const { saveSubscription, sendToAll } = await import('../src/services/push.js');

const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Encrypting and signing for a phone keeps the server busy, sending doesn't. */
const phone = (busy: number, sent: number[]) => async (id: number) => {
  for (const end = performance.now() + busy; performance.now() < end;);
  await pause(20);
  sent.push(id);
};
/** The longest time in which nothing else got its turn while `work` ran. */
async function longestWait(work: () => Promise<unknown>) {
  let longest = 0,
    last = performance.now(),
    done = false;
  void work().finally(() => (done = true));
  while (!done) {
    await pause(1);
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }
  return longest;
}

describe('wicket alerts', () => {
  it('400 phones get theirs, and nothing has to wait for them', async () => {
    const ids = Array.from({ length: 400 }, (_, i) => i),
      sent: number[] = [],
      atOnce: number[] = [];
    const held = await longestWait(() => Promise.all(ids.map(phone(3, atOnce)))); // as it was: 1.2 s of work in one piece
    const now = await longestWait(() => sendToAll(ids, phone(3, sent)));
    expect(sent.sort((a, b) => a - b)).toEqual(ids);
    expect(held).toBeGreaterThan(1_000);
    expect(now).toBeLessThan(held / 5);
  });

  it('one that fails keeps nobody from getting his, and never more than 50 are on their way', async () => {
    let flying = 0,
      most = 0;
    const got: number[] = [];
    await sendToAll(
      Array.from({ length: 200 }, (_, i) => i),
      async (id) => {
        most = Math.max(most, ++flying);
        await pause(5);
        flying--;
        if (id % 7 === 0) throw new Error('unreachable');
        got.push(id);
      },
    );
    expect(got.length).toBe(200 - 29);
    expect(most).toBeLessThanOrEqual(50);
  });

  it('a phone is only saved with keys that can be used', async () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc',
      p256dh = ecdh.getPublicKey().toString('base64url'),
      auth = randomBytes(16).toString('base64url');
    await expect(saveSubscription({ endpoint, keys: { p256dh, auth } }, 'demo', null)).resolves.toBeUndefined();
    for (const keys of [{ p256dh: 'abc', auth }, { p256dh, auth: 'abc' }, { p256dh: 'not base64!', auth }, { p256dh }, {}])
      await expect(saveSubscription({ endpoint, keys }, 'demo', null), JSON.stringify(keys)).rejects.toThrow('invalid subscription');
    // and what is saved can be encrypted for
    expect(() => webpush.encrypt(p256dh, auth, 'WICKET!', 'aes128gcm')).not.toThrow();
  });
});
