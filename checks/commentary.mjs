/**
 * Prints the commentary of the live match as fans get it, one ball a line, for somebody to read.
 *   node checks/commentary.mjs [minutes]        (APP_URL for another address)
 * It watches over a WebSocket, because the AI only writes while somebody is watching.
 */
const APP = (process.env.APP_URL ?? 'https://krikbuzz-live.onrender.com').replace(/\/$/, '');
const minutes = Number(process.argv[2] ?? 5), balls = new Map(), lines = new Map();
const result = (b) => b.wicket ? `${b.wicketKind.replace(' ', '-')}${b.fielder ? ` ${b.fielder}` : ''}` : b.extraType ? `${b.extraType}${b.extraType === 'nb' && b.runsBat ? `+${b.runsBat}` : b.extras > 1 ? b.extras : ''}` : String(b.runsBat);
const print = (seq) => { const b = balls.get(seq), c = lines.get(seq); if (b && c) console.log([c.source === 'ai' ? 'ai' : '--', b.ballInOver, result(b), b.batter, b.bowler, c.text].join(' | ')); };
let since = 0;
const watch = () => {
  const ws = new WebSocket(`${APP.replace(/^http/, 'ws')}/ws?matchId=demo${since ? `&since=${since}` : ''}`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'ball') { balls.set(m.seq, m); since = Math.max(since, m.seq); print(m.seq); }
    if (m.type === 'commentary') { const first = !lines.has(m.seq); lines.set(m.seq, m); if (first) print(m.seq); }
  };
  ws.onclose = () => setTimeout(watch, 500);
  ws.onerror = () => {};
};
watch();
setTimeout(() => {
  const read = [...balls.keys()].filter((s) => lines.has(s)), ai = read.filter((s) => lines.get(s).source === 'ai').length;
  console.log(`\n${read.length} balls, ${ai} of them with a line by the AI (${Math.round((100 * ai) / Math.max(1, read.length))}%)`);
  process.exit(0);
}, minutes * 60_000);
