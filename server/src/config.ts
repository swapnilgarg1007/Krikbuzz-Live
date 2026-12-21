// All runtime configuration comes from environment variables (see .env.example).
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: num(process.env.PORT, 8080),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/krikbuzz',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'Admin@12345',
  redisUrl: process.env.REDIS_URL || '',
  // Simulator: interval between balls (brief requires <= 3000 ms)
  ballIntervalMs: num(process.env.BALL_INTERVAL_MS, 2500),
  demoOversPerInnings: num(process.env.DEMO_OVERS, 5),
  runSimulator: process.env.RUN_SIMULATOR !== 'false',
  // LLM (any OpenAI-compatible endpoint: Groq, OpenRouter, ...)
  llmBaseUrl: process.env.LLM_BASE_URL ?? 'https://api.groq.com/openai/v1',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmModel: process.env.LLM_MODEL ?? 'llama-3.1-8b-instant',
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 4000),
  commentaryPerMinute: num(process.env.COMMENTARY_PER_MINUTE, 20),
  // Chat rate limit: 5 messages / 10 s
  chatLimit: 5,
  chatWindowMs: 10_000,
  // Keep the DB small for the long-running demo: drop balls of old demo cycles
  keepCycles: num(process.env.KEEP_CYCLES, 30),
  vapidPublic: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivate: process.env.VAPID_PRIVATE_KEY ?? '',
};
