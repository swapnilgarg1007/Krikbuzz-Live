// All runtime configuration comes from environment variables (see .env.example).
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  production: process.env.NODE_ENV === 'production',
  port: num(process.env.PORT, 8080),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/krikbuzz',
  databaseCa: process.env.DATABASE_CA ?? '',
  dbPoolMax: num(process.env.DB_POOL_MAX, 5),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'Admin@12345',
  redisUrl: process.env.REDIS_URL || '',
  // Simulator: interval between balls (brief requires <= 3000 ms)
  // The brief requires at least one ball every 3 s: default 2.8 s, capped at 2.9 s.
  ballIntervalMs: Math.min(2900, num(process.env.BALL_INTERVAL_MS, 2800)),
  demoOversPerInnings: num(process.env.DEMO_OVERS, 10),
  runSimulator: process.env.RUN_SIMULATOR !== 'false',
  // ---- LLM providers, tried in this order; each has its own daily call budget ----
  // 1) Amazon Bedrock (Converse API, Bedrock API key). Default model: Amazon Nova Micro.
  bedrockApiKey: process.env.BEDROCK_API_KEY ?? '',
  bedrockRegion: process.env.BEDROCK_REGION ?? 'us-east-1',
  bedrockModel: process.env.BEDROCK_MODEL ?? 'amazon.nova-micro-v1:0',
  bedrockBaseUrl: process.env.BEDROCK_BASE_URL ?? '', // override, for tests
  // One ball every 2.8 s is ~31k balls a day; commentary only runs while someone watches.
  bedrockDailyBudget: num(process.env.BEDROCK_DAILY_BUDGET, 40_000),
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
  // Share of each provider's daily budget kept for fans (Ask + moderation).
  llmUserReserve: num(process.env.LLM_USER_RESERVE, 0.3),
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 4000),
  // Commentary: 'all' = an AI line for every ball, 'notable' = wickets/4s/6s only
  // (the rest get a template line). Default: 'all' when Bedrock is configured.
  commentaryAi: (process.env.COMMENTARY_AI ?? (process.env.BEDROCK_API_KEY ? 'all' : 'notable')) as 'all' | 'notable' | 'off',
  // Only spend AI calls on commentary while at least one fan is watching.
  commentaryOnlyWhenWatched: process.env.COMMENTARY_ONLY_WHEN_WATCHED !== 'false',
  commentaryPerMinute: num(process.env.COMMENTARY_PER_MINUTE, 40),
  // Chat rate limit: 5 messages / 10 s
  chatLimit: 5,
  chatWindowMs: 10_000,
  // Keep the DB small for the long-running demo: drop balls of old demo cycles
  keepCycles: num(process.env.KEEP_CYCLES, 30),
  // Public URL of this service. Render sets RENDER_EXTERNAL_URL automatically.
  publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '',
  keepAliveMs: num(process.env.KEEP_ALIVE_MS, 5 * 60_000),
  vapidPublic: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivate: process.env.VAPID_PRIVATE_KEY ?? '',
};
