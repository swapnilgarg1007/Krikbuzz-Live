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
import { ensureDemoMatch, startDemoLoop } from './services/runner.js';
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
  app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  console.error('[api]', err);
  res.status(500).json({ error: 'Internal server error' });
});

async function main() {
  await migrate();
  await ensureAdmin();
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
  startDemoLoop().catch((e) => console.error('[sim] failed to start', e));
}

main().catch((e) => { console.error(e); process.exit(1); });
