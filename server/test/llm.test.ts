import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for Bedrock on localhost. `answer` decides what each call gets, so these
 * tests cover what happens when the provider is rate limited, down or talking nonsense.
 */
type Kind = 'commentary' | 'moderation';
let server: http.Server;
let calls: Kind[] = [];
let answer: (kind: Kind, nth: number) => { status: number; text?: string };
const BLOCK = '{"allow": false, "reason": "harassment"}';

beforeEach(async () => {
  calls = [];
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const kind: Kind = body.includes('MESSAGE:') ? 'moderation' : 'commentary';
      calls.push(kind);
      const { status, text } = answer(kind, calls.filter((c) => c === kind).length);
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(text === undefined ? '{}' : JSON.stringify({ output: { message: { content: [{ text }] } } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  vi.resetModules();
  vi.stubEnv('BEDROCK_API_KEY', 'test');
  vi.stubEnv('BEDROCK_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv('LLM_API_KEY', '');
  vi.stubEnv('LLM2_API_KEY', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise<void>((r) => server.close(() => r()));
});

const load = async () => ({ ...(await import('../src/ai/llm.js')), ...(await import('../src/ai/moderation.js')) });
// Passes the word rules, so only the AI can catch it.
const SUBTLE = 'nobody here can stand you';

describe('AI provider trouble', () => {
  it('commentary running into a rate limit does not switch chat moderation off', async () => {
    answer = (kind) => (kind === 'commentary' ? { status: 429 } : { status: 200, text: BLOCK });
    const { chat, moderate, llmAvailable } = await load();
    expect(await chat([{ role: 'user', content: 'ball' }], { purpose: 'background' })).toBeNull();
    expect(llmAvailable('background')).toBe(false);
    expect(llmAvailable('user')).toBe(true);
    expect(await moderate(SUBTLE)).toEqual({ allowed: false, reason: 'harassment' });
  });

  it('moderation is asked again when the first try gives no verdict', async () => {
    answer = (_, nth) => (nth === 1 ? { status: 500 } : { status: 200, text: BLOCK });
    const { moderate } = await load();
    expect(await moderate(SUBTLE)).toMatchObject({ allowed: false });
    expect(calls).toEqual(['moderation', 'moderation']);
  });

  it('a reply that is not a verdict counts as no verdict', async () => {
    answer = (_, nth) => ({ status: 200, text: nth === 1 ? 'Sure! Here is what I think' : BLOCK });
    const { moderate } = await load();
    expect(await moderate(SUBTLE)).toMatchObject({ allowed: false });
  });

  it('with no verdict at all, a message that may be aimed at somebody is held, and cricket talk goes through', async () => {
    answer = () => ({ status: 500 });
    const { moderate } = await load();
    expect(await moderate(SUBTLE)).toEqual({ allowed: false, held: true });
    expect(await moderate('what a shot by Rohan')).toEqual({ allowed: true });
    expect(await moderate('did you see that catch?')).toEqual({ allowed: true });
    expect(await moderate('I will find where you live and hurt you')).toMatchObject({ allowed: false, reason: 'threat' }); // the rules still work
    // The AI is back: the same message, sent again, gets a real verdict.
    answer = () => ({ status: 200, text: '{"allow": true}' });
    expect(await moderate(SUBTLE)).toEqual({ allowed: true });
  });

  it('the same message is judged once, and emoji are not sent at all', async () => {
    answer = () => ({ status: 200, text: '{"allow": true, "reason": ""}' });
    const { moderate } = await load();
    for (const t of ['What a finish', 'what a finish', ' what  a finish ']) expect(await moderate(t)).toEqual({ allowed: true });
    expect(await moderate('🔥🔥🔥 !!!')).toEqual({ allowed: true });
    expect(calls).toEqual(['moderation']);
  });

  it('Ask cannot use up the calls of commentary or moderation, nor pause them', async () => {
    vi.stubEnv('BEDROCK_DAILY_BUDGET', '100');
    answer = (kind) => ({ status: 200, text: kind === 'moderation' ? BLOCK : 'an answer' });
    const { chat, moderate, llmAvailable, limitFor, budgetLeft } = await load();
    expect(['background', 'late', 'user', 'moderation'].map((p) => limitFor(100, p as any))).toEqual([70, 70, 15, 100]);
    const ask = async (purpose: 'user' | 'background', n: number) => {
      let answered = 0;
      for (let i = 0; i < n; i++) if (await chat([{ role: 'user', content: `${purpose} ${i}` }], { purpose })) answered++;
      return answered;
    };
    expect(await ask('user', 90)).toBe(15); // ninety questions take their own share...
    expect(llmAvailable('user')).toBe(false);
    expect(budgetLeft('background')).toBe(1); // ...and nothing of commentary's
    expect(await ask('background', 90)).toBe(70);
    expect(llmAvailable('late')).toBe(false); // lines for old balls come out of the same share
    expect(await moderate(SUBTLE)).toMatchObject({ allowed: false, reason: 'harassment' }); // and 15 are left for moderation
    // Ask being rate limited does not pause moderation either.
    vi.resetModules();
    vi.stubEnv('BEDROCK_DAILY_BUDGET', '1000');
    answer = (kind) => (kind === 'moderation' ? { status: 200, text: BLOCK } : { status: 429 });
    const again = await load();
    await again.chat([{ role: 'user', content: 'question' }], { purpose: 'user' });
    expect(again.llmAvailable('user')).toBe(false);
    expect(again.llmAvailable('moderation')).toBe(true);
    expect(await again.moderate(SUBTLE)).toMatchObject({ allowed: false });
    // Nor do lines for old balls pause those for the live ones.
    await again.chat([{ role: 'user', content: 'an older ball' }], { purpose: 'late' });
    expect([again.llmAvailable('late'), again.llmAvailable('background')]).toEqual([false, true]);
  });

  it('a restart does not give the model a second day of calls, and two servers count together', async () => {
    vi.stubEnv('BEDROCK_DAILY_BUDGET', '20');
    answer = () => ({ status: 200, text: 'A line.' });
    const kept = new Map<string, number>(), // the table in the database
      add = async (key: string, n: number) => (
        await new Promise((r) => setTimeout(r, 5)),
        kept.set(key, (kept.get(key) ?? 0) + n),
        kept.get(key)!
      );
    const line = (m: { chat: any }) => m.chat([{ role: 'user', content: 'ball' }], { purpose: 'background' });
    const first = await load();
    await first.shareCounts(add);
    for (let i = 0; i < 8; i++) await line(first);
    const saving = first.shareCounts(add);
    await line(first); // while the count is on its way
    await saving;
    expect(first.llmUsage()[0].used).toBe(9);
    await first.shareCounts(add);
    await first.shareCounts(add); // nothing new: nothing is added twice
    vi.resetModules();
    const second = await load();
    expect(second.llmUsage()[0].used).toBe(0);
    await second.shareCounts(add);
    expect(second.llmUsage()[0].used).toBe(9);
    let got = 0;
    for (let i = 0; i < 12; i++) got += (await line(second)) ? 1 : 0;
    expect(got).toBe(5); // commentary may have 14 of the 20
    await second.shareCounts(add);
    await line(first);
    await first.shareCounts(add);
    expect(first.llmUsage()[0].used).toBe(15); // the first one learns what the second has used
  });

  it('a refused key is not retried on every call, and the admin sees why', async () => {
    answer = () => ({ status: 403, text: 'User: arn:aws:iam::123456789012:user/x is not authorized' });
    const { chat, llmUsage } = await load();
    for (let i = 0; i < 5; i++) await chat([{ role: 'user', content: 'ball' }], { purpose: 'background' });
    expect(calls.length).toBe(1);
    expect(llmUsage()[0].lastError?.what).toMatch(/403.*key was refused/);
    expect(JSON.stringify(llmUsage())).not.toContain('123456789012'); // account details stay in the server log
  });
});
