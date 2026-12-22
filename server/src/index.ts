import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { migrate } from './db.js';
import { api } from './routes.js';
import { attachHub } from './hub.js';
import { initBus } from './bus.js';
import { ensureAdmin } from './auth.js';
import { purgeTestData } from './services/testdata.js';
import { ensureDemoMatch, startDemoLoop, startTestMatchCleanup } from './services/runner.js';
import { registerPredictionHooks } from './services/predictions.js';
import { registerCommentaryHook } from './ai/commentary.js';
import { registerSummaryHook } from './ai/summary.js';
import { llmEnabled } from './ai/llm.js';
import { initPush, registerPushHook } from './services/push.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api', api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built React app (single origin: no CORS / WS-URL issues in prod).
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = [path.resolve(here, '../../client/dist'), path.resolve(here, '../../../client/dist')].find((p) => fs.existsSync(p));
if (clientDist) {
  // The service worker must always be revalidated, or fans could be stuck on an old one.
  app.get('/sw.js', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(clientDist, 'sw.js')); });
  app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  // Bad requests (a broken URL escape, a body over the size limit...) are the client's mistake, not a 500.
  const status = Number(err?.status ?? err?.statusCode);
  if (status >= 400 && status < 500) return res.status(status).json({ error: status === 413 ? 'Request body is too large' : 'Bad request' });
  console.error('[api]', err);
  res.status(500).json({ error: 'Internal server error' });
});

/** Refuse to run in production with the dev defaults (safety). */
function checkProductionSecrets() {
  if (process.env.NODE_ENV !== 'production') return;
  const problems = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be set (32+ random characters)');
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'Admin@12345' || process.env.ADMIN_PASSWORD.length < 10) problems.push('ADMIN_PASSWORD must be set (10+ characters, not the dev default)');
  if (!process.env.DATABASE_URL) problems.push('DATABASE_URL must be set');
  if (problems.length) { console.error('[config] refusing to start:\n - ' + problems.join('\n - ')); process.exit(1); }
}

async function main() {
  checkProductionSecrets();
  await migrate();
  await ensureAdmin();
  // Test accounts and test matches never survive a deploy.
  await purgeTestData().then((r) => { if (r.users || r.matches) console.log(`[cleanup] removed ${r.users} test users, ${r.matches} test matches`); })
    .catch((e) => console.warn('[cleanup]', e.message));
  await ensureDemoMatch();
  await initBus();
  registerPredictionHooks();
  registerCommentaryHook();
  registerSummaryHook();
  await initPush().catch((e) => console.error('[push] disabled', e.message));
  registerPushHook();
  const server = createServer(app);
  attachHub(server);
  server.listen(config.port, () => console.log(`[krikbuzz] listening on :${config.port} (LLM ${llmEnabled() ? 'on' : 'off: template fallbacks'})`));
  const demo = () => startDemoLoop().catch((e) => { console.error('[sim] failed to start, retrying', e.message); setTimeout(demo, 5000); });
  demo();
  startKeepAlive();
  startTestMatchCleanup();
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
  const ping = () => fetch(url, { signal: AbortSignal.timeout(10_000) })
    .then((r) => { if (!r.ok) console.warn('[keep-alive] HTTP', r.status); })
    .catch((e) => console.warn('[keep-alive]', e.message));
  setInterval(ping, config.keepAliveMs).unref();
  console.log(`[keep-alive] pinging ${url} every ${Math.round(config.keepAliveMs / 1000)} s`);
}

// Safety net: a rejected promise nobody handled is logged, it doesn't take the live match down.
process.on('unhandledRejection', (e) => console.error('[unhandled rejection]', e));

main().catch((e) => { console.error(e); process.exit(1); });
