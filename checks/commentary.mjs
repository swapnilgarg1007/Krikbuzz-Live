/**
 * Prints the commentary of the live match as fans get it, one ball a line, for somebody to read.
 *   node checks/commentary.mjs [minutes]        (APP_URL for another address)
 * It watches over a WebSocket, because the AI only writes while somebody is watching. With ADMIN_PASSWORD
 * set it also says why some balls got no AI line, and shows the last lines that were turned down.
 *
 *   node checks/commentary.mjs lab [balls]
 * bowls a private test match instead, and prints every line the AI wrote for it, shown or not, with the
 * verdict. That is how new ways of saying things are read and approved (server/scripts/learn-commentary.ts).
 *
 *   node checks/commentary.mjs summaries [matches]
 * bowls private matches to the end, and prints what the AI made of each innings: shown or not, and why.
 */
const APP = (process.env.APP_URL ?? 'https://krikbuzz-live.onrender.com').replace(/\/$/, '');
const minutes = Number(process.argv[2] ?? 5),
  balls = new Map(),
  lines = new Map(),
  bowled = new Map(),
  waits = [];
const result = (b) =>
  b.wicket
    ? `${b.wicketKind.replace(' ', '-')}${b.fielder ? ` ${b.fielder}` : ''}`
    : b.extraType
      ? `${b.extraType}${b.extraType === 'nb' && b.runsBat ? `+${b.runsBat}` : b.extras > 1 ? b.extras : ''}`
      : String(b.runsBat);
const print = (seq) => {
  const b = balls.get(seq),
    c = lines.get(seq);
  if (b && c) console.log([c.source === 'ai' ? 'ai' : '--', b.ballInOver, result(b), b.batter, b.bowler, c.text].join(' | '));
};
let since = 0;
const watch = () => {
  const ws = new WebSocket(`${APP.replace(/^http/, 'ws')}/ws?matchId=demo${since ? `&since=${since}` : ''}`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'ball') {
      if (!bowled.has(m.seq)) bowled.set(m.seq, Date.now());
      balls.set(m.seq, m);
      since = Math.max(since, m.seq);
      print(m.seq);
    }
    if (m.type === 'commentary') {
      const first = !lines.has(m.seq);
      if (first && bowled.has(m.seq)) waits.push(Date.now() - bowled.get(m.seq));
      lines.set(m.seq, m);
      if (first) print(m.seq);
    }
  };
  ws.onclose = () => setTimeout(watch, 500);
  ws.onerror = () => {};
};
const api = async (path, body, token) =>
  (
    await fetch(`${APP}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    })
  ).json();
const login = async () =>
  (await api('/auth/login', { email: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD })).token;
// On GitHub: right after a push the site still runs the version before.
for (let i = 0; process.env.GITHUB_SHA && i < 60; i++) {
  const live = await fetch(`${APP}/api/health`).then(
    (r) => r.headers.get('x-commit'),
    () => null,
  );
  if (live === process.env.GITHUB_SHA) {
    console.log(`version ${live.slice(0, 7)} is live`);
    break;
  }
  await new Promise((ok) => setTimeout(ok, 10_000));
}
const stats = async () => (process.env.ADMIN_PASSWORD ? (await api('/admin/stats', null, await login())).commentary : null);

if (process.argv[2] === 'lab') {
  const token = await login(),
    wanted = Number(process.argv[3] ?? 100);
  let after = (await api('/admin/commentary', null, token)).tried.at(-1)?.n ?? 0,
    match = null;
  const print = async () => {
    for (const t of (await api(`/admin/commentary?after=${after}`, null, token)).tried) {
      after = t.n;
      console.log(`${t.verdict} || ${t.ball} | ${t.line}`);
    }
  };
  for (let ball = 1; ball <= wanted; ball++) {
    match ??= (await api('/matches', { overs: 20 }, token)).match.id;
    const r = await api(`/matches/${match}/simulate`, { count: 1 }, token);
    if (!r.balls) match = null; // that match is over
    await new Promise((ok) => setTimeout(ok, 2500)); // the AI is asked up to 40 times a minute
    if (ball % 20 === 0) await print();
  }
  await new Promise((ok) => setTimeout(ok, 5000));
  await print();
  process.exit(0);
}
if (process.argv[2] === 'summaries') {
  const token = await login(),
    wanted = Number(process.argv[3] ?? 15);
  const all = async () => (await api('/admin/commentary?after=1000000000', null, token)).summaries;
  let after = (await all()).at(-1)?.n ?? 0,
    [first, later, never] = [0, 0, 0],
    tries = 0;
  for (let k = 1; k <= wanted; k++) {
    const { match } = await api('/matches', { overs: 5 }, token);
    if (!match) break; // 30 an hour for one address
    for (let r = { balls: [1] }; r.balls; r = await api(`/matches/${match.id}/simulate`, { count: 6 }, token))
      await new Promise((ok) => setTimeout(ok, 1000));
    await new Promise((ok) => setTimeout(ok, 4000));
    for (const t of await all()) {
      if (t.n <= after) continue;
      after = t.n;
      tries++;
      console.log(`${t.why ? `NO: ${t.why}` : 'shown'} || ${t.text} || ${t.notes}`);
      if (!t.why) [first, later] = tries === 1 ? [first + 1, later] : [first, later + 1];
      else if (tries === 3) never++;
      if (!t.why || tries === 3) tries = 0;
    }
  }
  console.log(`\n${first + later + never} summaries: ${first} right at once, ${later} on a second or third try, ${never} written by code`);
  const { traffic: t } = await api('/admin/stats', null, token);
  if (t) console.log(`data sent in ${t.month}: ${(t.sent / 1e6).toFixed(1)} MB of ${t.allowance / 1e6}, share ${t.share}`);
  process.exit(0);
}
const before = await stats().catch(() => null);
watch();
setTimeout(async () => {
  const read = [...balls.keys()].filter((s) => lines.has(s)),
    ai = read.filter((s) => lines.get(s).source === 'ai').length;
  console.log(`\n${read.length} balls, ${ai} of them with a line by the AI (${Math.round((100 * ai) / Math.max(1, read.length))}%)`);
  waits.sort((a, b) => a - b);
  if (waits.length)
    console.log(
      `a line came ${(waits[waits.length >> 1] / 1000).toFixed(1)} s after its ball (median), 95% within ${(waits[Math.floor(waits.length * 0.95)] / 1000).toFixed(1)} s`,
    );
  const after = await stats().catch(() => null);
  if (before && after) {
    console.log(
      'without an AI line:',
      Object.entries(after.template)
        .map(([why, n]) => [why, n - before.template[why]])
        .filter(([, n]) => n > 0)
        .map(([why, n]) => `${why} ${n}`)
        .join(', ') || 'none',
    );
    for (const r of after.rejectedLines) console.log(`turned down | ${r.result} | ${r.why} | ${r.line}`);
  }
  process.exit(0);
}, minutes * 60_000);
