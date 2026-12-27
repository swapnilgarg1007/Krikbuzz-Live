// All runtime configuration comes from environment variables (see .env.example). On a developer's
// machine they are in .env, in the root of the repo; a variable that is already set wins over it.
// Tests don't read it: they must never run against whatever database it names.
if (!process.env.VITEST) {
  try {
    process.loadEnvFile(new URL('../../.env', import.meta.url));
  } catch {
    /* no .env: a host sets the variables itself */
  }
}

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  production: process.env.NODE_ENV === 'production',
  port: num(process.env.PORT, 8080),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/krikbuzz',
  databaseCa: process.env.DATABASE_CA ?? '',
  // Two pools, so nothing fans do can delay a ball: one for them, one for the simulator (its lock
  // and its writes). Aiven's free plan has 20 connections and keeps some for itself, and two
  // servers overlap during a deploy: (4 + 2) x 2 = 12.
  dbPoolMax: num(process.env.DB_POOL_MAX, 4),
  dbFeedPool: Math.max(2, num(process.env.DB_FEED_POOL, 2)),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'Admin@12345',
  redisUrl: process.env.REDIS_URL || '',
  // Simulator: interval between balls (brief requires <= 3000 ms)
  // The brief requires at least one ball every 3 s. At 2.8 s, 8 of 3,549 gaps on the live site were
  // longer than that (the free host's CPU is busy, the database is far away), so half a second is kept in hand.
  ballIntervalMs: Math.min(2500, num(process.env.BALL_INTERVAL_MS, 2500)),
  demoOversPerInnings: num(process.env.DEMO_OVERS, 10),
  runSimulator: process.env.RUN_SIMULATOR !== 'false',
  // ---- LLM providers, tried in this order; each has its own daily call budget ----
  // 1) Amazon Bedrock (Converse API, Bedrock API key). Default model: Amazon Nova Micro.
  bedrockApiKey: process.env.BEDROCK_API_KEY ?? '',
  // The region is the AWS account's home region. Any other answers 403, and there is no commentary by AI.
  bedrockRegion: process.env.BEDROCK_REGION || 'ap-southeast-2',
  bedrockModel: process.env.BEDROCK_MODEL ?? 'amazon.nova-micro-v1:0',
  bedrockBaseUrl: process.env.BEDROCK_BASE_URL ?? '', // override, for tests
  // One ball every 2.5 s is ~35k balls a day; commentary only runs while someone watches.
  bedrockDailyBudget: num(process.env.BEDROCK_DAILY_BUDGET, 25_000),
  // 2) Any OpenAI-compatible endpoint (Gemini, Groq, OpenRouter...)
  llmBaseUrl: process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmModel: process.env.LLM_MODEL ?? '',
  llmDailyBudget: num(process.env.LLM_DAILY_BUDGET, 400),
  // 3) Optional second OpenAI-compatible provider
  llm2BaseUrl: process.env.LLM2_BASE_URL ?? '',
  llm2ApiKey: process.env.LLM2_API_KEY ?? '',
  llm2Model: process.env.LLM2_MODEL ?? '',
  llm2DailyBudget: num(process.env.LLM2_DAILY_BUDGET, 400),
  // Share of each provider's daily budget kept for fans (Ask + moderation), and the part of
  // it that only chat moderation may use.
  llmUserReserve: num(process.env.LLM_USER_RESERVE, 0.3),
  llmModerationReserve: num(process.env.LLM_MODERATION_RESERVE, 0.15),
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 4000),
  // Commentary: 'all' = an AI line for every ball, 'notable' = wickets/4s/6s only
  // (the rest get a template line). Default: 'all' when Bedrock is configured.
  commentaryAi: (process.env.COMMENTARY_AI ?? (process.env.BEDROCK_API_KEY ? 'all' : 'notable')) as 'all' | 'notable' | 'off',
  // Only spend AI calls on commentary while at least one fan is watching.
  commentaryOnlyWhenWatched: process.env.COMMENTARY_ONLY_WHEN_WATCHED !== 'false',
  // The live match needs about 30 a minute. The rest is for the balls bowled before a fan came, and half is always kept for the live ones.
  commentaryPerMinute: num(process.env.COMMENTARY_PER_MINUTE, 80),
  // Per address, so one script can't take the match down. Generous, because everybody at one
  // venue can share an address: beyond it, pages poll a little less often and sockets fall back to polling.
  readsPerSecond: num(process.env.READS_PER_SECOND, 300),
  socketsPerAddress: num(process.env.SOCKETS_PER_ADDRESS, 2000), // a load test comes from one address too
  // And so much data: 300 MB to begin with, then 100 MB a day (services/data-budget.ts).
  dataPerAddress: num(process.env.DATA_PER_ADDRESS_MB, 300) * 1e6,
  dataPerAddressADay: num(process.env.DATA_PER_ADDRESS_A_DAY_MB, 100) * 1e6,
  // What the whole site may send in a month (services/traffic.ts). Render's free plan stops it after 5 GB,
  // so half a gigabyte is kept back there; anywhere else there is no limit unless one is set.
  trafficAMonth: num(process.env.TRAFFIC_A_MONTH_MB, process.env.RENDER ? 4500 : 0) * 1e6,
  // The admin login of the live site is public. On the demo it can add so many balls a minute,
  // however it asks for them, so nobody can run the match away from the fans.
  demoExtraBalls: num(process.env.DEMO_EXTRA_BALLS, 20),
  // Chat rate limit: 5 messages / 10 s
  chatLimit: 5,
  chatWindowMs: 10_000,
  // And from one address, whoever is writing: accounts are free to make.
  chatPerAddress: num(process.env.CHAT_PER_ADDRESS, 60),
  // Every ball is kept until they fill this much of the free database's 1 GB, which takes about three weeks. From then
  // on the oldest match goes when a new one starts, but never one of the last 2,000 (a week of balls).
  keepBallsBytes: num(process.env.KEEP_BALLS_MB, 300) * 1e6,
  keepCycles: num(process.env.KEEP_CYCLES, 2000),
  // Public URL of this service. Render sets RENDER_EXTERNAL_URL automatically.
  publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '',
  // The commit this server was built from. Render sets it; the live-check workflow waits for it after a push.
  commit: /^[0-9a-f]{40}$/.test(process.env.RENDER_GIT_COMMIT ?? '') ? process.env.RENDER_GIT_COMMIT! : '',
  keepAliveMs: num(process.env.KEEP_ALIVE_MS, 5 * 60_000),
  vapidPublic: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivate: process.env.VAPID_PRIVATE_KEY ?? '',
};
