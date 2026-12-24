/**
 * Prints the commentary of the live match as fans get it, one ball a line, for somebody to read.
 *   node checks/commentary.mjs [minutes]        (APP_URL for another address)
 * It watches over a WebSocket, because the AI only writes while somebody is watching. With ADMIN_PASSWORD
 * set it also says why some balls got no AI line, and shows the last lines that were turned down.
 */
const APP = (process.env.APP_URL ?? 'https://krikbuzz-live.onrender.com').replace(/\/$/, '');
const minutes = Number(process.argv[2] ?? 5), balls = new Map(), lines = new Map(), bowled = new Map(), waits = [];
const result = (b) => b.wicket ? `${b.wicketKind.replace(' ', '-')}${b.fielder ? ` ${b.fielder}` : ''}` : b.extraType ? `${b.extraType}${b.extraType === 'nb' && b.runsBat ? `+${b.runsBat}` : b.extras > 1 ? b.extras : ''}` : String(b.runsBat);
const print = (seq) => { const b = balls.get(seq), c = lines.get(seq); if (b && c) console.log([c.source === 'ai' ? 'ai' : '--', b.ballInOver, result(b), b.batter, b.bowler, c.text].join(' | ')); };
let since = 0;
const watch = () => {
  const ws = new WebSocket(`${APP.replace(/^http/, 'ws')}/ws?matchId=demo${since ? `&since=${since}` : ''}`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'ball') { if (!bowled.has(m.seq)) bowled.set(m.seq, Date.now()); balls.set(m.seq, m); since = Math.max(since, m.seq); print(m.seq); }
    if (m.type === 'commentary') { const first = !lines.has(m.seq); if (first && bowled.has(m.seq)) waits.push(Date.now() - bowled.get(m.seq)); lines.set(m.seq, m); if (first) print(m.seq); }
  };
  ws.onclose = () => setTimeout(watch, 500);
  ws.onerror = () => {};
};
const stats = async () => {
  if (!process.env.ADMIN_PASSWORD) return null;
  const api = async (path, body, token) => (await fetch(`${APP}/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
  const { token } = await api('/auth/login', { email: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD });
  return (await api('/admin/stats', null, token)).commentary;
};
const before = await stats().catch(() => null);
watch();
setTimeout(async () => {
  const read = [...balls.keys()].filter((s) => lines.has(s)), ai = read.filter((s) => lines.get(s).source === 'ai').length;
  console.log(`\n${read.length} balls, ${ai} of them with a line by the AI (${Math.round((100 * ai) / Math.max(1, read.length))}%)`);
  waits.sort((a, b) => a - b);
  if (waits.length) console.log(`a line came ${(waits[waits.length >> 1] / 1000).toFixed(1)} s after its ball (median), 95% within ${(waits[Math.floor(waits.length * 0.95)] / 1000).toFixed(1)} s`);
  const after = await stats().catch(() => null);
  if (before && after) {
    console.log('without an AI line:', Object.entries(after.template).map(([why, n]) => [why, n - before.template[why]]).filter(([, n]) => n > 0).map(([why, n]) => `${why} ${n}`).join(', ') || 'none');
    for (const r of after.rejectedLines) console.log(`turned down | ${r.result} | ${r.why} | ${r.line}`);
  }
  process.exit(0);
}, minutes * 60_000);
