import express from 'express';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { feed, isDatabaseDown, migrate, pool } from './db.js';
import { api } from './routes.js';
import { attachHub, closeFans } from './hub.js';
import { meter, pageFiles, securityHeaders } from './http.js';
import { initBus } from './bus.js';
import { ensureAdmin } from './auth.js';
import { askToLead, ensureDemoMatch, startCleanup, startDemoLoop, stopDemoLoop } from './services/runner.js';
import { registerPredictionHooks } from './services/predictions.js';
import { getMatch } from './services/live.js';
import { registerCommentaryHook } from './ai/commentary.js';
import { registerSummaryHook } from './ai/summary.js';
import { llmEnabled } from './ai/llm.js';
import { initPush, registerPushHook } from './services/push.js';
import { keepAiCounts, saveAiCounts } from './services/ai-count.js';
import { month, startMeter } from './services/traffic.js';
import { warmUp } from './warmup.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.disable('etag'); // live answers change with every ball, so hashing each one saves nothing (files keep theirs)
app.use(meter);
app.use(securityHeaders);
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  // These protect a page. On JSON they only make every reply twice as big, and a fan without a live connection asks once a second.
  res.removeHeader('Content-Security-Policy');
  res.removeHeader('Permissions-Policy');
  res.setHeader('Cache-Control', 'no-store'); // it is live: never show a stored copy as new
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api', api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built React app (single origin: no CORS / WS-URL issues in prod).
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = [path.resolve(here, '../../client/dist'), path.resolve(here, '../../../client/dist')].find((p) => fs.existsSync(p));
if (clientDist) {
  app.use(pageFiles(clientDist)); // the service worker is always revalidated, or fans could be stuck on an old one
  // Link previews need the picture's full address, which only the running server knows.
  const page = fs
    .readFileSync(path.join(clientDist, 'index.html'), 'utf8')
    .replace('content="/og.png"', `content="${config.publicUrl.replace(/\/$/, '')}/og.png"`);
  app.get(/^\/(?!api|ws).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(page);
  });
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  // Bad requests (a broken URL escape, a body over the size limit...) are the client's mistake, not a 500.
  const status = Number(err?.status ?? err?.statusCode);
  if (status >= 400 && status < 500)
    return res.status(status).json({ error: status === 413 ? 'Request body is too large' : 'Bad request' });
  if (isDatabaseDown(err)) {
    console.warn('[api] database unavailable:', err.message);
    res.setHeader('Retry-After', '3');
    return res.status(503).json({ error: "The server can't reach its database right now. Please try again in a moment." });
  }
  console.error('[api]', err);
  res.status(500).json({ error: 'Internal server error' });
});

/** Refuse to run in production with the dev defaults (safety). */
function checkProductionSecrets() {
  if (process.env.NODE_ENV !== 'production') return;
  const problems = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be set (32+ random characters)');
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'Admin@12345' || process.env.ADMIN_PASSWORD.length < 10)
    problems.push('ADMIN_PASSWORD must be set (10+ characters, not the dev default)');
  if (!process.env.DATABASE_URL) problems.push('DATABASE_URL must be set');
  if (problems.length) {
    console.error('[config] refusing to start:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
}

/** A database that is restarting, or not reachable yet, is worth waiting for (2 minutes); anything else is fatal. */
async function whenDatabaseIsUp(fn: () => Promise<void>) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e: any) {
      if (!isDatabaseDown(e) || i >= 60) throw e;
      if (i % 5 === 0) console.warn('[db] not available yet, waiting:', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  checkProductionSecrets();
  await whenDatabaseIsUp(migrate);
  await ensureAdmin();
  await ensureDemoMatch();
  await getMatch('demo'); // into memory, before the first fan asks
  await startMeter();
  await keepAiCounts();
  initBus();
  registerPredictionHooks();
  registerCommentaryHook();
  registerSummaryHook();
  await initPush().catch((e) => console.error('[push] disabled', e.message));
  registerPushHook();
  warmUp(); // before anybody can ask, and before this server bowls
  const server = createServer(app);
  attachHub(server, askToLead);
  server.listen(config.port, () =>
    console.log(`[krikbuzz] listening on :${config.port} (LLM ${llmEnabled() ? 'on' : 'off: template fallbacks'})`),
  );
  startDemoLoop();
  startKeepAlive();
  startCleanup();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => shutdown(server, signal));
}

/**
 * The host is replacing this server (every deploy does). As a container's main process
 * Node ignores SIGTERM unless it is handled, and until this process ended it would keep
 * the simulator lock, leaving fans on the new server without live balls. So: finish the
 * ball in progress, free the lock, send the fans over (they reconnect with `since`), then exit.
 */
let closing = false;
async function shutdown(server: Server, signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[krikbuzz] ${signal}: shutting down`);
  setTimeout(() => process.exit(0), 8_000); // whatever happens, well inside the host's 30 s
  await stopDemoLoop().catch(() => {});
  closeFans(1012, 'server restarting');
  server.close();
  await new Promise((r) => setTimeout(r, 1_500)); // let the last ball's scoring and commentary finish
  server.closeAllConnections();
  if (config.trafficAMonth) await month.save().catch(() => {}); // the next server starts from there
  if (llmEnabled()) await saveAiCounts();
  await Promise.all([pool, feed].map((p) => p.end().catch(() => {})));
  process.exit(0);
}

/**
 * Free hosts (Render) put a service to sleep after 15 min without inbound
 * traffic, which would pause the always-live demo. Requesting our own public
 * URL goes through the host's edge, so it counts as inbound traffic.
 * One tiny request every 5 minutes; a GitHub Action pings too, as a backup.
 */
function startKeepAlive() {
  if (!config.publicUrl) return;
  const url = `${config.publicUrl.replace(/\/$/, '')}/api/health`;
  const ping = () =>
    fetch(url, { signal: AbortSignal.timeout(10_000) })
      .then((r) => {
        if (!r.ok) console.warn('[keep-alive] HTTP', r.status);
      })
      .catch((e) => console.warn('[keep-alive]', e.message));
  setInterval(ping, config.keepAliveMs).unref();
  console.log(`[keep-alive] pinging ${url} every ${Math.round(config.keepAliveMs / 1000)} s`);
}

// Safety net: a rejected promise nobody handled is logged, it doesn't take the live match down.
process.on('unhandledRejection', (e) => console.error('[unhandled rejection]', e));

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
