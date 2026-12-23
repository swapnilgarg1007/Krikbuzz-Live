/**
 * Whole servers, started and broken on purpose: failed writes, dropped connections, a
 * database that goes away, a deploy with two servers running, a crash in the middle of
 * an over. Each run uses its own database, created next to DATABASE_URL.
 * Skipped when SKIP_DB is set.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

const run = process.env.SKIP_DB ? describe.skip : describe;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = new URL(process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz');
const NAME = `krik_test_${process.pid}_${Date.now().toString(36)}`;
const DB_URL = Object.assign(new URL(BASE_URL), { pathname: `/${NAME}` }).toString();
const ADMIN = { email: 'admin@krikbuzz.dev', password: 'Admin@12345' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let outside: pg.Client; // connected to another database, so it survives what we do to ours
let db: pg.Pool;
const kill = () => outside.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [NAME]);

interface Srv { url: string; ws: string; proc: ChildProcess; log: () => string; exit: Promise<number | null> }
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
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: DB_URL, PORT: String(port), BALL_INTERVAL_MS: '60', DEMO_OVERS: '4', ...env } as NodeJS.ProcessEnv,
  });
  let out = '';
  proc.stdout!.on('data', (d) => (out += d)); proc.stderr!.on('data', (d) => (out += d));
  const srv: Srv = { url: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}`, proc, log: () => out, exit: new Promise((r) => proc.once('exit', (code) => r(code))) };
  running.push(srv);
  await until(async () => (await fetch(`${srv.url}/api/health`).then((r) => r.ok, () => false)), 20_000, () => `server didn't start:\n${out}`);
  return srv;
}
async function until(ok: () => Promise<boolean> | boolean, ms = 15_000, why: () => string = () => 'timed out') {
  const end = Date.now() + ms;
  while (!(await ok())) { if (Date.now() > end) throw new Error(why()); await sleep(50); }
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
  const seqs: number[] = [], closes: number[] = [];
  let ws: WebSocket | undefined, stopped = false;
  const go = () => {
    if (stopped) return;
    const from = seqs.at(-1) ?? since;
    ws = new WebSocket(`${where().ws}/ws?matchId=${matchId}${from === undefined ? '' : `&since=${from}`}`);
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'ball') seqs.push(m.seq); });
    ws.on('close', (code) => { closes.push(code); setTimeout(go, 30); });
    ws.on('error', () => {});
  };
  go();
  return { seqs, closes, stop: () => { stopped = true; ws?.close(); } };
}
const contiguous = (xs: number[]) => xs.every((x, i) => !i || x === xs[i - 1] + 1);

/** Every stored match must be playable cricket: no ball skipped or repeated, and each innings ends for a reason. */
async function checkMatches() {
  const { rows } = await db.query("SELECT * FROM balls WHERE match_id = 'demo' ORDER BY seq");
  expect(contiguous(rows.map((b) => Number(b.seq)))).toBe(true);
  const last = rows.at(-1);
  for (const key of new Set(rows.map((b) => `${b.cycle}/${b.innings}`))) {
    const [cycle, innings] = key.split('/').map(Number), bs = rows.filter((b) => b.cycle === cycle && b.innings === innings);
    let legal = 0, runs = 0, wickets = 0;
    for (const b of bs) {
      expect(b.over, key).toBe(Math.floor(legal / 6)); // each ball follows the one before
      if (b.legal) legal++;
      expect(b.ball_in_over, key).toBe(b.legal ? ((legal - 1) % 6) + 1 : legal % 6);
      runs += b.runs_bat + b.extras; wickets += b.wicket ? 1 : 0;
    }
    if (last.cycle === cycle && last.innings === innings) continue; // still being played
    const first = rows.filter((b) => b.cycle === cycle && b.innings === 1).reduce((n, b) => n + b.runs_bat + b.extras, 0);
    expect(legal === 24 || wickets === 10 || (innings === 2 && runs > first), `innings ${key} stopped at ${runs}/${wickets} after ${legal} balls`).toBe(true);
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
  afterEach(async () => { for (const s of running.splice(0)) { s.proc.kill('SIGKILL'); await s.exit; } });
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
    const flip = (v: string) => db.query("INSERT INTO settings (key, value) VALUES ('fail', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [v]);
    for (let i = 0; i < 4; i++) { await sleep(500); await flip('on'); await sleep(250); await flip('off'); }
    expect(srv.log()).toContain('failing on purpose');
    for (let i = 0; i < 3; i++) { await sleep(400); await kill(); }

    // The database refuses everybody for two seconds: the API says so, and the server stays up.
    await outside.query(`ALTER DATABASE ${NAME} WITH ALLOW_CONNECTIONS false`); await kill();
    const [down, health] = await Promise.all([api(srv, '/matches'), api(srv, '/health')]);
    await sleep(2000);
    await outside.query(`ALTER DATABASE ${NAME} WITH ALLOW_CONNECTIONS true`);
    expect(down.status).toBe(503); expect(down.headers.get('retry-after')).toBeTruthy();
    expect(health.status).toBe(200);

    const before = await ballCount();
    await until(async () => (await ballCount()) > before + 80, 20_000, () => srv.log().slice(-2000));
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
    await until(() => fresh.log().includes('drives the demo match'), 10_000, () => `old:\n${old.log()}\nnew:\n${fresh.log()}`);
    expect(old.proc.exitCode).toBeNull();
    const at = fan.seqs.length;
    await until(() => fan.seqs.length > at + 40 && newcomer.seqs.length > 40);
    expect(fan.closes).toContain(1012); // told to reconnect, not dropped
    // The old server is told to stop. The match goes on.
    old.proc.kill('SIGTERM');
    expect(await old.exit).toBe(0);
    const n = newcomer.seqs.length;
    await until(() => newcomer.seqs.length > n + 20);
    fan.stop(); newcomer.stop();
    expect(contiguous(fan.seqs)).toBe(true); expect(contiguous(newcomer.seqs)).toBe(true);
    await checkMatches();
  }, 60_000);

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
    srv.proc.kill('SIGKILL'); await srv.exit;
    const user = (await db.query("INSERT INTO users (email, name, password_hash) VALUES ('crash@contract.test', 'Crash Fan', 'x') RETURNING id")).rows[0].id;
    const over = (await db.query("SELECT cycle, innings, over, SUM(runs_bat + extras)::int AS runs FROM balls WHERE match_id = 'demo' GROUP BY 1,2,3 HAVING bool_or(legal AND ball_in_over = 6) ORDER BY 1 DESC, 2 DESC, 3 DESC LIMIT 1")).rows[0];
    const add = (innings: number, o: number, cycle: number) => db.query("INSERT INTO predictions (user_id, match_id, cycle, innings, over, bucket) VALUES ($1,'demo',$2,$3,$4,$5)", [user, cycle, innings, o, over.runs <= 5 ? '0-5' : over.runs <= 10 ? '6-10' : '11+']);
    await add(over.innings, over.over, over.cycle);
    await add(2, 3, 0); // a match that no longer exists: this over will never be bowled
    await start();
    const mine = async () => (await db.query('SELECT cycle, points, voided FROM predictions WHERE user_id = $1 ORDER BY cycle', [user])).rows;
    await until(async () => (await mine()).every((p) => p.points !== null || p.voided), 8000);
    expect(await mine()).toEqual([{ cycle: 0, points: null, voided: true }, { cycle: over.cycle, points: 10, voided: false }]);
  }, 40_000);

  it('a ball stored without being broadcast is still delivered, before the next one', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const id = (await api(srv, '/matches', { body: { overs: 5 }, token })).body.match.id;
    const fan = follow(() => srv, id);
    await sleep(300);
    await api(srv, `/matches/${id}/simulate`, { body: { count: 2 }, token });
    // Another server stores a ball that this one never hears about.
    await db.query(`WITH m AS (UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq)
      INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, legal, batting_team, batter, non_striker, bowler, runs_bat, extras, wicket)
      SELECT b.match_id, m.last_seq, b.cycle, b.innings, b.over, b.ball_in_over, false, b.batting_team, b.batter, b.non_striker, b.bowler, 0, 1, false FROM balls b, m WHERE b.match_id = $1 ORDER BY b.seq DESC LIMIT 1`, [id]);
    await api(srv, `/matches/${id}/simulate`, { body: { count: 2 }, token });
    await until(() => fan.seqs.length >= 5);
    fan.stop();
    expect(fan.seqs).toEqual([1, 2, 3, 4, 5]);
  }, 30_000);

  it('an admin simulating the live match on top of the demo loop: everyone still gets every ball in order', async () => {
    const srv = await start();
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const fans = [follow(() => srv), follow(() => srv), follow(() => srv)];
    await until(() => fans[0].seqs.length > 2);
    for (let i = 0; i < 6; i++) await Promise.all([1, 2, 3].map((count) => api(srv, '/matches/demo/simulate', { body: { count }, token })));
    await sleep(300);
    for (const f of fans) { f.stop(); expect(f.seqs.length).toBeGreaterThan(20); expect(contiguous(f.seqs)).toBe(true); }
    await checkMatches();
  }, 30_000);

  it('answers bad requests with 4xx, sends security headers, and hides the purge route in production', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false' });
    expect((await api(srv, '/matches/demo/ask', { raw: JSON.stringify({ question: 'x'.repeat(40_000) }) })).status).toBe(413);
    expect((await api(srv, '/matches/demo/ask', { raw: '{"question":' })).status).toBe(400);
    expect((await api(srv, '/matches/demo/balls?since=1e30')).status).toBe(400);
    const admin = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    // Control characters (a NUL byte used to be a 500) are taken out; if nothing is left, it's a bad request.
    expect((await api(srv, '/auth/signup', { body: { email: 'nul@contract.test', password: 'secret123', name: 'a\u0000b' } })).body.user.name).toBe('ab');
    expect((await api(srv, '/matches/demo/chat', { body: { text: 'hi\u0000 there' }, token: admin })).body.message.text).toBe('hi there');
    expect((await api(srv, '/matches/demo/chat', { body: { text: '\u0000\u0007' }, token: admin })).status).toBe(400);
    const h = (await fetch(`${srv.url}/api/health`)).headers;
    expect(h.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(h.get('x-frame-options')).toBe('DENY'); expect(h.get('x-content-type-options')).toBe('nosniff'); expect(h.get('x-powered-by')).toBeNull();

    const live = await start({ RUN_SIMULATOR: 'false', NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), ADMIN_PASSWORD: 'A-long-password-1' });
    const token = (await api(live, '/auth/login', { body: { ...ADMIN, password: 'A-long-password-1' } })).body.token;
    expect(token).toBeTruthy();
    expect((await api(live, '/admin/stats', { token })).status).toBe(200);
    expect((await api(live, '/admin/purge-test-data', { body: {}, token })).status).toBe(404);
    // back to the default password for the tests after this one
    await start({ RUN_SIMULATOR: 'false' });
  }, 60_000);

  it('/simulate on the demo always bowls what it was asked for, also when a match ends', async () => {
    const srv = await start({ DEMO_OVERS: '1', BALL_INTERVAL_MS: '400' });
    const token = (await api(srv, '/auth/login', { body: ADMIN })).body.token;
    const from = (await api(srv, '/matches/demo')).body.state.lastSeq, cycles = new Set<number>(), seqs: number[] = [];
    for (let i = 0; i < 9; i++) {
      const r = await api(srv, '/matches/demo/simulate', { body: { count: 6 }, token });
      expect(r.status).toBe(201); expect(r.body.balls).toHaveLength(6);
      for (const b of r.body.balls) { cycles.add(b.cycle); seqs.push(b.seq); }
    }
    expect(cycles.size).toBeGreaterThanOrEqual(3); // two overs a match: it ended several times on the way
    const all = (await api(srv, `/matches/demo/balls?since=${from}`)).body.balls.map((b: any) => b.seq);
    expect(all.every((x: number, i: number) => !i || x === all[i - 1] + 1)).toBe(true);
    expect(seqs.every((x, i) => all.includes(x) && (!i || x > seqs[i - 1]))).toBe(true);
  }, 60_000);

  it('on Render, one person guessing passwords locks out nobody else', async () => {
    const srv = await start({ RUN_SIMULATOR: 'false', RENDER: 'true' });
    const login = (ip: string, password = 'wrong-password') => api(srv, '/auth/login', { body: { ...ADMIN, password }, headers: { 'cf-connecting-ip': ip } });
    let status = 0;
    for (let i = 0; i < 40 && status !== 429; i++) status = (await login('203.0.113.7')).status;
    expect(status).toBe(429);
    expect((await login('198.51.100.9', ADMIN.password)).status).toBe(200);
  }, 40_000);

  it('balls bowled while nobody watched get their AI line when a fan arrives', async () => {
    // A stand-in for Bedrock that writes a true line for whatever ball it is given.
    const ai = http.createServer((req, res) => {
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        const facts = JSON.parse(body).messages.at(-1).content[0].text as string;
        const [, bat] = /Batter: \S+ (\S+?)\./.exec(facts)!, [, bowl] = /Bowler: \S+ (\S+?)\./.exec(facts)!, [, result] = /Result: (.*?)\. Style/.exec(facts)!;
        const text = result.startsWith('WICKET') ? `That is the end of ${bat}, ${result.replace(/.*is out/, 'out')}!` : result === 'SIX' ? `${bat} launches it for six!` : result === 'FOUR' ? `${bat} finds the gap for four!`
          : result.startsWith('wide') ? `Too wide from ${bowl}, one extra.` : result.startsWith('no-ball') ? `${bowl} bowls a no-ball!` : result.includes('byes') ? `Past everyone, and they take ${result.includes('leg') ? 'a leg bye' : 'a bye'}.`
            : result.startsWith('dot') ? `${bowl} gives ${bat} no room at all, no run.` : `${bat} works it away for ${result}.`;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ output: { message: { content: [{ text }] } } }));
      });
    });
    await new Promise<void>((r) => ai.listen(0, '127.0.0.1', r));
    try {
      const srv = await start({ BEDROCK_API_KEY: 'test', BEDROCK_BASE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}`, COMMENTARY_PER_MINUTE: '1000', BALL_INTERVAL_MS: '400' });
      const latest = async (n: number) => (await db.query("SELECT seq, commentary, commentary_source AS source FROM balls WHERE match_id = 'demo' AND commentary IS NOT NULL ORDER BY seq DESC LIMIT $1", [n])).rows;
      const startSeq = Number((await db.query("SELECT last_seq FROM matches WHERE id = 'demo'")).rows[0].last_seq);
      await until(async () => { const r = await latest(6); return r.length === 6 && Number(r.at(-1)!.seq) > startSeq; });
      const before = await latest(6);
      expect(new Set(before.map((r) => r.source))).toEqual(new Set(['template']));
      const fan = follow(() => srv);
      await until(async () => { const r = (await db.query('SELECT commentary_source AS source FROM balls WHERE match_id = $1 AND seq = ANY($2)', ['demo', before.map((b) => b.seq)])).rows; return r.every((x) => x.source === 'ai'); }, 15_000, () => srv.log().slice(-1500));
      fan.stop();
    } finally { ai.close(); }
  }, 60_000);
});
