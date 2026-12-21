import WebSocket from 'ws';
const B = process.env.BASE || 'http://localhost:8080', W = B.replace(/^http/, 'ws');
let pass = 0, fail = 0;
const ok = (name, cond, info = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };
const req = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(B + path, { method: body ? 'POST' : method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let r = await req('/api/health');
ok('GET /api/health → {status:"ok"}', r.s === 200 && JSON.stringify(r.j) === '{"status":"ok"}', JSON.stringify(r.j));

const email = `fan${Date.now()}@test.io`;
r = await req('/api/auth/signup', { body: { email, password: 'Passw0rd!23', name: 'Fan' } });
ok('POST /api/auth/signup → {token, user}', [200, 201].includes(r.s) && typeof r.j?.token === 'string' && typeof r.j?.user === 'object', `${r.s}, user.role=${r.j?.user?.role}`);
r = await req('/api/auth/login', { body: { email, password: 'Passw0rd!23' } });
ok('POST /api/auth/login → {token, user}', r.s === 200 && typeof r.j?.token === 'string' && r.j?.user?.email === email);
const fan = r.j.token;
r = await req('/api/auth/login', { body: { email, password: 'wrong-pass' } });
ok('login with wrong password rejected', r.s === 401, String(r.s));
r = await req('/api/auth/signup', { body: { email, password: 'Passw0rd!23', name: 'Fan' } });
ok('duplicate signup rejected', r.s === 409 || r.s === 400, String(r.s));
const admin = (await req('/api/auth/login', { body: { email: 'admin@krikbuzz.dev', password: process.env.ADMIN_PW || 'Admin@12345' } })).j?.token;

r = await req('/api/matches');
ok('GET /api/matches lists demo', r.s === 200 && (r.j?.matches ?? r.j)?.some?.((m) => m.id === 'demo'));
r = await req('/api/matches/demo/balls?since=0');
const all = r.j?.balls ?? [];
ok('GET balls?since=0 → {balls:[...]}', r.s === 200 && Array.isArray(r.j?.balls) && all.length > 0, `${all.length} balls`);
const mid = all[Math.floor(all.length / 2)].seq;
r = await req(`/api/matches/demo/balls?since=${mid}`);
ok('balls?since=<seq> returns only seq > since, increasing, gap-free', r.j.balls.every((b, i) => b.seq === mid + 1 + i), `since=${mid}, first=${r.j.balls[0]?.seq}`);

// WebSocket: live balls, type + increasing integer seq, and replay on reconnect
const last = all[all.length - 1].seq;
const got = [];
const ws = new WebSocket(`${W}/ws?matchId=demo&since=${last - 5}`);
ws.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'ball') got.push(x); });
await sleep(7000); ws.close();
const seqs = got.map((b) => b.seq);
ok('WS /ws?matchId&since: every ball has type "ball" + integer seq', got.length > 0 && got.every((b) => Number.isInteger(b.seq)));
ok('WS replays missed balls first, then live, strictly increasing, no gaps', seqs[0] === last - 4 && seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1), seqs.join(','));

// predictions
const probe = await req('/api/matches/demo/predictions', { body: { innings: 1, over: 999, bucket: '0-5' }, token: fan });
console.log('      open over from server:', JSON.stringify(probe.j?.open));
const inn = probe.j?.open?.innings ?? 1, nextOver = probe.j?.open?.over ?? 1;
r = await req('/api/matches/demo/predictions', { body: { innings: inn, over: nextOver, bucket: '6-10' }, token: fan });
ok('POST predictions {innings,over,bucket} accepted for an upcoming over', [200, 201].includes(r.s) || r.s === 409, `${r.s} ${JSON.stringify(r.j).slice(0, 90)}`);
r = await req('/api/matches/demo/predictions', { body: { innings: inn, over: nextOver, bucket: '0-5' }, token: fan });
ok('second prediction for same over rejected', r.s === 409, String(r.s));
r = await req('/api/matches/demo/predictions', { body: { innings: inn, over: nextOver + 1, bucket: '12+' }, token: fan });
ok('invalid bucket rejected', r.s === 400 || r.s === 422, String(r.s));
r = await req('/api/matches/demo/predictions', { body: { innings: inn, over: nextOver + 1, bucket: '11+' } });
ok('prediction without token rejected', r.s === 401, String(r.s));

r = await req('/api/matches/demo/leaderboard');
ok('GET leaderboard', r.s === 200 && Array.isArray(r.j?.leaderboard), `${r.j?.leaderboard?.length} rows`);

r = await req('/api/matches/demo/chat', { body: { text: 'Great over!' }, token: fan });
ok('POST chat {text}', [200, 201].includes(r.s), String(r.s));
r = await req('/api/matches/demo/chat', { body: { text: 'you are an idiot' }, token: fan });
ok('abusive chat → 422', r.s === 422, String(r.s));
const codes = []; for (let i = 0; i < 6; i++) codes.push((await req('/api/matches/demo/chat', { body: { text: `msg ${i}` }, token: fan })).s);
ok('6th message within 10 s → 429', codes.includes(429), codes.join(','));
r = await req('/api/matches/demo/chat', { body: { text: 'hi' } });
ok('chat without token rejected', r.s === 401, String(r.s));

r = await req('/api/matches/demo/ask', { body: { question: 'who is the top scorer?' }, token: fan });
ok('POST ask → {answer}', r.s === 200 && typeof r.j?.answer === 'string', r.j?.answer?.slice(0, 80));
r = await req('/api/matches/demo/ask', { body: { question: 'who will win the IPL next year?' }, token: fan });
ok('ask refuses what data cannot answer', r.s === 200 && /can only|don.t|not|no data/i.test(r.j?.answer), r.j?.answer?.slice(0, 80));

r = await req('/api/matches/demo/simulate', { body: { count: 1 }, token: fan });
ok('simulate as fan → 403', r.s === 403, String(r.s));
r = await req('/api/matches/demo/simulate', { body: { count: 1 } });
ok('simulate with no token → 401', r.s === 401, String(r.s));
r = await req('/api/matches/demo/simulate', { body: { count: 1 }, token: admin });
ok('simulate as admin → 2xx', r.s >= 200 && r.s < 300, String(r.s));

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
