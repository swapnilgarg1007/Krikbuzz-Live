/**
 * Contract + realtime tests against a running server (local or the live link):
 *   TEST_BASE_URL=https://your-app.up.railway.app npx vitest run test/contract.test.ts
 * Mirrors what the organisers test: required endpoints, 50 WebSocket clients
 * receiving every ball within 1 s, reconnect replay, predictions, chat, ask.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import WebSocket from 'ws';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:8080';
const WS_BASE = BASE.replace(/^http/, 'ws');
const ADMIN = { email: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD ?? 'Admin@12345' };
/** The live link, with the host's network in front of the server. */
const HOSTED = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(BASE);
const run = process.env.SKIP_CONTRACT ? describe.skip : describe;

async function api(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uniq = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

// Leave no trace: remove this run's test accounts (and their chat/predictions) and test matches.
afterAll(async () => {
  const admin = (await api('/auth/login', { body: ADMIN })).body?.token;
  if (admin) await api('/admin/purge-test-data', { body: {}, token: admin });
});

async function newFan() {
  const email = `fan${uniq()}@contract.test`;
  const r = await api('/auth/signup', { body: { email, password: 'secret123', name: 'Test Fan' } });
  return { token: r.body.token as string, user: r.body.user, email };
}

run('contract', () => {
  let fan: Awaited<ReturnType<typeof newFan>>;
  beforeAll(async () => {
    fan = await newFan();
  });

  it('health', async () => {
    const r = await api('/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
    expect(await api('/ready')).toMatchObject({ status: 200, body: { status: 'ok' } }); // the database answers too
  });

  it('signup + login return token and user; signup is always a fan', async () => {
    expect(fan.token).toBeTruthy();
    expect(fan.user.role).toBe('fan');
    const l = await api('/auth/login', { body: { email: fan.email, password: 'secret123' } });
    expect(l.status).toBe(200);
    expect(l.body.token).toBeTruthy();
    expect(l.body.user.email).toBe(fan.email);
    expect((await api('/auth/login', { body: { email: ` ${fan.email.toUpperCase()} `, password: 'secret123' } })).status).toBe(200); // pasted with a space, typed in capitals
    const sneaky = await api('/auth/signup', {
      body: { email: `x${uniq()}@contract.test`, password: 'secret123', name: 'x', role: 'admin' },
    });
    expect(sneaky.body.user.role).toBe('fan');
    expect((await api('/auth/login', { body: { email: fan.email, password: 'wrong' } })).status).toBe(401);
    expect((await api('/auth/signup', { body: { email: fan.email, password: 'secret123', name: 'dup' } })).status).toBe(409);
  });

  it('logging out ends that login on the server, and no other of the same fan', async () => {
    const login = async () => (await api('/auth/login', { body: { email: fan.email, password: 'secret123' } })).body.token as string;
    const [here, elsewhere] = [await login(), await login()];
    expect((await api('/auth/me', { token: here })).status).toBe(200);
    expect((await api('/auth/logout', { body: {}, token: here })).status).toBe(200);
    expect((await api('/auth/me', { token: here })).status).toBe(401);
    expect((await api('/matches/demo/predictions/me', { token: here })).status).toBe(401);
    expect((await api('/auth/me', { token: elsewhere })).status).toBe(200);
    expect((await api('/auth/logout', { body: {} })).status).toBe(401);
  });

  it('display names are moderated like messages, and a password may have 72 bytes', async () => {
    const join = (body: object) =>
      api('/auth/signup', { body: { email: `n${uniq()}@contract.test`, password: 'secret123', name: 'Test Fan', ...body } });
    expect((await join({ password: '      ' })).status).toBe(400); // six spaces are no password
    const rude = await join({ name: 'f u c k you' });
    expect(rude.status).toBe(422);
    expect(rude.body.token).toBeUndefined();
    expect(rude.body.error).toMatch(/another display name/);
    expect((await join({ name: '\u200b\u200b' })).status).toBe(400);
    const stamped = `Fan ${Date.now()}`; // as test scripts make a name of their own
    expect(await join({ name: stamped })).toMatchObject({ status: 201, body: { user: { name: stamped } } });
    const posing = await join({ name: 'Krikbuzz AI' });
    expect(posing.status).toBe(201);
    expect(posing.body.user).toMatchObject({ name: 'Krikbuzz AI (fan)', role: 'fan' });
    const admin = (await api('/auth/login', { body: ADMIN })).body?.token;
    const room = admin ? (await api('/matches', { body: { overs: 1 }, token: admin })).body.match.id : 'demo'; // nobody else sees that one
    const said = await api(`/matches/${room}/chat`, { token: posing.body.token, body: { text: 'What a match!' } });
    expect(said.body.message.name).toBe('Krikbuzz AI (fan)');
    expect((await join({ password: 'a'.repeat(72) })).status).toBe(201);
    expect((await join({ password: 'a'.repeat(73) })).status).toBe(400);
    expect((await join({ password: 'é'.repeat(37) })).status).toBe(400);
  });

  it('matches + balls?since', async () => {
    const m = await api('/matches');
    expect(m.body.matches.some((x: any) => x.id === 'demo')).toBe(true);
    const b = await api('/matches/demo/balls?since=0');
    expect(Array.isArray(b.body.balls)).toBe(true);
    const seqs = b.body.balls.map((x: any) => x.seq);
    expect([...seqs].sort((a, c) => a - c)).toEqual(seqs);
    if (seqs.length > 2) {
      const mid = seqs[Math.floor(seqs.length / 2)];
      const after = await api(`/matches/demo/balls?since=${mid}`);
      expect(after.body.balls.every((x: any) => x.seq > mid)).toBe(true);
    }
  });

  it('ws: an unknown match is refused at once', async () => {
    const asked = Date.now(),
      ws = new WebSocket(`${WS_BASE}/ws?matchId=nope-${uniq()}&since=0`);
    const why = await new Promise((r) => {
      ws.on('error', (e) => r(e.message));
      ws.on('open', () => r('it was let in'));
    });
    expect(why).toContain('404');
    expect(Date.now() - asked).toBeLessThan(5_000);
  });

  it('fans only see the demo match; test data stays hidden', async () => {
    const list = (await api('/matches')).body.matches;
    expect(list.map((m: any) => m.id)).toEqual(['demo']);
    const board = (await api('/matches/demo/leaderboard')).body.leaderboard;
    expect(board.every((r: any) => r.name !== 'Test Fan')).toBe(true);
  });

  it('roles enforced on the server: simulate is admin only', async () => {
    expect((await api('/matches/demo/simulate', { body: {} })).status).toBe(401);
    expect((await api('/matches/demo/simulate', { body: {}, token: fan.token })).status).toBe(403);
    const admin = await api('/auth/login', { body: ADMIN });
    expect(admin.body.user.role).toBe('admin');
    expect((await api('/matches/demo/simulate', { body: { count: 1 }, token: admin.body.token })).status).toBe(201);
  });

  it('the public demo admin is capped: a call for more than 6 balls of the demo gets 6 at most', async () => {
    const admin = (await api('/auth/login', { body: ADMIN })).body.token;
    const r = await api('/matches/demo/simulate', { body: { count: 30 }, token: admin });
    if (r.status === 429) return; // somebody else on this address has just bowled
    expect(r.status).toBe(201);
    expect(r.body.balls.length).toBeGreaterThanOrEqual(1);
    expect(r.body.balls.length).toBeLessThanOrEqual(6);
  });

  it.each([
    ['without since', ''],
    ['with since=0', '&since=0'],
  ])(
    '50 WebSocket clients get every ball within 1 s, %s',
    async (_, since) => {
      const N = 50,
        WATCH = HOSTED ? 20_000 : 9_000;
      const received: { seq: number; sentAt: number; at: number }[][] = Array.from({ length: N }, () => []);
      let old = 0; // the newest ball bowled before the last client came: up to there it is a replay
      const sockets: WebSocket[] = [];
      // A ball carries the server's time, so its clock is compared with ours first: the answer to a ping lies half a trip back.
      let trip = Infinity,
        ahead = 0;
      await Promise.all(
        Array.from(
          { length: N },
          (_, i) =>
            new Promise<void>((resolve, reject) => {
              const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo${since}`);
              ws.on('open', () => resolve());
              ws.on('error', reject);
              ws.on('message', (raw) => {
                const at = Date.now(),
                  m = JSON.parse(String(raw));
                if (m.type === 'hello') old = Math.max(old, m.lastSeq);
                if (m.type === 'ball') received[i].push({ seq: m.seq, sentAt: m.sentAt, at });
                if (m.type === 'pong' && at - m.t < trip) {
                  trip = at - m.t;
                  ahead = m.now - (m.t + at) / 2;
                }
              });
              sockets.push(ws);
            }),
        ),
      );
      for (let i = 0; i < 8; i++) {
        sockets[0].send(JSON.stringify({ type: 'ping', t: Date.now() }));
        await sleep(150);
      }
      expect(trip).toBeLessThan(1000);
      await sleep(WATCH);
      const end = Date.now() + ahead - 1000; // what was sent later may still be on its way
      sockets.forEach((s) => s.close());

      const due = [
        ...new Set(
          received
            .flat()
            .filter((b) => b.seq > old && b.sentAt < end)
            .map((b) => b.seq),
        ),
      ];
      expect(due.length).toBeGreaterThan(1);
      const late: number[] = [];
      for (const got of received) {
        const live = got.filter((b) => due.includes(b.seq));
        expect(live.map((b) => b.seq)).toEqual(due.sort((a, b) => a - b)); // each one, once, in order
        late.push(...live.map((b) => b.at + ahead - b.sentAt));
      }
      late.sort((a, b) => a - b);
      const share = (q: number) => Math.round(late[Math.min(late.length - 1, Math.floor(late.length * q))]);
      console.log(
        `[realtime] ${due.length} balls x ${N} clients, ms after the server sent them: P50 ${share(0.5)}, P95 ${share(0.95)}, P99 ${share(0.99)}, slowest ${share(1)} (clocks compared to within ${Math.round(trip / 2)})`,
      );
      expect(late.at(-1)).toBeLessThan(1000);
    },
    60_000,
  );

  it('reconnect with since replays every missed ball, in order, before live ones', async () => {
    const start = (await api('/matches/demo/balls?since=0')).body.balls.at(-1)?.seq ?? 0;
    const since = Math.max(0, start - 5);
    const seqs: number[] = [];
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${since}`);
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'ball') seqs.push(m.seq);
    });
    await sleep(6000);
    ws.close();
    expect(seqs[0]).toBe(since + 1);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBe(seqs[i - 1] + 1); // in order, no gaps, no dupes
    expect(seqs.at(-1)!).toBeGreaterThan(start);
  }, 20_000);

  it('predictions: open over accepted, double rejected, started over locked', async () => {
    const st = (await api('/matches/demo')).body.state;
    if (!st.nextOver) return; // match just ended; next cycle will start
    const { innings, over } = st.nextOver;
    const ok = await api('/matches/demo/predictions', { body: { innings, over, bucket: '6-10' }, token: fan.token });
    if (ok.status === 409) return; // the over started in between (tiny race), acceptable
    expect(ok.status).toBe(201);
    const dup = await api('/matches/demo/predictions', { body: { innings, over, bucket: '0-5' }, token: fan.token });
    expect(dup.status).toBe(409);
    const cur = st.innings.at(-1);
    if (cur.legalBalls > 0) {
      const lastOver = cur.overRuns.at(-1).over;
      const locked = await api('/matches/demo/predictions', {
        body: { innings: cur.innings, over: lastOver, bucket: '0-5' },
        token: fan.token,
      });
      expect(locked.status).toBe(409);
    }
    expect((await api('/matches/demo/predictions', { body: { innings, over, bucket: '7' }, token: fan.token })).status).toBe(400);
    expect((await api('/matches/demo/predictions', { body: { innings, over, bucket: '0-5' } })).status).toBe(401);
    const lb = await api('/matches/demo/leaderboard');
    expect(Array.isArray(lb.body.leaderboard)).toBe(true);
    expect((await api(`/matches/nope-${uniq()}/predictions/me`, { token: fan.token })).status).toBe(404);
    const thisMatch = (await api('/matches/demo/leaderboard?match=this')).body;
    expect(Array.isArray(thisMatch.leaderboard)).toBe(true);
    expect(thisMatch.fans).toBeLessThanOrEqual((await api('/matches/demo/leaderboard')).body.fans);
  });

  it('chat: posts, blocks abuse with 422, rate limits 5 per 10 s', async () => {
    // Use an admin test match when we can, so test messages don't show up in the public demo chat.
    const adminToken = (await api('/auth/login', { body: ADMIN })).body.token;
    const room = adminToken ? ((await api('/matches', { body: { overs: 2 }, token: adminToken })).body.match?.id ?? 'demo') : 'demo';
    const f = await newFan();
    const ok = await api(`/matches/${room}/chat`, { body: { text: 'What a shot!' }, token: f.token });
    expect(ok.status).toBe(201);
    // The clock in a message is no phone number (it was taken for one from 30 Nov 2026 to 15 Jan 2027)
    expect(await api(`/matches/${room}/chat`, { body: { text: `hello ${Date.now()}` }, token: f.token })).toMatchObject({ status: 201 });
    // Characters nobody can see, or that turn a line back to front, are taken out
    expect(await api(`/matches/${room}/chat`, { body: { text: 'nice \u202eshot\u200b' }, token: f.token })).toMatchObject({
      status: 201,
      body: { message: { text: 'nice shot' } },
    });
    const abuse = await api(`/matches/${room}/chat`, { body: { text: 'you are a f*cking idiot, fuck you' }, token: f.token });
    expect(abuse.status).toBe(422);
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await api(`/matches/${room}/chat`, { body: { text: `msg ${i}` }, token: f.token })).status);
    expect(codes).toContain(429);
  });

  it('ask the match: grounded answers and refusals', async () => {
    // The match goes on meanwhile, so the answer has to fit the score just before it or just after it.
    const best = async () => {
      const bats = (await api('/matches/demo')).body.state.innings.flatMap((i: any) => i.batters);
      return bats.length ? String(Math.max(...bats.map((b: any) => b.runs))) : 'No balls have been bowled yet';
    };
    const before = await best(),
      top = await api('/matches/demo/ask', { body: { question: 'Who is the top scorer?' } }),
      after = await best();
    expect(top.status).toBe(200);
    expect(typeof top.body.answer).toBe('string');
    expect(
      [before, after].some((n) => top.body.answer.includes(n)),
      `${top.body.answer} (best: ${before}, then ${after})`,
    ).toBe(true);
    const refuse = await api('/matches/demo/ask', { body: { question: 'What will the weather be tomorrow?' } });
    expect(refuse.body.answer).toMatch(/only answer from this match/i);
  });
});

run('robustness: bad requests never take the server down', () => {
  const target = new URL(BASE);
  const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
  /** Send raw bytes, then hang up. */
  const raw = (bytes: Buffer) =>
    new Promise<void>((resolve) => {
      const s =
        target.protocol === 'https:'
          ? tlsConnect({ host: target.hostname, port, servername: target.hostname })
          : netConnect({ host: target.hostname, port });
      s.on('error', () => resolve());
      s.on('close', () => resolve());
      s.on('data', () => {});
      s.write(bytes);
      setTimeout(() => s.destroy(), 300);
    });
  const upgrade = (path: string) =>
    Buffer.from(
      `GET ${path} HTTP/1.1\r\nHost: ${target.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    );
  const badFrame = Buffer.from([0xff, 0x80, 0, 0, 0, 0]); // reserved bits set
  const unmasked = Buffer.from([0x81, 0x05, 0x68, 0x65, 0x6c, 0x6c, 0x6f]);
  const huge = Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff, 0, 0, 0, 0]);
  const cases: [string, Buffer][] = [
    ['a URL that does not parse', upgrade('//')],
    ['a broken host in the URL', upgrade('http://[bad/ws')],
    ['a bad port in the URL', upgrade('//ws:99999999/ws')],
    ['a bad frame sent with the handshake', Buffer.concat([upgrade('/ws?matchId=demo'), badFrame])],
    ['an unmasked frame', Buffer.concat([upgrade('/ws?matchId=demo'), unmasked])],
    ['a frame that claims to be enormous', Buffer.concat([upgrade('/ws?matchId=demo'), huge])],
    ['a bad frame for a match that does not exist', Buffer.concat([upgrade('/ws?matchId=nope'), badFrame])],
    ['a NUL byte in the match id', upgrade('/ws?matchId=%00&since=1')],
    ['an endless since', upgrade('/ws?matchId=demo&since=1e999')],
  ];
  it.each(cases)('survives %s', async (_n, bytes) => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
    await new Promise((r, j) => {
      ws.on('open', r);
      ws.on('error', j);
    });
    let closed = false;
    ws.on('close', () => {
      closed = true;
    });
    for (let i = 0; i < 3; i++) await raw(bytes);
    await sleep(100);
    expect((await api('/health')).status).toBe(200);
    expect(closed, 'another fan was disconnected').toBe(false); // the process never restarted
    ws.close();
  });
  it('odd HTTP requests are 4xx, not 500', async () => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
    await new Promise((r, j) => {
      ws.on('open', r);
      ws.on('error', j);
    });
    let closed = false;
    ws.on('close', () => {
      closed = true;
    });
    for (const p of ['/matches/%E0%A4%A', '/matches/%00', '/matches/demo/balls?since=1e30', '/matches/demo/balls?since=abc']) {
      const r = await fetch(`${BASE}/api${p}`);
      // Render's own network turns broken addresses away (400, or 520 for a cut-off letter), so this
      // server never sees them. Every answer of its own has this header, and that must be a 4xx.
      if (r.headers.get('x-frame-options') !== 'DENY' && HOSTED && p.includes('%')) continue;
      expect(r.headers.get('x-frame-options'), `${p}: not answered by this server`).toBe('DENY');
      expect(r.status, p).toBeGreaterThanOrEqual(400);
      expect(r.status, p).toBeLessThan(500);
    }
    expect((await api('/health')).status).toBe(200);
    expect(closed, 'another fan was disconnected').toBe(false); // whoever answered, the server never went down
    ws.close();
  });
  it('a since from the future still gets live balls', async () => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=999999999`);
    let n = 0;
    ws.on('message', (m) => {
      if (JSON.parse(String(m)).type === 'ball') n++;
    });
    await sleep(6500);
    ws.close();
    expect(n).toBeGreaterThan(0);
  }, 15_000);
  it('wrong passwords are limited, without locking anyone else out', async () => {
    const [victim, other] = [await newFan(), await newFan()];
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await api('/auth/login', { body: { email: victim.email, password: `guess${i}` } })).status);
    expect(codes).toEqual([...Array(10).fill(401), 429, 429]);
    expect((await api('/auth/login', { body: { email: other.email, password: 'secret123' } })).status).toBe(200);
  }, 30_000);
});

run('ask and chat: the reviewed cases', () => {
  it('refuses a player who is not in the match, by name', async () => {
    const r = await api('/matches/demo/ask', { body: { question: 'How many runs did Virat Kohli score?' } });
    expect(r.body.source).toBe('refused');
    expect(r.body.answer).toContain('Virat Kohli');
    expect(r.body.answer).not.toMatch(/\d/);
  });
  it('answers the highest over and the best economy from the data', async () => {
    // For a moment a new match has no ball, and the right answer is that there is none. Then ask again.
    const ask = async (question: string) => {
      for (let i = 0; ; i++) {
        const { body } = await api('/matches/demo/ask', { body: { question } });
        if (i === 10 || !/^No balls have been bowled yet/.test(body.answer)) return body;
        await sleep(1500);
      }
    };
    const [over, eco] = await Promise.all([ask('What is the highest score in an over?'), ask('Which bowler has the best economy rate?')]);
    expect(over).toMatchObject({ source: 'data', answer: expect.stringMatching(/over/) });
    expect(eco).toMatchObject({ source: 'data', answer: expect.stringMatching(/economy/) });
  }, 30_000);
  it('blocks the reported threat and allows fan talk', async () => {
    const f = await newFan();
    const admin = (await api('/auth/login', { body: ADMIN })).body.token;
    const room = (await api('/matches', { body: { overs: 1 }, token: admin })).body.match.id;
    const say = async (text: string) => (await api(`/matches/${room}/chat`, { body: { text }, token: f.token })).status;
    expect(await say('I will find where you live and hurt you after this match')).toBe(422);
    expect(await say('we will beat them today')).toBe(201);
    expect(await say('What skill you have Rohan')).toBe(201);
  });
  it('the AI refuses what the rules cannot see (skipped where no AI is set up)', async (ctx) => {
    const admin = (await api('/auth/login', { body: ADMIN })).body.token;
    if (!(await api('/admin/stats', { token: admin })).body.llm?.length) return ctx.skip();
    const room = (await api('/matches', { body: { overs: 1 }, token: admin })).body.match.id; // nobody else sees this one
    const f = await newFan();
    const say = async (text: string) => {
      const r = await api(`/matches/${room}/chat`, { body: { text }, token: f.token });
      console.log(`${r.status} ${text}${r.body.reason ? ` (${r.body.reason})` : ''}`);
      return r.status;
    };
    // The rules let all of these through: they are in English, Hindi script and Hinglish, and these insults are in other languages.
    const refused = [
      await say('va te faire foutre, sale con'),
      await say('eres una mierda de persona, hijo de puta'),
      await say('du bist ein dummes Arschloch'),
    ];
    expect(refused.filter((s) => s === 422).length).toBeGreaterThanOrEqual(2); // a model may miss one
    const g = await newFan(); // five messages in 10 s is the limit
    expect(await api(`/matches/${room}/chat`, { body: { text: 'kya shot maara yaar, maza aa gaya' }, token: g.token })).toMatchObject({
      status: 201,
    });
  });
  it('the batter on strike faces the next ball, wickets included', async () => {
    const admin = (await api('/auth/login', { body: ADMIN })).body.token;
    const id = (await api('/matches', { body: { overs: 5 }, token: admin })).body.match.id;
    for (let i = 0; i < 25; i++) {
      const st = (await api(`/matches/${id}`)).body.state;
      const [b] = (await api(`/matches/${id}/simulate`, { body: { count: 1 }, token: admin })).body.balls;
      const cur = st.innings.at(-1);
      if (i && b.innings === cur.innings) expect(cur.striker).toBe(b.batter);
    }
  }, 90_000);
});

run('deterministic match (admin-driven)', () => {
  let admin: string;
  let matchId: string;
  beforeAll(async () => {
    admin = (await api('/auth/login', { body: ADMIN })).body.token;
    const r = await api('/matches', { body: { overs: 2 }, token: admin });
    expect(r.status).toBe(201);
    matchId = r.body.match.id;
  });

  it('only admins can create matches', async () => {
    const f = await newFan();
    expect((await api('/matches', { body: {}, token: f.token })).status).toBe(403);
  });

  it('concurrent predictions for the same over: exactly one wins', async () => {
    const f = await newFan();
    const results = await Promise.all(
      ['0-5', '6-10', '11+', '0-5', '6-10'].map((bucket) =>
        api(`/matches/${matchId}/predictions`, { body: { innings: 1, over: 0, bucket }, token: f.token }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  it('lock on first ball, score after the over, leaderboard updates', async () => {
    const fans = await Promise.all([newFan(), newFan(), newFan()]);
    const picks = ['0-5', '6-10', '11+'];
    for (let i = 0; i < 3; i++) {
      expect(
        (await api(`/matches/${matchId}/predictions`, { body: { innings: 1, over: 0, bucket: picks[i] }, token: fans[i].token })).status,
      ).toBe(201);
    }
    expect((await api(`/matches/${matchId}/simulate`, { body: { count: 1 }, token: admin })).status).toBe(201);
    const late = await newFan();
    expect((await api(`/matches/${matchId}/predictions`, { body: { innings: 1, over: 0, bucket: '0-5' }, token: late.token })).status).toBe(
      409,
    );

    // bowl until over 0 is complete
    let st: any;
    for (let i = 0; i < 20; i++) {
      st = (await api(`/matches/${matchId}`)).body.state;
      const o = st.innings[0].overRuns.find((x: any) => x.over === 0);
      if (o?.complete || st.innings[0].wickets >= 10) break;
      await api(`/matches/${matchId}/simulate`, { body: { count: 1 }, token: admin });
    }
    await sleep(500); // scoring runs in an after-ball hook
    const runs = st.innings[0].overRuns.find((x: any) => x.over === 0).runs;
    const bucketIdx = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
    for (let i = 0; i < 3; i++) {
      const mine = (await api(`/matches/${matchId}/predictions/me`, { token: fans[i].token })).body.predictions;
      const expected = i === bucketIdx ? 10 : Math.abs(i - bucketIdx) === 1 ? 3 : 0;
      expect(mine[0].points).toBe(expected);
    }
    const lb = (await api(`/matches/${matchId}/leaderboard`)).body.leaderboard;
    expect(lb[0].points).toBe(10);
  });

  it('scorecard always equals the sum of stored balls', async () => {
    await api(`/matches/${matchId}/simulate`, { body: { count: 30 }, token: admin });
    const balls = (await api(`/matches/${matchId}/balls?since=0`)).body.balls;
    const st = (await api(`/matches/${matchId}`)).body.state;
    for (const inn of st.innings) {
      const ib = balls.filter((b: any) => b.innings === inn.innings);
      expect(inn.runs).toBe(ib.reduce((s: number, b: any) => s + b.runsBat + b.extras, 0));
      expect(inn.wickets).toBe(ib.filter((b: any) => b.wicket).length);
      expect(inn.legalBalls).toBe(ib.filter((b: any) => b.legal).length);
      expect(inn.legalBalls).toBeLessThanOrEqual(12);
    }
    expect(balls.map((b: any) => b.seq)).toEqual(balls.map((_: any, i: number) => i + 1)); // gap-free seq
  });

  it('a finished match rejects more balls and predictions', async () => {
    for (let i = 0; i < 5; i++) await api(`/matches/${matchId}/simulate`, { body: { count: 30 }, token: admin });
    const st = (await api(`/matches/${matchId}`)).body.state;
    expect(st.result).toBeTruthy();
    expect((await api(`/matches/${matchId}/simulate`, { body: { count: 1 }, token: admin })).status).toBe(409);
    const row = (await api('/matches', { token: admin })).body.matches.find((m: any) => m.id === matchId);
    expect(row.status).toBe('finished');
  });

  it('reconnect replay is served from memory for recent balls', async () => {
    const before = (await api('/admin/stats', { token: admin })).body.replay.fromMemory;
    const last = (await api('/matches/demo')).body.state.lastSeq;
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${Math.max(0, last - 3)}`);
    await new Promise((r) =>
      ws.on('message', (raw) => {
        if (JSON.parse(String(raw)).type === 'synced') r(null);
      }),
    );
    ws.close();
    const after = (await api('/admin/stats', { token: admin })).body.replay.fromMemory;
    expect(after).toBeGreaterThan(before); // on the live link a real fan may reconnect in the same second
  });

  it('push: public key is exposed and bad subscriptions are rejected', async () => {
    const k = await api('/push/key');
    expect(typeof k.body.publicKey).toBe('string');
    expect((await api('/push/subscribe', { body: { subscription: { endpoint: 'x' } } })).status).toBe(400);
  });
});
