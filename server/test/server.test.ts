/**
 * Whole servers, started and broken on purpose: failed writes, dropped connections, a
 * database that goes away, a deploy with two servers running, a crash in the middle of
 * an over. Each run uses its own database, created next to DATABASE_URL.
 * Skipped when SKIP_DB is set.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { say, VOICE, type Kind } from '../src/ai/commentary-voice.js';
import { buildMatchState } from '../src/cricket/scorecard.js';

const run = process.env.SKIP_DB ? describe.skip : describe;

/** What a well-behaved model writes about the ball it is told about: a written line with a word of its own in it. Other requests (an innings summary) get nothing useful. */
function trueLine(request: string): string {
  const [, B, W, result] = /Batter: (\S+ \S+)\. Bowler: (\S+ \S+)\. Result: (.*?)\.(?:\s|$)/.exec(request) ?? [];
  if (!result) return 'nothing';
  const [, out, how, F] =
    /^WICKET, (\S+ \S+) is out (caught and bowled|caught|bowled|lbw|stumped|run out)(?: by (\S+ \S+))?/.exec(result) ?? [];
  const kind =
    how ??
    (
      /^(dot|SIX|FOUR|wide|no-ball)/.exec(result)?.[0] ??
      (/leg byes|byes/.exec(result)?.[0].slice(0, -1) || ['', 'one', 'two', 'three'][parseInt(result)])
    ).toLowerCase();
  return VOICE[kind as Kind].map((l) => say(l, { B: out ?? B, W, F }).replace(/ (and|but) /, ' $1 quickly ')).join('\n');
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = new URL(process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz');
const NAME = `krik_test_${process.pid}_${Date.now().toString(36)}`;
const DB_URL = Object.assign(new URL(BASE_URL), { pathname: `/${NAME}` }).toString();
const ADMIN = { email: 'admin@krikbuzz.dev', password: 'Admin@12345' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let outside: pg.Client; // connected to another database, so it survives what we do to ours
let db: pg.Pool;
const kill = () => outside.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [NAME]);

interface Srv {
  url: string;
  ws: string;
  proc: ChildProcess;
  log: () => string;
  exit: Promise<number | null>;
}
const running: Srv[] = [];

async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

async function start(env: Record<string, string> = {}): Promise<Srv> {
  const port = await freePort();
  const proc = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: DB_URL,
      PORT: String(port),
      BALL_INTERVAL_MS: '60',
      DEMO_OVERS: '4',
      ...env,
    } as NodeJS.ProcessEnv,
  });
  let out = '';
  proc.stdout!.on('data', (d) => (out += d));
  proc.stderr!.on('data', (d) => (out += d));
  const srv: Srv = {
    url: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}`,
    proc,
    log: () => out,
    exit: new Promise((r) => proc.once('exit', (code) => r(code))),
  };
  running.push(srv);
  await until(
    async () =>
      await fetch(`${srv.url}/api/health`).then(
        (r) => r.ok,
        () => false,
      ),
    20_000,
    () => `server didn't start:\n${out}`,
  );
  return srv;
}
async function until(ok: () => Promise<boolean> | boolean, ms = 15_000, why: () => string = () => 'timed out') {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(why());
    await sleep(50);
  }
}
const api = async (srv: Srv, p: string, opts: { body?: unknown; token?: string; headers?: Record<string, string>; raw?: string } = {}) => {
  const res = await fetch(`${srv.url}/api${p}`, {
    method: opts.body || opts.raw ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    body: opts.raw ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => ({}))) as any };
};

/** A fan: reconnects with `since`, like the app does, to whichever server `where` says. */
function follow(where: () => Srv, matchId = 'demo', since?: number) {
  const seqs: number[] = [],
    closes: number[] = [];
  let ws: WebSocket | undefined,
    stopped = false;
  const go = () => {
    if (stopped) return;
    const from = seqs.at(-1) ?? since;
    ws = new WebSocket(`${where().ws}/ws?matchId=${matchId}${from === undefined ? '' : `&since=${from}`}`);
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'ball') seqs.push(m.seq);
    });
    ws.on('close', (code) => {
      closes.push(code);
      setTimeout(go, 30);
    });
    ws.on('error', () => {});
  };
  go();
  return {
    seqs,
    closes,
    stop: () => {
      stopped = true;
      ws?.close();
    },
  };
}
/** One socket, everything it is sent, and how it ended. */
function listen(srv: Srv, query: string, ip = '127.0.0.1') {
  const got: any[] = [];
  let code = 0,
    opened = false;
  const ws = new WebSocket(`${srv.ws}/ws?${query}`, { headers: { 'x-forwarded-for': ip } });
  ws.on('open', () => (opened = true));
  ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
  ws.on('close', (c) => (code = c));
  ws.on('error', () => {});
  return { ws, got, code: () => code, opened: () => opened, of: (type: string) => got.filter((m) => m.type === type) };
}
/** A stand-in for Bedrock that writes true lines for whatever ball it is given. */
async function standInAi(delay = 0) {
  const ai = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const text = trueLine(JSON.parse(body).messages.at(-1).content[0].text);
      res.setHeader('content-type', 'application/json');
      setTimeout(() => res.end(JSON.stringify({ output: { message: { content: [{ text }] } } })), delay);
    });
  });
  await new Promise<void>((r) => ai.listen(0, '127.0.0.1', r));
  return {
    env: { BEDROCK_API_KEY: 'test', BEDROCK_BASE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}` },
    close: () => ai.close(),
  };
}
/** Runs off a no-ball, five wides, a run out on the second run: too rare to have lines of their own (1 ball in 70), so the AI isn't asked about them. */
const AI_ASKED = '(CASE WHEN wicket THEN runs_bat + extras = 0 WHEN extra_type IS NOT NULL THEN runs_bat = 0 AND extras = 1 ELSE true END)';
const contiguous = (xs: number[]) => xs.every((x, i) => !i || x === xs[i - 1] + 1);

/** Every stored match must be playable cricket: no ball skipped or repeated, and each innings ends for a reason. */
async function checkMatches() {
  const { rows } = await db.query("SELECT * FROM balls WHERE match_id = 'demo' ORDER BY seq");
  expect(contiguous(rows.map((b) => Number(b.seq)))).toBe(true);
  const last = rows.at(-1);
  for (const key of new Set(rows.map((b) => `${b.cycle}/${b.innings}`))) {
    const [cycle, innings] = key.split('/').map(Number),
      bs = rows.filter((b) => b.cycle === cycle && b.innings === innings);
    let legal = 0,
      runs = 0,
      wickets = 0;
    for (const b of bs) {
      expect(b.over, key).toBe(Math.floor(legal / 6)); // each ball follows the one before
      if (b.legal) legal++;
      expect(b.ball_in_over, key).toBe(b.legal ? ((legal - 1) % 6) + 1 : legal % 6);
      runs += b.runs_bat + b.extras;
      wickets += b.wicket ? 1 : 0;
    }
    if (last.cycle === cycle && last.innings === innings) continue; // still being played
    const first = rows.filter((b) => b.cycle === cycle && b.innings === 1).reduce((n, b) => n + b.runs_bat + b.extras, 0);
    expect(
      legal === 24 || wickets === 10 || (innings === 2 && runs > first),
      `innings ${key} stopped at ${runs}/${wickets} after ${legal} balls`,
    ).toBe(true);
  }
  return rows.length;
}
const ballCount = async () => Number((await db.query("SELECT count(*) AS n FROM balls WHERE match_id = 'demo'")).rows[0].n);

run('servers that get broken on purpose', () => {
  beforeAll(async () => {
    outside = new pg.Client({ connectionString: BASE_URL.toString() });
    await outside.connect();
    await outside.query(`CREATE DATABASE ${NAME}`);
    db = new pg.Pool({ connectionString: DB_URL, max: 2 });
    db.on('error', () => {}); // we kill these connections too
  });
  afterEach(async () => {
    for (const s of running.splice(0)) {
      s.proc.kill('SIGKILL');
      await s.exit;
    }
  });
  afterAll(async () => {
    await db?.end().catch(() => {});
    await outside?.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`).catch(() => {});
    await outside?.end();
  });

  it('failed writes, dropped connections and a database that goes away delay balls, but never lose one', async () => {
    const srv = await start();
    // A switch that makes every ball fail to store, as a full disk or a timeout would.
    await db.query(`CREATE OR REPLACE FUNCTION fail_on_purpose() RETURNS trigger AS $$ BEGIN
      IF EXISTS (SELECT 1 FROM settings WHERE key = 'fail' AND value = 'on') THEN RAISE EXCEPTION 'failing on purpose'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.query('CREATE OR REPLACE TRIGGER fail_on_purpose BEFORE INSERT ON balls FOR EACH ROW EXECUTE FUNCTION fail_on_purpose()');
    const fan = follow(() => srv, 'demo', 0);
    const flip = (v: string) =>
      db.query("INSERT INTO settings (key, value) VALUES ('fail', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [v]);
    for (let i = 0; i < 4; i++) {
      await sleep(500);
      await flip('on');
      await sleep(250);
      await flip('off');
    }
    expect(srv.log()).toContain('failing on purpose');
    for (let i = 0; i < 3; i++) {
      await sleep(400);
      await kill();
    }

    // The database refuses everybody for two seconds: the API says so, and the server stays up.
    await outside.query(`ALTER DATABASE ${NAME} WITH ALLOW_CONNECTIONS false`);
    await kill();
    const [down, health] = await Promise.all([api(srv, '/matches'), api(srv, '/health')]);
    await sleep(1200);
    // Whoever opens the page meanwhile still sees the match; a fan who asks for new balls is told the truth.
    const [page, poll] = await Promise.all([api(srv, '/matches/demo?balls=1'), api(srv, '/matches/demo/balls?since=0')]);
    expect(page.status).toBe(200);
    expect(page.body.balls.length + page.body.state.lastSeq).toBeGreaterThan(5);
    expect(page.headers.get('content-encoding')).toBe('gzip'); // every visitor gets this one, so it is sent small
    expect(poll.status).toBe(503);
    await sleep(800);
    await outside.query(`ALTER DATABASE ${NAME} WITH ALLOW_CONNECTIONS true`);
    expect(down.status).toBe(503);
    expect(down.headers.get('retry-after')).toBeTruthy();
    expect(health.status).toBe(200);

    const before = await ballCount();
    await until(
      async () => (await ballCount()) > before + 80,
      20_000,
      () => srv.log().slice(-2000),
    );
    expect(srv.proc.exitCode).toBeNull();
    await sleep(300);
    fan.stop();
    expect(await checkMatches()).toBeGreaterThan(100);
    expect(contiguous(fan.seqs)).toBe(true);
    expect(fan.seqs[0]).toBe(1);
    expect(fan.closes.filter((c) => c === 1006)).toEqual([]); // no fan was cut off by a crash
  }, 60_000);

  it('a deploy: the new server takes the match over while the old one still runs, and no fan misses a ball', async () => {
    const old = await start();
    let now = old;
    const fan = follow(() => now);
    await until(() => fan.seqs.length > 10);
    const fresh = await start();
    now = fresh; // the host sends new connections to the new server
    const newcomer = follow(() => fresh);
    await until(
      () => fresh.log().includes('drives the demo match'),
      10_000,
      () => `old:\n${old.log()}\nnew:\n${fresh.log()}`,
    );
    expect(old.proc.exitCode).toBeNull();
    const at = fan.seqs.length;
    await until(() => fan.seqs.length > at + 40 && newcomer.seqs.length > 40);
    expect(fan.closes).toContain(1012); // told to reconnect, not dropped
    // The old server is told to stop. The match goes on.
    old.proc.kill('SIGTERM');
    expect(await old.exit).toBe(0);
    const n = newcomer.seqs.length;
    await until(() => newcomer.seqs.length > n + 20);
    fan.stop();
    newcomer.stop();
    expect(contiguous(fan.seqs)).toBe(true);
    expect(contiguous(newcomer.seqs)).toBe(true);
    await checkMatches();
  }, 60_000);

  it('a fan who reaches the new server before it can ask for the match gets it all the same', async () => {
    const old = await start();
    await until(() => old.log().includes('drives the demo match'));
    // The new server gets its number late, so what its one fan sets off on arrival comes to nothing.
    await db.query(
      `CREATE OR REPLACE FUNCTION slow_birth() RETURNS trigger AS $$ BEGIN IF NEW.key = 'instances' THEN PERFORM pg_sleep(1.5); END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
    );
    await db.query('CREATE OR REPLACE TRIGGER slow_birth BEFORE UPDATE ON settings FOR EACH ROW EXECUTE FUNCTION slow_birth()');
    const fresh = await start(),
      fan = follow(() => fresh);
    await until(
      () => fresh.log().includes('drives the demo match'),
      10_000,
      () => `old:\n${old.log()}\nnew:\n${fresh.log()}`,
    );
    await db.query('DROP TRIGGER slow_birth ON settings');
    const n = fan.seqs.length;
    await until(() => fan.seqs.length > n + 20);
    fan.stop();
    expect(contiguous(fan.seqs)).toBe(true);
  }, 40_000);

  it('polling a server that is no longer the one bowling still brings every ball', async () => {
    const other = await start({ BALL_INTERVAL_MS: '200' });
    await until(() => other.log().includes('drives the demo match'));
    const bowling = await start({ BALL_INTERVAL_MS: '200' });
    await api(bowling, '/matches/demo'); // its first fan: it takes the match over
    await until(
      () => bowling.log().includes('drives the demo match'),
      10_000,
      () => `${other.log()}\n${bowling.log()}`,
    );
    const seqs: number[] = [];
    let since = (await api(other, '/matches/demo')).body.state.lastSeq,
      late = 0;
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      const { balls } = (await api(other, `/matches/demo/balls?since=${since}`)).body;
      for (const b of balls) {
        seqs.push(b.seq);
        since = b.seq;
        late = Math.max(late, Date.now() - Date.parse(b.createdAt));
      }
      await sleep(100);
    }
    expect(other.log().match(/drives the demo match/g)).toHaveLength(1);
    expect(seqs.length).toBeGreaterThan(15);
    expect(contiguous(seqs)).toBe(true);
    expect(late).toBeLessThan(1700);
    const state = (await api(other, '/matches/demo?balls=1')).body;
    expect(state.state).toEqual(
      buildMatchState('demo', state.state.cycle, state.match.teams, state.match.oversPerInnings, state.balls, state.state.lastSeq),
    );
  }, 40_000);

  it('a fan whose network blocks WebSockets gets the chat, the points and the commentary with the balls, each once', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    const admin = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const fan = (await api(srv, '/auth/signup', { body: { email: `p${Date.now()}@contract.test`, password: 'secret123', name: 'Meera' } }))
      .body.token;
    const id = (await api(srv, '/matches', { body: { overs: 2 }, token: admin })).body.match.id as string;
    const seqs: number[] = [],
      events: any[] = [];
    let after = 0;
    const poll = async () => {
      const r = (await api(srv, `/matches/${id}/balls?since=${seqs.at(-1) ?? 0}&after=${after}`)).body;
      seqs.push(...r.balls.map((b: any) => b.seq));
      events.push(...r.events);
      after = r.at;
      return r;
    };
    expect(Object.keys((await api(srv, `/matches/${id}/balls?since=0`)).body)).toEqual(['balls']); // the contract's own reply stays as it is
    expect(await poll()).toMatchObject({ balls: [], events: [], again: true, chat: 0 }); // the first time: read everything once more
    expect((await api(srv, `/matches/${id}/predictions`, { body: { innings: 1, over: 0, bucket: '6-10' }, token: fan })).status).toBe(201);
    const said = (await api(srv, `/matches/${id}/chat`, { body: { text: 'Come on!' }, token: fan })).body.message;
    expect(await poll()).not.toHaveProperty('again');
    expect(events).toEqual([{ type: 'chat', message: said }]);
    for (let i = 0; i < 9; i++) {
      await api(srv, `/matches/${id}/simulate`, { body: { count: 1 }, token: admin });
      await poll();
    }
    await until(async () => {
      await poll();
      return (
        events.some((e) => e.type === 'leaderboard') && new Set(events.filter((e) => e.type === 'commentary').map((e) => e.seq)).size === 9
      );
    });
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(events.filter((e) => e.type === 'over_scored')).toMatchObject([{ innings: 1, over: 0, scored: 1 }]);
    expect(events.find((e) => e.type === 'leaderboard').leaderboard).toMatchObject([{ name: 'Meera', predictions: 1 }]);
    expect(events.filter((e) => e.type === 'chat')).toHaveLength(1);
    expect((await poll()).events).toEqual([]);
    // Away for longer than the server remembers, or on a server that has just started: said plainly.
    after = 1;
    expect(await poll()).toMatchObject({ events: [], again: true, chat: said.id });
    // A page that opens its socket after somebody wrote is told that there is a message it may not have.
    const ws = new WebSocket(`${srv.ws}/ws?matchId=${id}&since=9`),
      synced = await new Promise<any>((ok) =>
        ws.on('message', (raw) => {
          const m = JSON.parse(String(raw));
          if (m.type === 'synced') ok(m);
        }),
      );
    ws.close();
    expect(synced).toMatchObject({ lastSeq: 9, chat: said.id });
  }, 30_000);

  it('a crowd does not hold up the match: 150 fans polling, opening the page and predicting, with the database 40 ms away', async () => {
    const far = createServer((c) => {
      const s = connect(Number(BASE_URL.port || 5432), BASE_URL.hostname);
      const pipe = (a: Socket, b: Socket) => {
        a.on('data', (d) =>
          setTimeout(() => {
            if (!b.destroyed) b.write(d);
          }, 20),
        );
        a.on('close', () => b.destroy());
        a.on('error', () => {});
      };
      pipe(c, s);
      pipe(s, c);
    }).listen(0, '127.0.0.1');
    await new Promise((r) => far.once('listening', r));
    try {
      const srv = await start({
        DATABASE_URL: Object.assign(new URL(DB_URL), {
          hostname: '127.0.0.1',
          port: String((far.address() as AddressInfo).port),
        }).toString(),
        BALL_INTERVAL_MS: '400',
        DEMO_OVERS: '10',
        READS_PER_SECOND: '100000',
      });
      const tokens = (
        await db.query(
          "INSERT INTO users (email, name, password_hash) SELECT 'crowd' || g || '@contract.test', 'Crowd ' || g, 'x' FROM generate_series(1, 150) g RETURNING id",
        )
      ).rows.map((r) => jwt.sign({ sub: r.id, role: 'fan' }, 'dev-only-secret-change-me'));
      const arrivals: { at: number; late: number }[] = [];
      const ws = new WebSocket(`${srv.ws}/ws?matchId=demo`);
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'ball') arrivals.push({ at: Date.now(), late: Date.now() - Date.parse(m.createdAt) });
      });
      await until(() => arrivals.length > 3);
      arrivals.length = 0;
      const codes: number[] = [],
        end = Date.now() + 6000;
      let slowest = 0;
      await Promise.all(
        tokens.map(async (token, i) => {
          await sleep(i * 3);
          while (Date.now() < end) {
            const t = Date.now(),
              { state } = (await api(srv, '/matches/demo?balls=1')).body,
              n = state.nextOver;
            const rs = await Promise.all([
              api(srv, `/matches/demo/balls?since=${Math.max(0, state.lastSeq - 12)}`),
              api(srv, '/matches/demo/leaderboard', { token }),
              api(srv, '/matches/demo/chat'),
              api(srv, '/matches/demo/predictions/me', { token }),
              n
                ? api(srv, '/matches/demo/predictions', {
                    token,
                    body: { innings: n.innings, over: n.over, bucket: '6-10', cycle: state.cycle },
                  })
                : { status: 409 },
            ]);
            codes.push(...rs.map((r) => r.status));
            slowest = Math.max(slowest, Date.now() - t);
            await sleep(700);
          }
        }),
      );
      ws.close();
      const waits = arrivals.slice(1).map((a, i) => a.at - arrivals[i].at);
      expect(codes.length, 'a slow machine manages three rounds each, a fast one six').toBeGreaterThanOrEqual(3 * 5 * tokens.length);
      expect(codes.filter((c) => ![200, 201, 409].includes(c))).toEqual([]);
      expect(codes.filter((c) => c === 201).length).toBeGreaterThan(100);
      expect(arrivals.length).toBeGreaterThan(12);
      expect(Math.max(...waits), 'longest wait between balls').toBeLessThan(1000);
      expect(Math.max(...arrivals.map((a) => a.late)), 'latest ball').toBeLessThan(600);
      expect(slowest, 'slowest round of requests').toBeLessThan(3000);
    } finally {
      far.close();
    }
  }, 60_000);

  it('one address can only take so much: requests, long histories and sockets are limited, and nobody else notices', async () => {
    const srv = await start({ READS_PER_SECOND: '40', SOCKETS_PER_ADDRESS: '5', BALL_INTERVAL_MS: '1000' });
    const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });
    // Five seconds' worth at once is a crowd arriving; more than that has to wait.
    const burst = await Promise.all(Array.from({ length: 300 }, () => api(srv, '/matches/demo', from('203.0.113.9'))));
    const served = burst.filter((r) => r.status === 200).length;
    expect(served).toBeGreaterThanOrEqual(200);
    expect(served).toBeLessThan(250);
    const refused = burst.filter((r) => r.status === 429);
    expect(refused).toHaveLength(300 - served);
    expect(Number(refused[0].headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await api(srv, '/matches/demo', from('203.0.113.10'))).status).toBe(200);
    expect((await api(srv, '/health', from('203.0.113.9'))).status).toBe(200);
    await sleep(1100);
    expect((await api(srv, '/matches/demo', from('203.0.113.9'))).status).toBe(200); // a second later it is fine again

    const socket = (ip: string) =>
      new Promise<WebSocket | string>((ok) => {
        const ws = new WebSocket(`${srv.ws}/ws?matchId=demo`, from(ip));
        ws.on('open', () => ok(ws));
        ws.on('error', (e) => ok(e.message));
      });
    const open = await Promise.all(Array.from({ length: 8 }, () => socket('203.0.113.9')));
    const mine = open.filter((s) => typeof s !== 'string') as WebSocket[];
    expect(mine).toHaveLength(5);
    expect(open.filter((s) => typeof s === 'string').every((s) => String(s).includes('429'))).toBe(true);
    const other = await socket('203.0.113.10');
    expect(typeof other).not.toBe('string');
    mine[0].close();
    await sleep(200);
    expect(typeof (await socket('203.0.113.9'))).not.toBe('string'); // room again
    for (const s of running.at(-1) === srv ? [...mine, other as WebSocket] : []) s.terminate();

    // Another 1,100 balls, so that asking for all of them is a long history.
    await db.query(`WITH m AS (UPDATE matches SET last_seq = last_seq + 1100, cycle = cycle + 1 WHERE id = 'demo' RETURNING last_seq, cycle)
      INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler) SELECT 'demo', m.last_seq - 1100 + g, m.cycle - 1, 2, 3, 6, true, 'Mumbai Mavericks', 'A', 'B', 'C' FROM m, generate_series(1, 1100) g`);
    await sleep(1500);
    const all = [];
    for (let i = 0; i < 25; i++) {
      all.push((await api(srv, '/matches/demo/balls?since=0', from('203.0.113.11'))).status);
      if (i === 12) await sleep(900);
    }
    expect(all.filter((s) => s === 200)).toHaveLength(20);
    expect(all.filter((s) => s === 429)).toHaveLength(5);
    const last = (await api(srv, '/matches/demo', from('203.0.113.12'))).body.state.lastSeq;
    expect((await api(srv, `/matches/demo/balls?since=${last - 12}`, from('203.0.113.11'))).status).toBe(200); // ordinary polling goes on
    // That stretch isn't playable cricket, so later tests start from a clean match.
    srv.proc.kill('SIGKILL');
    await srv.exit;
    await db.query("DELETE FROM matches WHERE id = 'demo'");
  }, 40_000);

  it('one address can only be sent so much data, over HTTP and sockets together, and nobody else notices', async () => {
    const srv = await start({ DATA_PER_ADDRESS_MB: '0.4', DATA_PER_ADDRESS_A_DAY_MB: '1', BALL_INTERVAL_MS: '200' });
    const a = '203.0.113.20',
      b = '203.0.113.21',
      from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });
    const mine = listen(srv, 'matchId=demo', a),
      other = listen(srv, 'matchId=demo', b);
    await until(() => mine.of('ball').length > 1);
    let got = 0,
      refused: any;
    for (let i = 0; i < 500 && !refused; i++) {
      const r = await fetch(`${srv.url}/api/matches/demo/balls?since=0`, from(a)),
        text = await r.text();
      if (r.status === 429) refused = { retry: Number(r.headers.get('retry-after')), ...JSON.parse(text) };
      else got += text.length;
      await sleep(20);
    }
    expect(refused.error).toMatch(/too much data/i);
    expect(refused.retry).toBeGreaterThan(60);
    expect(got).toBeGreaterThan(200_000);
    expect(got).toBeLessThan(500_000);
    await until(() => mine.code() === 1013); // its socket ends with the next ball
    const again = listen(srv, 'matchId=demo', a);
    await sleep(300);
    expect(again.opened()).toBe(false);
    // Whoever goes on asking gets no answer at all in the end: even saying no costs data.
    const answers = [];
    for (let i = 0; i < 80; i++)
      answers.push(
        await fetch(`${srv.url}/`, from(a)).then(
          (r) => r.status,
          () => 'cut',
        ),
      );
    expect(answers.filter((x) => x === 429).length).toBeGreaterThan(40);
    expect(answers.at(-1)).toBe('cut');
    expect(new Set(answers)).toEqual(new Set([429, 'cut']));
    // Everybody else goes on, and the host's own health check is never refused.
    expect((await api(srv, '/matches/demo', from(b))).status).toBe(200);
    expect((await api(srv, '/health', from(a))).status).toBe(200);
    const n = other.of('ball').length;
    await until(() => other.of('ball').length > n + 2);
    expect(contiguous(other.of('ball').map((m) => m.seq))).toBe(true);
    other.ws.terminate();
  }, 40_000);

  it("when the month's data is nearly gone, the site gets thrifty and stays up", async () => {
    const key = `sent ${new Date().toISOString().slice(0, 7)}`;
    await db.query("INSERT INTO settings (key, value) VALUES ($1, '4900000000') ON CONFLICT (key) DO UPDATE SET value = '4900000000'", [
      key,
    ]);
    const srv = await start({ TRAFFIC_A_MONTH_MB: '4500', DATA_PER_ADDRESS_MB: '20', BALL_INTERVAL_MS: '200' });
    try {
      const token = (await api(srv, '/auth/login', { body: { email: 'admin@krikbuzz.dev', password: 'Admin@12345' } })).body.token;
      const { traffic } = (await api(srv, '/admin/stats', { token })).body;
      expect(traffic).toMatchObject({ allowance: 4_500_000_000, share: 0.02 });
      expect(traffic.sent).toBeGreaterThanOrEqual(4_900_000_000);
      const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });
      // A fan opens the page and watches; somebody who takes megabytes is stopped at a fiftieth of the usual share.
      const fan = listen(srv, 'matchId=demo', '203.0.113.31');
      await until(() => fan.of('ball').length > 1);
      let got = 0,
        status = 200;
      for (let i = 0; i < 1000 && status === 200; i++) {
        const r = await fetch(`${srv.url}/api/matches/demo/balls?since=0`, from('203.0.113.30'));
        status = r.status;
        if (status === 200) got += (await r.text()).length;
        await sleep(10);
      }
      expect(status).toBe(429);
      expect(got).toBeLessThan(600_000);
      expect((await api(srv, '/matches/demo', from('203.0.113.31'))).status).toBe(200);
      const n = fan.of('ball').length;
      await until(() => fan.of('ball').length > n + 2);
      fan.ws.terminate();
    } finally {
      srv.proc.kill('SIGTERM');
      await srv.exit;
      const { rows } = await db.query('DELETE FROM settings WHERE key = $1 RETURNING value', [key]);
      expect(Number(rows[0].value)).toBeGreaterThanOrEqual(4_900_000_000); // saved once more on the way out
    }
  }, 60_000);

  it('an unknown match is refused before the socket opens, and a socket it closes is really closed', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    /** A client that reads, and never answers a closing frame. */
    const quiet = async (path: string, frames = Buffer.alloc(0)) => {
      const got: Buffer[] = [],
        asked = Date.now(),
        s = connect(Number(new URL(srv.url).port), '127.0.0.1');
      s.write(
        `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
      );
      s.on('data', (d) => got.push(d));
      s.on('error', () => {});
      s.on('data', () => frames.length && got.length === 1 && s.write(frames));
      await new Promise((r) => s.on('close', r));
      return { said: Buffer.concat(got), ms: Date.now() - asked };
    };
    const unknown = await quiet('/ws?matchId=nope&since=0');
    expect(unknown.said.toString()).toMatch(/^HTTP\/1\.1 404 Not Found\r\n[^]*\r\n\r\n\{"error":"match not found"\}$/);
    const ping = Buffer.from([0x81, 0x82, 0, 0, 0, 0, 0x7b, 0x7d]); // "{}", with a mask of zeros
    const flood = await quiet('/ws?matchId=demo', Buffer.concat(Array(25).fill(ping)));
    expect(flood.said.includes(Buffer.from([0x88, 2 + 'too many messages'.length, 1008 >> 8, 1008 & 255]))).toBe(true);
    expect(
      [unknown.ms, flood.ms].every((ms) => ms < 5_000),
      `${unknown.ms} ms, ${flood.ms} ms`,
    ).toBe(true);
  });

  it('a socket is answered as often as the page asks, and closed when it never stops', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    const page = listen(srv, 'matchId=demo'),
      flood = listen(srv, 'matchId=demo'),
      pings = listen(srv, 'matchId=demo');
    await until(() => [page, flood, pings].every((s) => s.of('synced').length));
    page.ws.send(JSON.stringify({ type: 'ping', t: 12345 }));
    page.ws.send(JSON.stringify({ type: 'ping', t: 'x'.repeat(3000) })); // nothing a stranger sends comes back to him
    page.ws.send('not json');
    page.ws.send(JSON.stringify({ type: 'chat', text: 'hello' }));
    for (let i = 0; i < 200; i++) {
      flood.ws.send(JSON.stringify({ type: 'ping', t: i }));
      pings.ws.ping();
    }
    await until(() => flood.code() !== 0 && pings.code() !== 0 && page.of('pong').length === 2);
    expect(flood.code()).toBe(1008);
    expect(pings.code()).toBe(1008);
    expect(flood.of('pong')).toHaveLength(20);
    const [first, second] = page.of('pong');
    expect(first).toMatchObject({ t: 12345, now: expect.any(Number) });
    expect(second).toEqual({ type: 'pong', now: expect.any(Number) });
    expect(page.ws.readyState).toBe(WebSocket.OPEN);
    page.ws.close();
  }, 30_000);

  it('the public admin login adds 20 balls a minute to the demo at most, counted in balls and for each address', async () => {
    const srv = await start({ BALL_INTERVAL_MS: '2500', RENDER: 'true' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const bowl = async (count: number, ip = '203.0.113.1') => {
      const r = await api(srv, '/matches/demo/simulate', { body: { count }, token, headers: { 'cf-connecting-ip': ip } });
      if (r.status !== 201) return r.status;
      expect(!!r.body.note).toBe(r.body.balls.length < count); // more than is allowed is bowled as far as it is, and the reply says so
      return r.body.balls.length;
    };
    expect([await bowl(12), await bowl(6), await bowl(6), await bowl(6), await bowl(1)]).toEqual([6, 6, 6, 2, 429]);
    // Somebody else with the same login can still bowl, but not everybody without end.
    expect([await bowl(6, '203.0.113.2'), await bowl(6, '203.0.113.3')]).toEqual([6, 6]);
    for (const ip of ['203.0.113.2', '203.0.113.3']) for (let i = 0; i < 3; i++) await bowl(6, ip);
    expect(await bowl(6, '203.0.113.4')).toBe(429);
    const id = (await api(srv, '/matches', { body: { overs: 10 }, token })).body.match.id; // a match of one's own has no such limit
    expect((await api(srv, `/matches/${id}/simulate`, { body: { count: 30 }, token })).body.balls).toHaveLength(30);
  }, 40_000);

  it('test matches cannot take the AI lines away from the demo', async () => {
    const ai = await standInAi();
    try {
      const srv = await start({ ...ai.env, COMMENTARY_PER_MINUTE: '40', BALL_INTERVAL_MS: '1000' });
      const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token,
        id = (await api(srv, '/matches', { body: { overs: 20 }, token })).body.match.id;
      const lines = async (match: string, after = 0) =>
        (
          await db.query(
            `SELECT commentary_source AS s FROM balls WHERE match_id = $1 AND seq > $2 AND commentary IS NOT NULL AND (match_id <> 'demo' OR ${AI_ASKED}) ORDER BY seq`,
            [match, after],
          )
        ).rows.map((r) => r.s);
      for (let i = 0; i < 60; i++) await api(srv, `/matches/${id}/simulate`, { body: { count: 1 }, token });
      await until(async () => (await lines(id)).length === 60);
      const own = (await lines(id)).filter((s) => s === 'ai').length;
      expect(own).toBeGreaterThan(10);
      expect(own).toBeLessThan(30); // half of forty, and what came back meanwhile
      const from = Number((await db.query("SELECT last_seq FROM matches WHERE id = 'demo'")).rows[0].last_seq),
        fan = listen(srv, 'matchId=demo');
      await until(async () => (await lines('demo', from)).length >= 3);
      expect((await lines('demo', from)).slice(0, 3)).toEqual(['ai', 'ai', 'ai']);
      fan.ws.terminate();
    } finally {
      ai.close();
    }
  }, 60_000);

  it('everybody on one address together may write 40 messages in 10 s, whatever accounts they make', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false', CHAT_PER_ADDRESS: '8' });
    const fans = await Promise.all(
      Array.from(
        { length: 4 },
        async (_, i) =>
          (
            await api(srv, '/auth/signup', {
              body: { email: `crowd${i}.${Date.now()}@contract.test`, password: 'secret123', name: `Fan ${i}` },
            })
          ).body.token as string,
      ),
    );
    const write = async (token: string, ip: string) =>
      await api(srv, '/matches/demo/chat', {
        body: { text: `Good ball ${Math.random().toString(36).slice(2, 7)}` },
        token,
        headers: { 'x-forwarded-for': ip },
      });
    // One fan who doesn't stop meets his own limit, and that doesn't use up the others' share.
    const loud = [];
    for (let i = 0; i < 12; i++) loud.push((await write(fans[0], '203.0.113.30')).status);
    expect(loud).toEqual([...Array(5).fill(201), ...Array(7).fill(429)]);
    expect([
      (await write(fans[1], '203.0.113.30')).status,
      (await write(fans[1], '203.0.113.30')).status,
      (await write(fans[2], '203.0.113.30')).status,
    ]).toEqual([201, 201, 201]);
    const full = await write(fans[3], '203.0.113.30');
    expect(full.status).toBe(429);
    expect(full.body.error).toMatch(/this network/);
    expect(full.body.retryAfterMs).toBeGreaterThan(0);
    expect((await write(fans[3], '203.0.113.31')).status).toBe(201);
  }, 30_000);

  it('a week of balls: a `since` from long ago gets the newest 5,000 without a gap, and the older ones page by page', async () => {
    const quiet = await start({ RUN_SIMULATOR: 'false' });
    quiet.proc.kill('SIGKILL');
    await quiet.exit; // the tables and the demo are there
    await db.query(`WITH m AS (UPDATE matches SET last_seq = last_seq + 12000, cycle = cycle + 100 WHERE id = 'demo' RETURNING last_seq, cycle)
      INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler)
      SELECT 'demo', m.last_seq - 12000 + g, m.cycle - 101 + (g - 1) / 120 + 1, 1 + ((g - 1) / 60) % 2, ((g - 1) / 6) % 10, 1 + (g - 1) % 6, true, 'Mumbai Mavericks', 'A B', 'C D', 'E F' FROM m, generate_series(1, 12000) g`);
    try {
      const srv = await start({ BALL_INTERVAL_MS: '300' });
      const last = (await api(srv, '/matches/demo')).body.state.lastSeq;
      const fan = listen(srv, `matchId=demo&since=${last - 4900}`); // away for three hours
      await until(() => fan.of('synced').length > 0 && fan.of('ball').length > 4902);
      const hello = fan.of('hello')[0],
        seqs = fan.of('ball').map((b) => b.seq);
      expect(hello.firstSeq).toBe(last - 4899);
      expect(seqs[0]).toBe(hello.firstSeq);
      expect(contiguous(seqs)).toBe(true);
      const synced = fan.of('synced')[0],
        upTo = fan.got
          .slice(0, fan.got.indexOf(synced))
          .filter((m) => m.type === 'ball')
          .at(-1).seq; // every ball so far, then "synced"
      expect(synced.lastSeq).toBe(upTo);
      expect(upTo).toBeGreaterThanOrEqual(hello.lastSeq);
      const near = listen(srv, `matchId=demo&since=${hello.lastSeq - 7}`);
      await until(() => near.of('synced').length > 0);
      expect(near.of('hello')[0].firstSeq).toBe(hello.lastSeq - 6);
      expect(near.of('ball')[0].seq).toBe(hello.lastSeq - 6);
      // Fifty who ask for everything (`since=0`, older than our memory): nobody is refused, all start at the same ball.
      const all50 = Array.from({ length: 50 }, () => listen(srv, 'matchId=demo&since=0', '203.0.113.60'));
      await until(() => all50.every((f) => f.of('synced').length > 0 && f.of('ball').at(-1).seq > last + 20));
      const starts = new Set(all50.map((f) => f.of('ball')[0].seq));
      expect(starts.size).toBeLessThanOrEqual(2); // two, if a new match began while they came
      for (const f of all50) {
        const got = f.of('ball').map((b) => b.seq);
        expect(got[0]).toBe(f.of('hello')[0].firstSeq);
        expect(contiguous(got)).toBe(true);
        expect(got.length).toBeGreaterThan(100); // the match before this one, at least
        expect(got.length).toBeLessThan(600);
        f.ws.terminate();
      }
      // Fans who were away longer than an hour, more than the allowance on one address: the last ones wait, all get every ball.
      const behind = last - 1500,
        crowd = Array.from({ length: 24 }, () => listen(srv, `matchId=demo&since=${behind}`, '203.0.113.61'));
      await until(() => crowd.filter((f) => f.of('synced').length > 0).length >= 20);
      await until(() => crowd.every((f) => f.of('synced').length > 0), 15_000);
      for (const f of crowd) {
        const got = f.of('ball').map((b) => b.seq);
        expect(got[0]).toBe(behind + 1);
        expect(contiguous(got)).toBe(true);
        f.ws.terminate();
      }
      // And over HTTP: the first twenty get 5,000 balls, the rest a shorter answer, with the way to the older ones.
      const answers = await Promise.all(
        Array.from({ length: 30 }, () =>
          api(srv, '/matches/demo/balls?since=0', { headers: { 'x-forwarded-for': '203.0.113.62' } } as any),
        ),
      );
      expect(answers.every((r) => r.status === 200 && r.body.older && contiguous(r.body.balls.map((b: any) => b.seq)))).toBe(true);
      expect(answers.filter((r) => r.body.balls.length >= 5000)).toHaveLength(20);
      expect(answers.filter((r) => r.body.balls.length < 600)).toHaveLength(10);
      // The same over HTTP: the newest first, and `older` leads to the rest.
      const pages: number[][] = [];
      let url: string | undefined = '/matches/demo/balls?since=0';
      let refused = 0;
      while (url && pages.length < 20) {
        const r: any = await api(srv, url);
        // Old pages are read slowly on purpose, so they can't hold up the live feed: six in 10 s for one address.
        if (r.status === 429) {
          refused++;
          expect(pages.length).toBe(7);
          await sleep(r.body.retryAfterMs + 50);
          continue;
        }
        expect(r.status).toBe(200);
        pages.push(r.body.balls.map((b: any) => b.seq));
        url = r.body.older?.replace('/api', '');
      }
      const stored = (await db.query("SELECT min(seq)::int AS first FROM balls WHERE match_id = 'demo'")).rows[0].first,
        all = pages.reverse().flat();
      expect(refused).toBe(1);
      expect(pages.length).toBeGreaterThanOrEqual(8);
      expect(pages.at(-1)!.length).toBeGreaterThanOrEqual(5000);
      expect(pages.at(-2)).toHaveLength(1000);
      expect(all[0]).toBe(stored);
      expect(contiguous(all)).toBe(true);
      expect(all.length).toBeGreaterThan(12_000);
      expect(Object.keys((await api(srv, `/matches/demo/balls?since=${all.at(-1)! - 5}`)).body)).toEqual(['balls']);
      expect((await api(srv, '/matches/demo/balls?since=0&before=x')).status).toBe(400);
      fan.ws.terminate();
      near.ws.terminate();
    } finally {
      // those balls aren't cricket: later tests start from a clean match
      for (const s of running) {
        s.proc.kill('SIGKILL');
        await s.exit;
      }
      await db.query("DELETE FROM matches WHERE id = 'demo'");
    }
  }, 60_000);

  it('a server that freezes without dying loses the match to the one that waits, and wakes up as a spare', async () => {
    const newest = async () => (await db.query("SELECT max(seq)::int AS n FROM balls WHERE match_id = 'demo'")).rows[0].n as number;
    const frozen = await start({ BALL_INTERVAL_MS: '500', DEMO_OVERS: '20' });
    await until(() => frozen.log().includes('drives the demo match'));
    const spare = await start({ BALL_INTERVAL_MS: '500', DEMO_OVERS: '20' });
    frozen.proc.kill('SIGSTOP');
    try {
      await sleep(1000);
      const stopped = await newest();
      await until(
        () => spare.log().includes('drives the demo match'),
        40_000,
        () => spare.log(),
      );
      await until(async () => (await newest()) >= stopped + 6);
      expect(spare.log()).toContain('has stopped bowling');
      const seqs = (await db.query("SELECT seq::int AS n FROM balls WHERE match_id = 'demo' AND seq > $1 ORDER BY seq", [stopped - 3]))
        .rows;
      expect(seqs.map((r, k) => r.n - k)).toEqual(seqs.map(() => Math.max(1, stopped - 2))); // not one missing
    } finally {
      frozen.proc.kill('SIGCONT');
    }
    await until(
      () => frozen.log().includes('lost the database lock'),
      20_000,
      () => frozen.log(),
    );
    const before = await newest();
    await sleep(3_000);
    expect((await newest()) - before).toBeLessThanOrEqual(8); // one of them bowls, not both
    expect(frozen.proc.exitCode).toBeNull();
  }, 90_000);

  it('SIGTERM: fans are told, the match is freed for the next server, and the process ends', async () => {
    const srv = await start();
    const fan = follow(() => srv);
    await until(() => fan.seqs.length > 3);
    const t = Date.now();
    srv.proc.kill('SIGTERM');
    expect(await srv.exit).toBe(0);
    expect(Date.now() - t).toBeLessThan(5000);
    fan.stop();
    expect(fan.closes[0]).toBe(1012);
    const next = await start();
    await until(() => next.log().includes('drives the demo match'), 3000);
    await checkMatches();
  }, 40_000);

  it('an over that finished just before a crash still gets its points on the next start', async () => {
    const srv = await start();
    await until(async () => (await ballCount()) > 60);
    srv.proc.kill('SIGKILL');
    await srv.exit;
    const user = (
      await db.query("INSERT INTO users (email, name, password_hash) VALUES ('crash@contract.test', 'Crash Fan', 'x') RETURNING id")
    ).rows[0].id;
    const over = (
      await db.query(
        "SELECT cycle, innings, over, SUM(runs_bat + extras)::int AS runs FROM balls WHERE match_id = 'demo' GROUP BY 1,2,3 HAVING bool_or(legal AND ball_in_over = 6) ORDER BY 1 DESC, 2 DESC, 3 DESC LIMIT 1",
      )
    ).rows[0];
    const add = (innings: number, o: number, cycle: number) =>
      db.query("INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket) VALUES ($1,'demo',$2,$3,$4,$5)", [
        user,
        cycle,
        innings,
        o,
        over.runs <= 5 ? '0-5' : over.runs <= 10 ? '6-10' : '11+',
      ]);
    await add(over.innings, over.over, over.cycle);
    await add(2, 3, 0); // a match that no longer exists: this over will never be bowled
    await start();
    const mine = async () =>
      (await db.query('SELECT cycle, points, voided FROM predictions WHERE user_id = $1 ORDER BY cycle', [user])).rows;
    await until(async () => (await mine()).every((p) => p.points !== null || p.voided), 8000);
    expect(await mine()).toEqual([
      { cycle: 0, points: null, voided: true },
      { cycle: over.cycle, points: 10, voided: false },
    ]);
  }, 40_000);

  it('a ball stored without being broadcast is still delivered, before the next one', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const id = (await api(srv, '/matches', { body: { overs: 5 }, token })).body.match.id;
    const fan = follow(() => srv, id);
    await sleep(300);
    await api(srv, `/matches/${id}/simulate`, { body: { count: 2 }, token });
    // Another server stores a ball that this one never hears about.
    await db.query(
      `WITH m AS (UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq)
      INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler, runs_bat, extras, wicket)
      SELECT b.match_id, m.last_seq, b.cycle, b.innings, b.over, b.ball_in_over, false, b.batting_team, b.batter, b.non_striker, b.bowler, 0, 1, false FROM balls b, m WHERE b.match_id = $1 ORDER BY b.seq DESC LIMIT 1`,
      [id],
    );
    await api(srv, `/matches/${id}/simulate`, { body: { count: 2 }, token });
    await until(() => fan.seqs.length >= 5);
    fan.stop();
    expect(fan.seqs).toEqual([1, 2, 3, 4, 5]);
  }, 30_000);

  it('an admin simulating the live match on top of the demo loop: everyone still gets every ball in order', async () => {
    const srv = await start({ DEMO_EXTRA_BALLS: '1000' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const fans = [follow(() => srv), follow(() => srv), follow(() => srv)];
    await until(() => fans[0].seqs.length > 2);
    for (let i = 0; i < 6; i++) await Promise.all([1, 2, 3].map((count) => api(srv, '/matches/demo/simulate', { body: { count }, token })));
    await sleep(300);
    for (const f of fans) {
      f.stop();
      expect(f.seqs.length).toBeGreaterThan(20);
      expect(contiguous(f.seqs)).toBe(true);
    }
    await checkMatches();
  }, 30_000);

  it('answers bad requests with 4xx, sends security headers, and hides the purge route in production', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    expect((await api(srv, '/matches/demo/ask', { raw: JSON.stringify({ question: 'x'.repeat(40_000) }) })).status).toBe(413);
    expect((await api(srv, '/matches/demo/ask', { raw: '{"question":' })).status).toBe(400);
    expect((await api(srv, '/matches/demo/balls?since=1e30')).status).toBe(400);
    const admin = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    // Control characters (a NUL byte used to be a 500) are taken out; if nothing is left, it's a bad request.
    expect(
      (await api(srv, '/auth/signup', { body: { email: 'nul@contract.test', password: 'secret123', name: 'a\u0000b' } })).body.user.name,
    ).toBe('ab');
    expect((await api(srv, '/matches/demo/chat', { body: { text: 'hi\u0000 there' }, token: admin })).body.message.text).toBe('hi there');
    expect((await api(srv, '/matches/demo/chat', { body: { text: '\u0000\u0007' }, token: admin })).status).toBe(400);
    for (const t of ['\u200b\u200b', '\u2800\ufe0f', '\u3164', ' \u00a0\u202e'])
      expect((await api(srv, '/matches/demo/chat', { body: { text: t }, token: admin })).status, JSON.stringify(t)).toBe(400);
    // Turning alerts off needs no login, so it has a limit like turning them on, and says when to come back.
    const off = await Promise.all(
      Array.from({ length: 40 }, () =>
        fetch(`${srv.url}/api/push/unsubscribe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"endpoint":"https://push.test/nobody"}',
        }),
      ),
    );
    expect(off.filter((r) => r.status === 429)).toHaveLength(10);
    expect(Number(off.find((r) => r.status === 429)!.headers.get('retry-after'))).toBeGreaterThan(0);
    // A pick: null isn't over 0, and the dash people type is the one we mean.
    const pick = (over: unknown, bucket: string) =>
      api(srv, '/matches/demo/predictions', { body: { innings: 1, over, bucket }, token: admin });
    for (const over of [null, '', ' ', 'x', 1.5, [0], true]) expect((await pick(over, '0-5')).status, JSON.stringify(over)).toBe(400);
    expect((await pick(0, '0–6')).status).toBe(400);
    const next = (await api(srv, '/matches/demo')).body.state.nextOver,
      picked = await api(srv, '/matches/demo/predictions', {
        body: { innings: next.innings, over: String(next.over), bucket: '0\u20135' },
        token: admin,
      });
    expect(picked.status).toBe(201);
    expect(picked.body.prediction).toMatchObject({ over: next.over, bucket: '0-5' });
    // "Bearer" in any case (RFC 7235).
    for (const scheme of ['bearer', 'BEARER'])
      expect((await api(srv, '/auth/me', { headers: { authorization: `${scheme} ${admin}` } })).body.user?.role).toBe('admin');
    expect((await api(srv, '/auth/me', { headers: { authorization: admin } })).status).toBe(401);
    const h = (await fetch(`${srv.url}/api/health`)).headers;
    expect(h.get('content-security-policy')).toBeNull(); // that one is for pages (page-files.test.ts); a fan polls JSON once a second
    expect(h.get('x-frame-options')).toBe('DENY');
    expect(h.get('x-content-type-options')).toBe('nosniff');
    expect(h.get('x-powered-by')).toBeNull();
    expect(h.get('x-commit')).toBeNull();

    const live = await start({
      RUN_SIMULATOR: 'false',
      NODE_ENV: 'production',
      JWT_SECRET: 'x'.repeat(40),
      ADMIN_PASSWORD: 'A-long-password-1',
      RENDER_GIT_COMMIT: 'b0a5bae'.repeat(6).slice(0, 40),
    });
    const health = await api(live, '/health'); // the live-check workflow waits for this header after a push
    expect(health.body).toEqual({ status: 'ok' });
    expect(health.headers.get('x-commit')).toBe('b0a5bae'.repeat(6).slice(0, 40));
    expect((await api(live, '/matches')).headers.get('x-commit')).toBeNull();
    const token = (await api(live, '/auth/login', { body: { ...ADMIN, password: 'A-long-password-1' } })).body.token;
    expect(token).toBeTruthy();
    expect((await api(live, '/admin/stats', { token })).status).toBe(200);
    expect((await api(live, '/admin/purge-test-data', { body: {}, token })).status).toBe(404);
    // back to the default password for the tests after this one
    await start({ RUN_SIMULATOR: 'false' });
  }, 60_000);

  it('while the AI gives no answer, a chat message that may be aimed at somebody waits, and the rest goes through', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false', BEDROCK_API_KEY: 'test', BEDROCK_BASE_URL: 'http://127.0.0.1:1' });
    const { token } = (
      await api(srv, '/auth/signup', { body: { email: `held${Date.now()}@contract.test`, password: 'secret123', name: 'Held Fan' } })
    ).body;
    const say = (text: string) => api(srv, '/matches/demo/chat', { body: { text }, token });
    const held = await say('nobody here can stand you');
    expect(held.status).toBe(503);
    expect(held.body).toMatchObject({ held: true, error: expect.stringMatching(/send it again/) });
    expect(held.headers.get('retry-after')).toBe('3');
    expect((await say('What a shot by Rohan!')).status).toBe(201);
    expect((await say('all muslims are terrorists')).status).toBe(422);
    await api(srv, '/matches/demo/ask', { body: { question: 'How many runs did Virat Kohli score?' } });
    expect((await api(srv, '/ai')).body).toMatchObject({
      chat: { rule: 1, ai: 0, held: 1, allowed: 1 },
      ask: { data: 0, ai: 0, refused: 1, unclear: 0 },
      commentary: { ai: 0, turnedDown: [] },
    }); // what "How the AI is checked" shows
    const stored = (
      await db.query("SELECT c.text FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE u.name = 'Held Fan'")
    ).rows.map((r) => r.text);
    expect(stored).toEqual(['What a shot by Rohan!']);
  }, 40_000);

  it('/simulate on the demo always bowls what it was asked for, also when a match ends', async () => {
    const srv = await start({ DEMO_OVERS: '1', BALL_INTERVAL_MS: '400', DEMO_EXTRA_BALLS: '1000' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const from = (await api(srv, '/matches/demo')).body.state.lastSeq,
      cycles = new Set<number>(),
      seqs: number[] = [];
    for (let i = 0; i < 9; i++) {
      const r = await api(srv, '/matches/demo/simulate', { body: { count: 6 }, token });
      expect(r.status).toBe(201);
      expect(r.body.balls).toHaveLength(6);
      for (const b of r.body.balls) {
        cycles.add(b.cycle);
        seqs.push(b.seq);
      }
    }
    expect(cycles.size).toBeGreaterThanOrEqual(3); // two overs a match: it ended several times on the way
    const all = (await api(srv, `/matches/demo/balls?since=${from}`)).body.balls.map((b: any) => b.seq);
    expect(all.every((x: number, i: number) => !i || x === all[i - 1] + 1)).toBe(true);
    expect(seqs.every((x, i) => all.includes(x) && (!i || x > seqs[i - 1]))).toBe(true);
  }, 60_000);

  it('on Render, one person guessing passwords locks out nobody else', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false', RENDER: 'true' });
    const login = (ip: string, password = 'wrong-password') =>
      api(srv, '/auth/login', { body: { ...ADMIN, password }, headers: { 'cf-connecting-ip': ip } });
    let status = 0;
    for (let i = 0; i < 40 && status !== 429; i++) status = (await login('203.0.113.7')).status;
    expect(status).toBe(429);
    expect((await login('198.51.100.9', ADMIN.password)).status).toBe(200);
  }, 40_000);

  it('balls bowled while nobody watched get their AI line when a fan arrives', async () => {
    const ai = await standInAi();
    try {
      const srv = await start({ ...ai.env, COMMENTARY_PER_MINUTE: '1000', BALL_INTERVAL_MS: '400' });
      const latest = async (n: number) =>
        (
          await db.query(
            `SELECT seq, commentary, commentary_source AS source FROM balls WHERE match_id = 'demo' AND commentary IS NOT NULL AND ${AI_ASKED} ORDER BY seq DESC LIMIT $1`,
            [n],
          )
        ).rows;
      const startSeq = Number((await db.query("SELECT last_seq FROM matches WHERE id = 'demo'")).rows[0].last_seq);
      await until(async () => {
        const r = await latest(6);
        return r.length === 6 && Number(r.at(-1)!.seq) > startSeq;
      });
      const before = await latest(6);
      expect(new Set(before.map((r) => r.source))).toEqual(new Set(['template']));
      const fan = follow(() => srv);
      await until(
        async () => {
          const r = (
            await db.query('SELECT commentary_source AS source FROM balls WHERE match_id = $1 AND seq = ANY($2)', [
              'demo',
              before.map((b) => b.seq),
            ])
          ).rows;
          return r.every((x) => x.source === 'ai');
        },
        15_000,
        () => srv.log().slice(-1500),
      );
      fan.stop();
    } finally {
      ai.close();
    }
  }, 60_000);

  it('the whole match so far gets its AI lines when a fan arrives, and the live balls come first', async () => {
    const ai = await standInAi(300); // an AI that takes its time
    try {
      const now = async () => (await db.query("SELECT cycle, last_seq::int AS seq FROM matches WHERE id = 'demo'")).rows[0];
      const lines = async (where: string, values: unknown[]) =>
        (
          await db.query(
            `SELECT seq::int, commentary_source AS source FROM balls WHERE match_id = 'demo' AND ${AI_ASKED} AND ${where} ORDER BY seq`,
            values,
          )
        ).rows as { seq: number; source: string | null }[];
      // Five overs into a new match, with nobody there. Then the server is replaced, as in a deploy.
      const first = await start({ BALL_INTERVAL_MS: '100', DEMO_OVERS: '10' }),
        { cycle: old } = await now();
      const bowled = async () => {
        const { cycle, seq } = await now();
        return cycle > old ? await lines("cycle = $1 AND seq < $2 AND commentary_source = 'template'", [cycle, seq]) : [];
      };
      await until(async () => (await bowled()).length >= 30, 60_000);
      first.proc.kill('SIGTERM');
      await first.exit;
      // Calls are short here: 44 a minute, of which the live balls use 30.
      const srv = await start({ ...ai.env, COMMENTARY_PER_MINUTE: '44', BALL_INTERVAL_MS: '2000', DEMO_OVERS: '10' });
      const before = await bowled(),
        { seq: arrived } = await now(),
        fan = listen(srv, 'matchId=demo');
      await until(
        async () => (await lines('seq = ANY($1)', [before.map((b) => b.seq)])).every((b) => b.source === 'ai'),
        90_000,
        () => srv.log().slice(-1500),
      );
      const { seq: end } = await now(),
        live = await lines('seq > $1 AND seq < $2', [arrived + 1, end - 1]);
      expect(live.length).toBeGreaterThan(8);
      expect(live.filter((b) => b.source !== 'ai')).toEqual([]); // the old balls took no call from them
      const at = (
        await db.query("SELECT created_at FROM balls WHERE match_id = 'demo' AND seq > $1 AND seq <= $2 ORDER BY seq", [arrived + 1, end])
      ).rows.map((r) => r.created_at.getTime());
      expect(Math.max(...at.slice(1).map((t, i) => t - at[i]))).toBeLessThan(2400); // and no ball waited for them
      // What the page says about the balls that somebody watched counts only those.
      expect((await api(srv, '/ai')).body.commentary.ai).toBeLessThanOrEqual(end - arrived + 1);
      fan.ws.terminate();
    } finally {
      ai.close();
    }
  }, 180_000);
});
