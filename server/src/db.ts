import pg from 'pg';
import { config } from './config.js';

/**
 * TLS for hosted Postgres (Aiven, Neon, Supabase...).
 * - DATABASE_CA set (the provider's CA certificate): full verification. Safest.
 * - Otherwise, if the URL asks for SSL: encrypted, without CA verification.
 * sslmode is stripped from the URL so these options aren't overridden by it.
 */
function dbOptions(max: number): pg.PoolConfig {
  const url = new URL(config.databaseUrl);
  const wantsSsl = /^(require|verify-ca|verify-full|prefer)$/.test(url.searchParams.get('sslmode') ?? '') || !!config.databaseCa;
  url.searchParams.delete('sslmode');
  const ca = config.databaseCa ? config.databaseCa.replace(/\\n/g, '\n') : undefined;
  return {
    connectionString: url.toString(),
    ssl: wantsSsl ? (ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false }) : undefined,
    max,
    idleTimeoutMillis: 30_000,
    // Never wait for ever on a database that has gone away: fail, and let the caller retry.
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
    keepAlive: true,
  };
}

/** For everything fans do. */
export const pool = new pg.Pool(dbOptions(config.dbPoolMax));
/**
 * For the live match alone: the simulator's lock, and storing its balls. With one pool, a
 * rush of fans sat in the same queue as the next ball, and 200 of them stopped the match.
 */
export const feed = new pg.Pool(dbOptions(config.dbFeedPool));
for (const p of [pool, feed]) p.on('error', (e) => console.error('[db] idle client error', e.message));

export const q = <T extends pg.QueryResultRow = any>(text: string, params?: unknown[]) => pool.query<T>(text, params);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  team_a            TEXT NOT NULL,
  team_b            TEXT NOT NULL,
  overs_per_innings INT  NOT NULL DEFAULT 5,
  status            TEXT NOT NULL DEFAULT 'live',
  cycle             INT  NOT NULL DEFAULT 1,      -- the demo loops: each loop is a new cycle
  last_seq          BIGINT NOT NULL DEFAULT 0,    -- atomic per-match sequence counter
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id     TEXT   NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq          BIGINT NOT NULL,
  cycle        INT    NOT NULL,
  innings      INT    NOT NULL,           -- 1 or 2
  over         INT    NOT NULL,           -- 0-based over index
  ball_in_over INT    NOT NULL,           -- legal balls bowled in this over after this delivery
  legal        BOOLEAN NOT NULL,
  batting_team TEXT   NOT NULL,
  batter       TEXT   NOT NULL,
  non_striker  TEXT   NOT NULL,
  bowler       TEXT   NOT NULL,
  runs_bat     INT    NOT NULL DEFAULT 0,
  extras       INT    NOT NULL DEFAULT 0,
  extra_type   TEXT,                       -- wd | nb | b | lb | null
  wicket       BOOLEAN NOT NULL DEFAULT false,
  wicket_kind  TEXT,
  dismissed    TEXT,
  commentary   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary_source TEXT;  -- 'ai' | 'template'
ALTER TABLE balls ADD COLUMN IF NOT EXISTS fielder TEXT;            -- catcher / keeper / run-out fielder
CREATE INDEX IF NOT EXISTS balls_cycle_idx ON balls(match_id, cycle, innings, over);

CREATE TABLE IF NOT EXISTS predictions (
  id         SERIAL PRIMARY KEY,
  user_id    INT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INT  NOT NULL,
  innings    INT  NOT NULL,
  over       INT  NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  points     INT,                          -- null until the over is scored
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle, innings, over)   -- one prediction per fan per over
);
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS voided BOOLEAN NOT NULL DEFAULT false; -- over never bowled
CREATE INDEX IF NOT EXISTS predictions_open_idx ON predictions(match_id, cycle, innings, over) WHERE points IS NULL;

CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    INT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages(match_id, id DESC);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INT  NOT NULL,
  innings    INT  NOT NULL,
  text       TEXT NOT NULL,
  highlights JSONB NOT NULL,
  PRIMARY KEY (match_id, cycle, innings)
);

ALTER TABLE innings_summaries ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'template'; -- 'ai' | 'template'

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Logins that were ended before their time (auth.ts)
CREATE TABLE IF NOT EXISTS logged_out (mark TEXT PRIMARY KEY, until TIMESTAMPTZ NOT NULL);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    INT REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL,
  data       JSONB NOT NULL
);
-- The demo never ends, so alerts do: they last for the match being played and the next one.
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS until_cycle INT;
UPDATE push_subscriptions p SET until_cycle = m.cycle + 1 FROM matches m WHERE m.id = p.match_id AND p.until_cycle IS NULL;
`;

export async function migrate() {
  // Advisory lock so two instances starting together don't race on DDL.
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(424242)');
    await c.query(SCHEMA);
  } finally {
    await c.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
    c.release();
  }
}

/** Did this error come from the database being away (restarting, unreachable, full) rather than from our query? */
export function isDatabaseDown(e: any) {
  return (
    /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|08\w{3}|53\w{3}|57P0[1-3])$/.test(String(e?.code ?? '')) ||
    /not (currently |yet )?accepting connections|the database system is|connection terminated|connection timeout|timeout exceeded|query read timeout|client has encountered a connection error/i.test(
      String(e?.message ?? ''),
    )
  );
}
