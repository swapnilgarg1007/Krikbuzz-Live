import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as RKeyboardEvent } from 'react';
import { pushSupported, isPushOn, enablePush, disablePush } from './push';
import { api, ApiError, session, type User } from './api';
import { useMatchSocket, type ConnStatus } from './useMatchSocket';

const MatchCtx = createContext('demo');
const useMatchId = () => useContext(MatchCtx);
type Tab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask' | 'admin';
const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' }, { id: 'scorecard', label: 'Scorecard' }, { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' }, { id: 'ask', label: 'Ask' },
];
const ADMIN_TAB = { id: 'admin' as const, label: 'Admin' };

export default function App() {
  const [user, setUser] = useState<User | null>(session.user);
  const [showAuth, setShowAuth] = useState(false);
  const logout = () => { session.clear(); setUser(null); };
  const [matchId, setMatchId] = useState('demo');
  const [matches, setMatches] = useState<any[]>([]);
  const loadMatches = useCallback(() => api('/matches').then((r) => setMatches(r.matches)).catch(() => {}), []);
  useEffect(() => { loadMatches(); }, []);
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="dot" aria-hidden /> Krikbuzz <b>Live</b></div>
        {user ? (
          <div className="who"><span>{user.name}{user.role === 'admin' ? ' · admin' : ''}</span><button className="link" onClick={logout}>Log out</button></div>
        ) : (
          <button className="btn small" onClick={() => setShowAuth(true)}>Log in</button>
        )}
      </header>
      {showAuth && !user && <AuthDialog onClose={() => setShowAuth(false)} onAuth={(u) => { setUser(u); setShowAuth(false); }} />}
      {matches.length > 1 && (
        <div className="picker">
          <label htmlFor="match-pick" className="small muted">Match</label>
          <select id="match-pick" value={matchId} onChange={(e) => setMatchId(e.target.value)}>
            {matches.map((m) => <option key={m.id} value={m.id}>{m.id === 'demo' ? 'Live demo' : `Test match ${m.id}`}</option>)}
          </select>
        </div>
      )}
      <MatchCtx.Provider value={matchId}>
        <MatchCentre key={matchId} user={user} requireLogin={() => setShowAuth(true)} onMatchCreated={(id) => { loadMatches().then(() => setMatchId(id)); }} />
      </MatchCtx.Provider>
    </div>
  );
}

/* ------------------------------ Auth ------------------------------ */
function AuthDialog({ onClose, onAuth }: { onClose: () => void; onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [mode]);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const body = mode === 'signup' ? form : { email: form.email, password: form.password };
      const r = await api<{ token: string; user: User }>(`/auth/${mode}`, { body });
      session.save(r.token, r.user); onAuth(r.user);
    } catch (e) {
      const a = e as ApiError;
      setErr(a.body?.details?.join(', ') || a.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={onClose}>
      <form className="card dialog" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <h2 id="auth-title">{mode === 'login' ? 'Log in' : 'Create your fan account'}</h2>
        {mode === 'signup' && (
          <label>Name<input ref={first} required maxLength={50} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" /></label>
        )}
        <label>Email<input ref={mode === 'login' ? first : undefined} type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" /></label>
        <label>Password<input type="password" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setErr(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Log in'}
        </button>
      </form>
    </div>
  );
}

/* --------------------------- Match centre --------------------------- */
function MatchCentre({ user, requireLogin, onMatchCreated }: { user: User | null; requireLogin: () => void; onMatchCreated: (id: string) => void }) {
  const MATCH_ID = useMatchId();
  const [data, setData] = useState<any>(null);
  const [loadErr, setLoadErr] = useState('');
  const [feed, setFeed] = useState<any[]>([]);
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [chat, setChat] = useState<any[]>([]);
  const [board, setBoard] = useState<any[]>([]);
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('live');
  const [unreadChat, setUnreadChat] = useState(0);
  const refetchTimer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const d = await api(`/matches/${MATCH_ID}`);
      setData(d); setLoadErr('');
      return d;
    } catch (e) { setLoadErr((e as Error).message); return null; }
  }, []);

  const loadFeed = useCallback(async (lastSeq: number) => {
    const r = await api(`/matches/${MATCH_ID}/balls?since=${Math.max(0, lastSeq - 40)}`).catch(() => ({ balls: [] }));
    setFeed([...r.balls].reverse());
    const c: Record<number, string> = {};
    for (const b of r.balls) if (b.commentary) c[b.seq] = b.commentary;
    setCommentary(c);
  }, []);

  useEffect(() => {
    load().then((d) => d && loadFeed(d.state.lastSeq));
    api(`/matches/${MATCH_ID}/chat`).then((r) => setChat(r.messages)).catch(() => {});
    api(`/matches/${MATCH_ID}/leaderboard`).then((r) => setBoard(r.leaderboard)).catch(() => {});
  }, []);

  const scheduleRefetch = () => { clearTimeout(refetchTimer.current); refetchTimer.current = window.setTimeout(load, 250); };
  const flash = (t: string) => { setToast(t); window.setTimeout(() => setToast(''), 3500); };

  const onMessage = useCallback((m: any) => {
    switch (m.type) {
      case 'ball':
        setFeed((f) => [m, ...f.filter((x) => x.seq !== m.seq)].slice(0, 80));
        if (m.commentary) setCommentary((c) => ({ ...c, [m.seq]: m.commentary }));
        if (m.wicket && !m.replay) notifyWicket(m);
        scheduleRefetch();
        break;
      case 'commentary': setCommentary((c) => ({ ...c, [m.seq]: m.text })); break;
      case 'chat': setChat((c) => [...c.slice(-99), m.message]); setUnreadChat((n) => n + 1); break;
      case 'leaderboard': setBoard(m.leaderboard); break;
      case 'over_scored': flash(`Over ${m.over + 1} done: ${m.runs} runs (${m.bucket})`); scheduleRefetch(); break;
      case 'innings_summary': scheduleRefetch(); break;
      case 'new_match': setFeed([]); setCommentary({}); flash('New match starting!'); scheduleRefetch(); break;
    }
  }, []);

  const status = useMatchSocket(MATCH_ID, data ? data.state.lastSeq : null, onMessage);
  const tabs = user?.role === 'admin' ? [...TABS, ADMIN_TAB] : TABS;
  // WAI-ARIA tabs: arrow keys move between tabs, Home/End jump to the ends.
  const onTabKey = (e: RKeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(tabs[next].id);
    document.getElementById(`tab-${tabs[next].id}`)?.focus();
  };
  useEffect(() => { if (tab === 'chat') setUnreadChat(0); }, [tab, chat.length]);

  if (!data) {
    return <main className="main">{loadErr ? <ErrorState msg={loadErr} retry={load} /> : <Skeleton />}</main>;
  }
  const s = data.state;
  return (
    <main className="main">
      <Scoreboard data={data} status={status} />
      <nav className="tabs" role="tablist" aria-label="Match sections" onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
            {t.label}{t.id === 'chat' && unreadChat > 0 && tab !== 'chat' ? <span className="badge" aria-label={`${unreadChat} new`}>{unreadChat > 9 ? '9+' : unreadChat}</span> : null}
          </button>
        ))}
      </nav>
      <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="panel">
        {tab === 'live' && <LiveFeed feed={feed} commentary={commentary} summaries={data.summaries} />}
        {tab === 'scorecard' && <Scorecard state={s} />}
        {tab === 'predict' && <Predict state={s} user={user} board={board} requireLogin={requireLogin} />}
        {tab === 'chat' && <Chat chat={chat} user={user} requireLogin={requireLogin} />}
        {tab === 'ask' && <Ask />}
        {tab === 'admin' && user?.role === 'admin' && <Admin onMatchCreated={onMatchCreated} />}
      </section>
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}

function notifyWicket(b: any) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  const body = `${b.dismissed} ${b.wicketKind} b ${b.bowler} (${b.over}.${b.ballInOver})`;
  navigator.serviceWorker?.getRegistration().then((r) => { if (r) r.showNotification('WICKET!', { body, icon: '/icon.svg', tag: `w${b.seq}` }); else new Notification('WICKET!', { body }); });
}

const STATUS_TEXT: Record<ConnStatus, string> = {
  connecting: 'Connecting…', live: 'Live', 'catching-up': 'Catching up…', reconnecting: 'Reconnecting…', offline: 'Offline · showing last score',
};

function Scoreboard({ data, status }: { data: any; status: ConnStatus }) {
  const s = data.state;
  const cur = s.innings[s.innings.length - 1];
  const other = s.innings.length > 1 ? s.innings[0] : null;
  const ballsLeft = s.oversPerInnings * 6 - cur.legalBalls;
  return (
    <section className="scoreboard" aria-label="Live score">
      <div className="sb-top">
        <span className={`conn ${status}`}><span className="pulse" aria-hidden />{STATUS_TEXT[status]}</span>
        <span className="muted">{s.oversPerInnings}-over match · {data.viewers} watching</span>
        <PushToggle />
      </div>
      <div className="sb-main" aria-live="polite" aria-atomic="true">
        <div className="team">{cur.battingTeam}</div>
        <div className="score"><span className="runs">{cur.runs}/{cur.wickets}</span> <span className="overs">({cur.overs} ov)</span></div>
        <div className="rates">
          <span>CRR <b>{cur.runRate}</b></span>
          {s.requiredRunRate !== null && <span>RRR <b>{s.requiredRunRate}</b></span>}
          {s.target !== null && cur.innings === 2 && !s.result && <span>Need <b>{s.target - cur.runs}</b> off <b>{ballsLeft}</b></span>}
        </div>
      </div>
      {other && <div className="muted small">{other.battingTeam} {other.runs}/{other.wickets} ({other.overs})</div>}
      {s.result && <div className="result">{s.result}</div>}
      {!s.result && cur.striker && (
        <div className="crease small">
          <span>🏏 {cur.striker}* {bat(cur, cur.striker)}</span>
          {cur.nonStriker && <span>{cur.nonStriker} {bat(cur, cur.nonStriker)}</span>}
          {cur.currentBowler && <span>⚾ {cur.currentBowler} {bowl(cur, cur.currentBowler)}</span>}
        </div>
      )}
      <ThisOver card={cur} />
    </section>
  );
}
const bat = (c: any, n: string) => { const b = c.batters.find((x: any) => x.name === n); return b ? `${b.runs} (${b.balls})` : ''; };
const bowl = (c: any, n: string) => { const b = c.bowlers.find((x: any) => x.name === n); return b ? `${b.wickets}-${b.runs} (${b.overs})` : ''; };

function ThisOver({ card }: { card: any }) {
  const o = card.overRuns[card.overRuns.length - 1];
  if (!o) return null;
  return <div className="small muted">This over: <b>{o.runs}</b> runs{o.wickets ? `, ${o.wickets} wkt` : ''}</div>;
}

export function ballLabel(b: any) {
  if (b.wicket) return 'W';
  if (b.extraType === 'wd') return `${b.extras}wd`;
  if (b.extraType === 'nb') return `${b.runsBat ? b.runsBat + '+' : ''}nb`;
  if (b.extraType === 'b' || b.extraType === 'lb') return `${b.extras}${b.extraType}`;
  return String(b.runsBat);
}
const ballClass = (b: any) => (b.wicket ? 'w' : b.runsBat === 6 ? 'six' : b.runsBat === 4 ? 'four' : b.extraType ? 'x' : '');

function LiveFeed({ feed, commentary, summaries }: { feed: any[]; commentary: Record<number, string>; summaries: any[] }) {
  return (
    <div>
      {summaries?.map((s: any) => (
        <div key={s.innings} className="card summary">
          <h3>Innings {s.innings} summary</h3>
          <p>{s.text}</p>
          <ul>{s.highlights.map((h: string) => <li key={h}>{h}</li>)}</ul>
        </div>
      ))}
      {feed.length === 0 ? <Empty text="Waiting for the first ball…" /> : (
        <ol className="feed" aria-label="Ball by ball">
          {feed.map((b) => (
            <li key={b.seq} className="feed-item">
              <span className={`ball ${ballClass(b)}`} aria-hidden>{ballLabel(b)}</span>
              <div>
                <div className="small muted">{b.innings === 1 ? '1st' : '2nd'} inns · {b.over}.{b.ballInOver} · {b.bowler} to {b.batter}</div>
                <div>{commentary[b.seq] ?? <span className="muted">…</span>}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Scorecard({ state }: { state: any }) {
  return (
    <div>
      {state.innings.map((i: any) => (
        <div className="card" key={i.innings}>
          <h3>{i.battingTeam} · {i.runs}/{i.wickets} ({i.overs})</h3>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Batting, innings {i.innings}</caption>
              <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
              <tbody>{i.batters.map((b: any) => (
                <tr key={b.name}><th scope="row">{b.name}<div className="small muted">{b.out ? b.howOut : 'not out'}</div></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <p className="small muted">Extras {i.extras.total} (wd {i.extras.wd}, nb {i.extras.nb}, b {i.extras.b}, lb {i.extras.lb})</p>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Bowling, innings {i.innings}</caption>
              <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
              <tbody>{i.bowlers.map((b: any) => (
                <tr key={b.name}><th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.economy}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

const BUCKETS = ['0-5', '6-10', '11+'];
function Predict({ state, user, board, requireLogin }: { state: any; user: User | null; board: any[]; requireLogin: () => void }) {
  const MATCH_ID = useMatchId();
  const [mine, setMine] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const next = state.nextOver;
  const loadMine = () => user && api(`/matches/${MATCH_ID}/predictions/me`).then((r) => setMine(r.predictions)).catch(() => {});
  useEffect(() => { loadMine(); }, [user, state.lastSeq - (state.lastSeq % 6)]);
  const already = next && mine.find((p) => p.innings === next.innings && p.over === next.over);

  const predict = async (bucket: string) => {
    if (!user) return requireLogin();
    setBusy(true); setMsg(null);
    try {
      await api(`/matches/${MATCH_ID}/predictions`, { body: { innings: next.innings, over: next.over, bucket } });
      setMsg({ ok: true, text: `Locked in ${bucket} for over ${next.over + 1}. Good luck!` });
      loadMine();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <div className="card">
        <h3>Predict the next over</h3>
        {!next ? <p className="muted">No overs left to predict in this match. A new match starts soon.</p> : (
          <>
            <p className="muted small">How many runs in <b>innings {next.innings}, over {next.over + 1}</b>? Locks when its first ball is bowled. 10 points for the right bucket, 3 for the next one.</p>
            {already ? <p>You picked <b>{already.bucket}</b> for this over.</p> : (
              <div className="buckets" role="group" aria-label="Runs bucket">
                {BUCKETS.map((b) => <button key={b} className="btn bucket" disabled={busy} onClick={() => predict(b)}>{b}</button>)}
              </div>
            )}
          </>
        )}
        {msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}
        {!user && <p className="small muted">Log in to play.</p>}
      </div>
      {user && mine.length > 0 && (
        <div className="card">
          <h3>Your predictions</h3>
          <ul className="plain">{mine.map((p) => <li key={`${p.innings}-${p.over}`}>Inns {p.innings} · over {p.over + 1}: {p.bucket} → {p.points === null ? <span className="muted">pending</span> : <b>{p.points} pts</b>}</li>)}</ul>
        </div>
      )}
      <div className="card">
        <h3>Leaderboard</h3>
        {board.length === 0 ? <Empty text="No predictions yet. Be the first!" /> : (
          <ol className="board">{board.map((r) => (
            <li key={r.userId} className={user?.id === r.userId ? 'me' : ''}><span className="rank">#{r.rank}</span><span className="name">{r.name}</span><b>{r.points}</b></li>
          ))}</ol>
        )}
      </div>
    </div>
  );
}

function Chat({ chat, user, requireLogin }: { chat: any[]; user: User | null; requireLogin: () => void }) {
  const MATCH_ID = useMatchId();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.length]);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return requireLogin();
    if (!text.trim()) return;
    setBusy(true); setErr('');
    try { await api(`/matches/${MATCH_ID}/chat`, { body: { text } }); setText(''); }
    catch (e) {
      const a = e as ApiError;
      setErr(a.status === 422 ? `Blocked by moderation${a.body?.reason ? `: ${a.body.reason}` : ''}. Keep it friendly!` : a.message);
    } finally { setBusy(false); }
  };
  return (
    <div className="chat">
      <div className="chat-list" aria-live="polite" aria-label="Fan chat" tabIndex={0}>
        {chat.length === 0 ? <Empty text="No messages yet. Say hi!" /> : chat.map((m) => (
          <div key={m.id} className={`msg ${user?.id === m.userId ? 'mine' : ''}`}><b>{m.name}</b> {m.text}</div>
        ))}
        <div ref={end} />
      </div>
      <form className="row" onSubmit={send}>
        <label htmlFor="chat-input" className="sr-only">Message</label>
        <input id="chat-input" value={text} maxLength={280} onChange={(e) => setText(e.target.value)} placeholder={user ? 'Cheer your team…' : 'Log in to chat'} />
        <button className="btn" disabled={busy}>Send</button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}

const SUGGESTIONS = ['Who is the top scorer?', 'Best bowler so far?', 'How many sixes?', 'What is the required run rate?', 'Who is batting now?'];
function Ask() {
  const MATCH_ID = useMatchId();
  const [qs, setQs] = useState<{ q: string; a?: string; err?: string }[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setBusy(true); setText('');
    setQs((x) => [{ q: question }, ...x]);
    try {
      const r = await api(`/matches/${MATCH_ID}/ask`, { body: { question } });
      setQs((x) => x.map((it, i) => (i === 0 ? { ...it, a: r.answer } : it)));
    } catch (e) { setQs((x) => x.map((it, i) => (i === 0 ? { ...it, err: (e as Error).message } : it))); }
    finally { setBusy(false); }
  };

  const voice = () => {
    const rec = new SR(); rec.lang = 'en-IN'; rec.interimResults = false;
    rec.onresult = (e: any) => { const t = e.results[0][0].transcript; ask(t); };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true); rec.start();
  };

  return (
    <div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label htmlFor="ask-input" className="sr-only">Ask about this match</label>
        <input id="ask-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask anything about this match" maxLength={300} />
        {SR && <button type="button" className="btn ghost" onClick={voice} aria-label="Ask by voice" aria-pressed={listening}>{listening ? '…' : '🎤'}</button>}
        <button className="btn" disabled={busy}>Ask</button>
      </form>
      <div className="chips">{SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}</div>
      <p className="small muted">Answers come only from this match's stored ball-by-ball data. If the data can't answer, it says so.</p>
      {qs.map((x, i) => (
        <div className="card qa" key={qs.length - i}>
          <div className="q">{x.q}</div>
          <div className="a" aria-live="polite">{x.err ? <span className="error">{x.err}</span> : x.a ?? <span className="muted">Thinking…</span>}</div>
        </div>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) { return <p className="empty">{text}</p>; }
function Skeleton() {
  return <div aria-busy="true" aria-label="Loading match"><div className="skel big" /><div className="skel" /><div className="skel" /><div className="skel" /></div>;
}
function ErrorState({ msg, retry }: { msg: string; retry: () => void }) {
  return <div className="card" role="alert"><h3>Couldn't load the match</h3><p className="muted">{msg}</p><button className="btn" onClick={retry}>Try again</button></div>;
}


function PushToggle() {
  const matchId = useMatchId();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { isPushOn().then(setOn); }, []);
  if (!pushSupported()) return null;
  const toggle = async () => {
    setBusy(true);
    try { if (on) { await disablePush(); setOn(false); } else { setOn(await enablePush(matchId)); } }
    finally { setBusy(false); }
  };
  return (
    <button className="bell" onClick={toggle} disabled={busy} aria-pressed={on} aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'} title="Wicket alerts">
      {on ? '🔔' : '🔕'}
    </button>
  );
}

function Admin({ onMatchCreated }: { onMatchCreated: (id: string) => void }) {
  const matchId = useMatchId();
  const [msg, setMsg] = useState('');
  const [stats, setStats] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg('');
    try { setMsg(await fn()); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const loadStats = () => api('/admin/stats').then(setStats).catch(() => {});
  useEffect(() => { loadStats(); }, []);
  return (
    <div>
      <div className="card">
        <h3>Simulator · {matchId === 'demo' ? 'live demo' : matchId}</h3>
        <p className="small muted">Bowl extra balls now. The demo also bowls on its own every few seconds.</p>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => run(async () => { const r = await api(`/matches/${matchId}/simulate`, { body: { count: 1 } }); return `Bowled ${r.balls.length} ball`; })}>Bowl 1 ball</button>
          <button className="btn ghost" disabled={busy} onClick={() => run(async () => { const r = await api(`/matches/${matchId}/simulate`, { body: { count: 6 } }); return `Bowled ${r.balls.length} balls`; })}>Bowl 6</button>
        </div>
      </div>
      <div className="card">
        <h3>New test match</h3>
        <p className="small muted">A 2-over match that only moves when you press Bowl. Handy for demos.</p>
        <button className="btn" disabled={busy} onClick={() => run(async () => { const r = await api('/matches', { body: { overs: 2 } }); onMatchCreated(r.match.id); return `Created ${r.match.id}`; })}>Create match</button>
      </div>
      <div className="card">
        <h3>Live stats <button className="link" onClick={loadStats}>Refresh</button></h3>
        {stats ? (
          <ul className="plain small">
            <li>Open WebSocket connections: <b>{stats.connections}</b></li>
            <li>Reconnect replays from memory / DB: <b>{stats.replay.fromMemory}</b> / <b>{stats.replay.fromDb}</b></li>
            <li>This instance drives the simulator: <b>{stats.simulatorLeader ? 'yes' : 'no'}</b></li>
          </ul>
        ) : <p className="muted">Loading…</p>}
      </div>
      {msg && <p role="status" className="ok">{msg}</p>}
    </div>
  );
}
