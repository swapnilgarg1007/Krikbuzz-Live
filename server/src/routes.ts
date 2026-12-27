import { gzipSync } from 'node:zlib';
import { commentaryStats, tried } from './ai/commentary.js';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { login, logout, requireAuth, requireRole, signToken, signup, optionalUser, tokenUserId } from './auth.js';
import { purgeTestData } from './services/testdata.js';
import { q } from './db.js';
import { getBallsSince, hasOlder, listMatches } from './services/balls.js';
import { ballText, getMatch, viewMatch, type LiveMatch } from './services/live.js';
import { BUCKETS, PredictionError, leaderboard, myPredictions, placePrediction, standing } from './services/predictions.js';
import { ChatError, postChat, recentChat } from './services/chat.js';
import { aiCounts, triedSummaries } from './ai/report.js';
import { askMatch } from './ai/ask.js';
import { askToLead, bowl, createMatch, isDemoLeader } from './services/runner.js';
import { getLastMatch } from './services/lastmatch.js';
import { clientIp } from './http.js';
import { month } from './services/traffic.js';
import { config } from './config.js';
import { SQUADS } from './cricket/simulator.js';
import type { Ball } from './cricket/types.js';
import { nextMatchOver, type MatchState } from './cricket/scorecard.js';
import { removeSubscription, saveSubscription, vapidPublicKey } from './services/push.js';
import { llmUsage } from './ai/llm.js';
import { HEAVY_BALLS, clientCount, heavyReads, noteHttpViewer, notesAfter, replayStats } from './hub.js';
import { cleanName, whyNameRejected } from './services/names.js';
import { RateLimiter, SlidingWindowLimiter } from './services/chat-limiter.js';

export const api = Router();

const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<any>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res, next).catch(next);

const bad = (res: Response, err: z.ZodError) =>
  res.status(400).json({ error: 'Invalid request', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });

/**
 * Brute-force protection. Only FAILED logins count, so a fan who signs in normally
 * (or a whole campus behind one IP) is never locked out:
 *  - 10 wrong passwords per account per IP in 15 minutes;
 *  - 100 wrong passwords per IP in 15 minutes, across all accounts.
 * The account limit is per IP, so nobody can lock another fan (or the admin) out.
 * Sign-ups: 60 a minute per IP.
 */
const LOGIN_WINDOW = 15 * 60_000;
const accountFails = new SlidingWindowLimiter(10, LOGIN_WINDOW);
const ipFails = new SlidingWindowLimiter(100, LOGIN_WINDOW);
const signupLimiter = new SlidingWindowLimiter(60, 60_000);
const tooMany = (res: Response, waitMs: number, error: string) => {
  res.setHeader('Retry-After', Math.ceil(waitMs / 1000));
  return res.status(429).json({ error, retryAfterMs: waitMs });
};
const ASKS_PER_MINUTE = 120;
const askLimiter = new SlidingWindowLimiter(ASKS_PER_MINUTE, 60_000);
/** Most questions are answered without the AI. It may put 100 an hour in other words for one address. */
const rewordLimiter = new SlidingWindowLimiter(100, 60 * 60_000);
const pushLimiter = new SlidingWindowLimiter(30, 60_000);
/**
 * The demo admin login is public (graders need it), so admin writes are capped.
 * Demo: 20 extra balls a minute for one address and 60 for all of them together, counted in balls and
 * not in calls, so nobody can run the match away from the fans. Test matches: 30 created per hour per IP.
 */
const demoSimLimiter = new SlidingWindowLimiter(config.demoExtraBalls, 60_000);
const demoSimTogether = new SlidingWindowLimiter(config.demoExtraBalls * 3, 60_000);
const DEMO_AT_ONCE = 6;
const createMatchLimiter = new SlidingWindowLimiter(30, 60 * 60_000);

api.get('/health', (_req, res) => {
  if (config.commit) res.setHeader('X-Commit', config.commit);
  res.json({ status: 'ok' });
});
/** /health says that the server runs, as the brief fixes it. This one says whether it can also store a ball. */
api.get(
  '/ready',
  wrap(async (_req, res) => {
    const late = new Promise((_ok, no) => setTimeout(no, 2_000));
    const ok = await Promise.race([q('SELECT 1'), late]).then(
      () => true,
      () => false,
    );
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'the database does not answer' });
  }),
);
// Any other request means fans are using this instance (health checks don't count).
api.use((_req, _res, next) => {
  askToLead();
  next();
});

/** Postgres text can't hold a NUL byte, so strip control characters from anything we store. */
const text = () =>
  z.string().transform((s) => {
    const t = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    return /[^\p{Cc}\p{Cf}\p{Z}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufe00-\ufe0f]/u.test(t) ? t : ''; // only invisible characters: that is an empty message
  });

const SignupBody = z.object({
  email: z.string().trim().max(254).email(),
  // bcrypt reads 72 bytes and ignores the rest, so a longer password would match others that start the same.
  password: z
    .string()
    .min(6)
    .refine((p) => p.trim(), 'must be more than spaces')
    .refine((p) => Buffer.byteLength(p) <= 72, 'must be at most 72 characters (fewer with accents or emoji)'),
  name: z.string().transform(cleanName).pipe(z.string().min(1).max(50)),
});
api.post(
  '/auth/signup',
  wrap(async (req, res) => {
    const wait = signupLimiter.check(clientIp(req));
    if (wait) return tooMany(res, wait, 'Too many sign-ups from this network; try again in a minute');
    const p = SignupBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const why = whyNameRejected(p.data.name);
    if (why) return res.status(422).json({ error: 'Please choose another display name', reason: why });
    const user = await signup(p.data.email, p.data.password, p.data.name);
    if (!user) return res.status(409).json({ error: 'Email already registered' });
    res.status(201).json({ token: signToken(user), user });
  }),
);

const LoginBody = z.object({ email: z.string().trim().email(), password: z.string().min(1) });
api.post(
  '/auth/login',
  wrap(async (req, res) => {
    const p = LoginBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const ip = clientIp(req);
    const account = `${ip}|${p.data.email.toLowerCase()}`;
    // Count the attempt before checking it, so parallel guesses can't slip under the limit.
    const wait = Math.max(accountFails.wait(account), ipFails.wait(ip));
    if (wait) return tooMany(res, wait, 'Too many wrong passwords; try again later');
    accountFails.check(account);
    ipFails.check(ip);
    const user = await login(p.data.email, p.data.password);
    if (user) {
      accountFails.forget(account);
      ipFails.undo(ip);
    }
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });
    res.json({ token: signToken(user), user });
  }),
);

api.get('/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));
api.post(
  '/auth/logout',
  requireAuth,
  wrap(async (req, res) => {
    await logout(req);
    res.json({ ok: true });
  }),
);

// Fans see only the always-live demo; admin test matches are listed for admins only.
/**
 * Following a match is open to everybody, so it is limited per address: 300 requests a
 * second, and 1,500 at once. That lets a venue of 500 phones open the page together, but
 * not a script hammer it. (Health checks aren't limited.)
 */
const perSecond = new RateLimiter(config.readsPerSecond, config.readsPerSecond * 5);
api.use('/matches', (req, res, next) => {
  const wait = perSecond.check(clientIp(req));
  if (wait) tooMany(res, wait, 'Too many requests, please slow down');
  else next();
});

api.get(
  '/matches',
  wrap(async (req, res) => {
    const [all, user] = await Promise.all([listMatches(), optionalUser(req)]);
    res.json({ matches: user?.role === 'admin' ? all : all.filter((m) => m.id === 'demo') });
  }),
);

/** The over fans can predict right now. Overs are 0-based, matching ball.over (over 0 = the first over). */
function predictionWindow(state: MatchState) {
  const n = state.nextOver;
  return n
    ? { cycle: state.cycle, innings: n.innings, over: n.over, label: `Innings ${n.innings}, over ${n.over + 1}`, overIndexing: '0-based' }
    : null;
}

async function loadMatch(req: Request, res: Response, find = getMatch): Promise<LiveMatch | null> {
  const m = await find(String(req.params.id));
  if (!m) res.status(404).json({ error: 'Match not found' });
  return m;
}

/**
 * Full derived state: scorecard, target, next predictable over, summaries. With ?balls=1
 * the balls of this match come along, which is all a page needs to open: from there the
 * browser keeps the score itself, ball by ball, with the same scorecard code.
 *
 * It is written out once per ball, from memory, and the same bytes go to everybody (one
 * copy, however many are being sent). Only the number of viewers is added at the end. A
 * browser gets it compressed, about an eighth of the size: quicker on a slow phone, and the
 * free host counts every byte.
 */
const pageOf = (m: LiveMatch, balls: boolean) =>
  m.once(`page ${balls}`, () =>
    Buffer.from(
      JSON.stringify({
        match: { id: m.id, title: m.title, teams: m.state.teams, oversPerInnings: m.oversPerInnings, cycle: m.cycle },
        state: m.state,
        predictionWindow: predictionWindow(m.state),
        nextMatchWindow: nextMatchOver(m.state),
        summaries: m.summariesOf(m.cycle),
        lastMatch: getLastMatch(m),
        ...(balls ? { balls: m.ballsOf(m.cycle) } : {}),
      }).slice(0, -1),
    ),
  );
api.get(
  '/matches/:id',
  wrap(async (req, res) => {
    const m = await loadMatch(req, res, viewMatch);
    if (!m) return;
    const balls = req.query.balls === '1',
      page = pageOf(m, balls),
      viewers = clientCount(m.id),
      end = Buffer.from(`,"viewers":${viewers}}`);
    res.type('json').vary('Accept-Encoding');
    if (page.length > 1000 && req.acceptsEncodings('gzip')) {
      const small = m.once(`page ${balls} ${viewers} gzip`, () => gzipSync(Buffer.concat([page, end])));
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', small.length);
      return res.end(small);
    }
    res.setHeader('Content-Length', page.length + end.length);
    res.write(page);
    res.end(end);
  }),
);

/**
 * Pages of old balls are read from the database, on the thread that also sends the live ones. So there is a
 * limit for everybody together, and a smaller one for each address: nobody can use up what the others need.
 */
const oldPages = { each: new SlidingWindowLimiter(6, 10_000), together: new SlidingWindowLimiter(12, 10_000) };
const waitForOldPage = (ip: string) => oldPages.each.check(ip) || oldPages.together.check('all');

/**
 * Every ball with seq > since, up to the newest one. The demo has weeks of them, so a reply holds
 * the last 5,000 at most; if there are older ones, `older` says how to ask for the 1,000 before.
 */
api.get(
  '/matches/:id/balls',
  wrap(async (req, res) => {
    const m = await loadMatch(req, res);
    if (!m) return;
    noteHttpViewer(m.id); // a polling fan counts as watching (for AI commentary)
    const whole = (x: unknown) => {
      const n = Math.floor(Number(x));
      return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : null;
    };
    const since = whole(req.query.since ?? 0),
      before = req.query.before === undefined ? undefined : whole(req.query.before);
    if (since === null || before === null)
      return res.status(400).json({ error: `${since === null ? 'since' : 'before'} must be a non-negative integer` });
    // Without a socket the page also asks for what else happened (&after=): hub.ts.
    const rest = req.query.after === undefined ? '' : `,${notesAfter(m.id, Number(req.query.after))}`;
    const list = (balls: Ball[]) => `{"balls":[${balls.map(ballText).join(',')}]`;
    if (m.lastSeq - since <= HEAVY_BALLS && before === undefined)
      return res.type('json').send(`${list(await getBallsSince(m.id, since))}${rest}}`);
    // Everything there is (`since=0`) comes from memory. When many on one address ask for that at once, the rest
    // get this match and the one before it, and `older` leads further back: nobody is turned away.
    const busy = heavyReads.check(clientIp(req)),
      short = busy > 0 && before === undefined && since < m.oldest - 1;
    const wait = short ? 0 : busy || (before === undefined ? 0 : waitForOldPage(clientIp(req)));
    if (wait) return tooMany(res, wait, 'Too many requests for the whole history; ask for the balls after the last one you have');
    const all = await getBallsSince(m.id, short ? m.recentFrom - 1 : since, before),
      first = all[0]?.seq;
    const older =
      first !== undefined && (await hasOlder(m.id, since, first))
        ? `,"older":"/api/matches/${encodeURIComponent(m.id)}/balls?since=${since}&before=${first}"`
        : '';
    const write = () => Buffer.from(list(all)),
      end = Buffer.from(`${older}${rest}}`);
    const balls = before === undefined ? m.once(`balls ${first}`, write) : write(); // the same bytes for everybody
    res.type('json').setHeader('Content-Length', balls.length + end.length);
    res.write(balls);
    res.end(end);
  }),
);

/** A whole number, or one written as text. Number(null) and Number('') are 0, and nobody who sends those means over 0. */
const wholeNumber = z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number<number | string>().int());
/** "0–5" and "0 - 5" are the range they look like. */
const bucket = z
  .string()
  .transform((s) => s.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ''))
  .pipe(z.enum(BUCKETS as [string, ...string[]]));
const PredictionBody = z.object({ innings: wholeNumber, over: wholeNumber, bucket, cycle: wholeNumber.optional() });
api.post(
  '/matches/:id/predictions',
  requireAuth,
  wrap(async (req, res) => {
    const p = PredictionBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    try {
      const pred = await placePrediction(
        req.user!.id,
        String(req.params.id),
        p.data.innings,
        p.data.over,
        p.data.bucket as any,
        p.data.cycle,
      );
      res.status(201).json({ prediction: pred });
    } catch (e) {
      if (e instanceof PredictionError) {
        const state = (await getMatch(String(req.params.id)).catch(() => null))?.state;
        return res
          .status(e.status)
          .json({ error: e.message, open: state ? predictionWindow(state) : null, nextMatchWindow: state ? nextMatchOver(state) : null });
      }
      throw e;
    }
  }),
);

api.get(
  '/matches/:id/predictions/me',
  requireAuth,
  wrap(async (req, res) => {
    const m = await loadMatch(req, res, viewMatch);
    if (!m) return;
    res.json({ predictions: await myPredictions(req.user!.id, m.id) });
  }),
);

/** The top 20, how many fans have played, and (signed in) your own line wherever you stand. */
api.get(
  '/matches/:id/leaderboard',
  wrap(async (req, res) => {
    const m = await loadMatch(req, res, viewMatch);
    if (!m) return;
    const only = req.query.match === 'this' ? m.cycle : undefined; // or all matches of the demo together
    res.json({ leaderboard: await leaderboard(m.id, only), ...(await standing(m.id, tokenUserId(req), only)) });
  }),
);

api.get(
  '/matches/:id/chat',
  wrap(async (req, res) => {
    const m = await loadMatch(req, res, viewMatch);
    if (!m) return;
    res.json({ messages: await recentChat(m.id) });
  }),
);

const ChatBody = z.object({ text: text() });
api.post(
  '/matches/:id/chat',
  requireAuth,
  wrap(async (req, res) => {
    const m = await loadMatch(req, res);
    if (!m) return;
    const p = ChatBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    try {
      res.status(201).json({ message: await postChat(req.user!, m.id, p.data.text, clientIp(req)) });
    } catch (e) {
      if (e instanceof ChatError) {
        if (e.extra.retryAfterMs) res.setHeader('Retry-After', Math.ceil(Number(e.extra.retryAfterMs) / 1000));
        return res.status(e.status).json({ error: e.message, ...e.extra });
      }
      throw e;
    }
  }),
);

const AskBody = z.object({ question: z.string().trim().min(1).max(300) });
api.post(
  '/matches/:id/ask',
  wrap(async (req, res) => {
    const m = await loadMatch(req, res);
    if (!m) return;
    const p = AskBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const ip = clientIp(req);
    const wait = askLimiter.check(ip);
    res.setHeader('RateLimit-Limit', ASKS_PER_MINUTE);
    res.setHeader('RateLimit-Remaining', askLimiter.remaining(ip));
    if (wait) return tooMany(res, wait, 'Too many questions, try again in a minute');
    const last = m.id === 'demo' ? getLastMatch(m) : undefined;
    res.json(await askMatch(p.data.question, m.state, m.ballsOf(m.cycle), last, () => !rewordLimiter.check(ip))); // { answer, source, basis? }
  }),
);

/** Admin only: bowl the next N balls now (body: { count?: 1..30 }). */
const SimBody = z.object({ count: wholeNumber.pipe(z.number().min(1).max(30)).default(1) });
api.post(
  '/matches/:id/simulate',
  requireAuth,
  requireRole('admin'),
  wrap(async (req, res) => {
    const m = await loadMatch(req, res);
    if (!m) return;
    const p = SimBody.safeParse(req.body ?? {});
    if (!p.success) return bad(res, p.error);
    let count = p.data.count;
    if (m.id === 'demo') {
      const ip = clientIp(req),
        wait = demoSimLimiter.wait(ip) || demoSimTogether.wait('demo');
      if (wait)
        return tooMany(
          res,
          wait,
          `The live demo takes ${config.demoExtraBalls} extra balls a minute, so that fans can follow it. Try again shortly, or create a test match`,
        );
      // More than is allowed is bowled as far as it is.
      count = Math.min(count, DEMO_AT_ONCE, demoSimLimiter.remaining(ip), demoSimTogether.remaining('demo'));
      demoSimLimiter.checkMany(ip, count);
      demoSimTogether.checkMany('demo', count);
    }
    noteHttpViewer(m.id); // someone asked for these balls, so they get AI commentary
    // bowl() puts each ball in the match's queue, in turn with the demo's own, and picks the
    // match up from its stored balls if this server has only just started.
    // The demo is always live: if a match ends, the next one starts within one ball's time,
    // so wait for it instead of turning the caller away.
    const balls = [],
      giveUpAt = Date.now() + (m.id === 'demo' && config.runSimulator ? config.ballIntervalMs + 2_000 : 0);
    while (balls.length < count) {
      const r = await bowl(m.id);
      if (r) balls.push(r.ball);
      if (r && !r.matchOver) continue;
      if (balls.length === count || Date.now() >= giveUpAt) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (!balls.length)
      return res
        .status(409)
        .json({ error: m.id === 'demo' ? 'The match has just ended; the next one starts in a moment' : 'Match is over' });
    const note =
      count < p.data.count
        ? `Bowled ${balls.length} of ${p.data.count}: the live demo takes ${DEMO_AT_ONCE} balls a call and ${config.demoExtraBalls} a minute. A test match has no such limit`
        : undefined;
    res.status(201).json({ balls, note });
  }),
);

/** Admin only: create a match that is driven by /simulate (for demos and tests). */
const CreateMatchBody = z.object({ overs: wholeNumber.pipe(z.number().min(1).max(20)).default(2) });
api.post(
  '/matches',
  requireAuth,
  requireRole('admin'),
  wrap(async (req, res) => {
    const p = CreateMatchBody.safeParse(req.body ?? {});
    if (!p.success) return bad(res, p.error);
    const wait = createMatchLimiter.check(clientIp(req));
    if (wait) return tooMany(res, wait, 'Too many test matches; try again later');
    const [a, b] = Object.keys(SQUADS);
    const id = await createMatch(a, b, p.data.overs);
    res.status(201).json({ match: { id, teams: [a, b], oversPerInnings: p.data.overs } });
  }),
);

/**
 * Clears our own automated-test accounts and every test match, for the test suite.
 * The admin login is public on the live site, so there the route doesn't exist: that
 * data is hidden from fans anyway, and removed by the hourly clean-up.
 */
if (!config.production) {
  api.post(
    '/admin/purge-test-data',
    requireAuth,
    requireRole('admin'),
    wrap(async (_req, res) => {
      res.json({ removed: await purgeTestData() });
    }),
  );
}

/** What the AI did since the server started, and what the checks did about it: for everybody (the page "How the AI is checked"). */
api.get('/ai', (_req, res) => {
  const { ai, template, rejectedLines } = commentaryStats;
  res.json({ ...aiCounts, commentary: { ai, written: template, turnedDown: rejectedLines.slice(0, 5) } });
});

api.get('/admin/stats', requireAuth, requireRole('admin'), (_req, res) => {
  res.json({
    connections: clientCount(),
    demoViewers: clientCount('demo'),
    replay: replayStats,
    simulatorLeader: isDemoLeader(),
    traffic: config.trafficAMonth ? month.report() : null,
    llm: llmUsage(),
    commentary: commentaryStats,
  });
});

/** Every line the AI wrote for the last few hundred balls, shown or not, and why; and its last innings summaries. checks/commentary.mjs reads it. */
api.get('/admin/commentary', requireAuth, requireRole('admin'), (req, res) => {
  const after = Number(req.query.after) || 0;
  res.json({ tried: tried.filter((t) => t.n > after), summaries: triedSummaries });
});

// Web Push (bonus): wicket alerts even when the app is closed.
api.get('/push/key', (_req, res) => res.json({ publicKey: vapidPublicKey() || null }));
const PushBody = z.object({ subscription: z.any(), matchId: z.string().default('demo') });
api.post(
  '/push/subscribe',
  wrap(async (req, res) => {
    const p = PushBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const wait = pushLimiter.check(clientIp(req));
    if (wait) return tooMany(res, wait, 'Too many requests; try again in a minute');
    try {
      await saveSubscription(p.data.subscription, p.data.matchId, null);
    } catch {
      return res.status(400).json({ error: 'Invalid push subscription' });
    }
    res.status(201).json({ ok: true });
  }),
);
api.post(
  '/push/unsubscribe',
  wrap(async (req, res) => {
    const wait = pushLimiter.check(clientIp(req));
    if (wait) return tooMany(res, wait, 'Too many requests; try again in a minute');
    const endpoint = String(req.body?.endpoint ?? '');
    if (endpoint) await removeSubscription(endpoint);
    res.json({ ok: true });
  }),
);
