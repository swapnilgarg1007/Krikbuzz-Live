/**
 * Two servers sharing one match through Redis (set TEST_REDIS_URL to run; CI does).
 * Balls, chat and the chat rate limit must work the same whichever server a fan is on.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SharedLimiter } from '../src/services/ratelimit.js';

const REDIS = process.env.TEST_REDIS_URL;
const run = REDIS && !process.env.SKIP_DB ? describe : describe.skip;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = new URL(process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz');
const NAME = `krik_redis_${process.pid}_${Date.now().toString(36)}`;
const DB_URL = Object.assign(new URL(BASE_URL), { pathname: `/${NAME}` }).toString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PORTS = [8301 + (process.pid % 500) * 2, 8302 + (process.pid % 500) * 2];
const procs: ChildProcess[] = [],
  logs = ['', ''];

async function until(ok: () => Promise<boolean> | boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out\n${logs.join('\n---\n').slice(-3000)}`);
    await sleep(50);
  }
}
async function start(i: number, redisUrl = REDIS!) {
  const proc = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: DB_URL,
      REDIS_URL: redisUrl,
      PORT: String(PORTS[i]),
      BALL_INTERVAL_MS: '150',
      DEMO_OVERS: '4',
    } as NodeJS.ProcessEnv,
  });
  proc.stdout!.on('data', (d) => (logs[i] += d));
  proc.stderr!.on('data', (d) => (logs[i] += d));
  procs[i] = proc;
  await until(() =>
    fetch(`http://127.0.0.1:${PORTS[i]}/api/health`).then(
      (r) => r.ok,
      () => false,
    ),
  );
}
const api = async (i: number, p: string, body?: unknown, token?: string) => {
  const res = await fetch(`http://127.0.0.1:${PORTS[i]}/api${p}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
function watch(i: number) {
  const got: any[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${PORTS[i]}/ws?matchId=demo`);
  ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
  ws.on('error', () => {});
  return { got, balls: () => got.filter((m) => m.type === 'ball').map((m) => m.seq as number), close: () => ws.close() };
}
const contiguous = (xs: number[]) => xs.length > 0 && xs.every((x, i) => !i || x === xs[i - 1] + 1);

run('two servers and Redis', () => {
  let outside: pg.Client;
  beforeAll(async () => {
    outside = new pg.Client({ connectionString: BASE_URL.toString() });
    await outside.connect();
    await outside.query(`CREATE DATABASE ${NAME}`);
    await start(0);
    await start(1);
  }, 40_000);
  afterAll(async () => {
    for (const p of procs) p?.kill('SIGKILL');
    await outside.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`).catch(() => {});
    await outside.end();
  });

  it('fans on both servers get every ball, also when Redis drops its connections', async () => {
    const fans = [watch(0), watch(1), watch(1)];
    await until(() => fans.every((f) => f.balls().length > 10));
    const redis = new Redis(REDIS!);
    for (let i = 0; i < 3; i++) {
      await redis.client('KILL', 'TYPE', 'pubsub');
      await redis.client('KILL', 'TYPE', 'normal', 'SKIPME', 'yes');
      await sleep(700);
    }
    redis.disconnect();
    const n = fans.map((f) => f.balls().length);
    await until(() => fans.every((f, i) => f.balls().length > n[i] + 15));
    for (const f of fans) {
      f.close();
      expect(contiguous(f.balls())).toBe(true);
    }
    expect(Math.abs(fans[0].balls().at(-1)! - fans[1].balls().at(-1)!)).toBeLessThanOrEqual(1);
    expect(logs.filter((l) => l.includes('drives the demo match')).length).toBeGreaterThanOrEqual(1);
  }, 40_000);

  it('an admin can simulate through either server', async () => {
    const fan = watch(0);
    await sleep(300);
    for (const i of [0, 1]) {
      const token = (await api(i, '/auth/login', { email: 'admin@krikbuzz.dev', password: 'Admin@12345' })).body.token;
      expect((await api(i, '/matches/demo/simulate', { count: 3 }, token)).status).toBe(201);
    }
    await sleep(500);
    fan.close();
    expect(contiguous(fan.balls())).toBe(true);
  }, 20_000);

  it('chat reaches fans on the other server, and the limit is 5 in 10 s across both', async () => {
    const fan = watch(1);
    const { token } = (await api(0, '/auth/signup', { email: `r${Date.now()}@contract.test`, password: 'secret123', name: 'Redis Fan' }))
      .body;
    const sent = await Promise.all(
      Array.from({ length: 12 }, (_, i) => api(i % 2, '/matches/demo/chat', { text: `what a shot ${i}` }, token)),
    );
    expect(sent.filter((r) => r.status === 201)).toHaveLength(5);
    expect(sent.filter((r) => r.status === 429)).toHaveLength(7);
    await until(() => fan.got.filter((m) => m.type === 'chat').length === 5);
    fan.close();
  }, 20_000);

  it('a server starts, and serves its own fans, while Redis is away', async () => {
    procs[1].kill('SIGKILL');
    procs[0].kill('SIGKILL');
    await sleep(300);
    logs[0] = '';
    await start(0, 'redis://127.0.0.1:1');
    const fan = watch(0);
    await until(() => fan.balls().length > 5);
    fan.close();
    expect(contiguous(fan.balls())).toBe(true);
  }, 30_000);
});

run('shared rate limit', () => {
  it('is exact under a burst', async () => {
    const redis = new Redis(REDIS!);
    await until(() => redis.status === 'ready');
    const name = `t${Date.now()}`,
      servers = [1, 2].map(() => new SharedLimiter(name, 5, 10_000, redis));
    const r = await Promise.all(Array.from({ length: 50 }, (_, i) => servers[i % 2].check('fan')));
    redis.disconnect();
    expect(r.filter((x) => x === 0)).toHaveLength(5);
    expect(r.filter((x) => x > 0).every((x) => x <= 10_000)).toBe(true);
  });
});
