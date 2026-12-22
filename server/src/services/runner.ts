import { pool, q } from '../db.js';
import { config } from '../config.js';
import { MatchSimulator, SQUADS } from '../cricket/simulator.js';
import { getCycleBalls, insertBall, newCycle } from './balls.js';
import { publish } from '../bus.js';

const DEMO_ID = 'demo';
const TEAMS = Object.keys(SQUADS) as [string, string];

export async function ensureDemoMatch() {
  await q(
    `INSERT INTO matches (id, title, team_a, team_b, overs_per_innings)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO UPDATE SET overs_per_innings = EXCLUDED.overs_per_innings`,
    [DEMO_ID, `${TEAMS[0]} vs ${TEAMS[1]}`, TEAMS[0], TEAMS[1], config.demoOversPerInnings],
  );
}

/**
 * Admin test matches (and the ones the contract tests create) are removed after
 * a day so the database stays small. Balls, predictions and chat go with them.
 */
export function startTestMatchCleanup() {
  const clean = async () => {
    try {
      const r = await q(`DELETE FROM matches WHERE id <> $1 AND created_at < now() - interval '24 hours' RETURNING id`, [DEMO_ID]);
      for (const row of r.rows) sims.delete(row.id);
      if (r.rowCount) console.log(`[cleanup] removed ${r.rowCount} old test matches`);
    } catch (e: any) { console.warn('[cleanup]', e.message); }
  };
  clean();
  setInterval(clean, 60 * 60_000).unref();
}

/** One simulator per match, kept in memory by the leader instance. */
const sims = new Map<string, MatchSimulator>();
let leader = false;
/** True on the one instance that holds the simulator lock. */
export const isDemoLeader = () => leader;

export async function createMatch(teamA: string, teamB: string, overs: number) {
  const id = `m${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  await q('INSERT INTO matches (id, title, team_a, team_b, overs_per_innings) VALUES ($1,$2,$3,$4,$5)', [id, `${teamA} vs ${teamB}`, teamA, teamB, overs]);
  return id;
}

export const hasSimulator = (matchId: string) => sims.has(matchId);

export function getSimulator(matchId: string, teams: [string, string], overs: number) {
  let s = sims.get(matchId);
  if (!s) { s = new MatchSimulator(teams, overs); sims.set(matchId, s); }
  return s;
}

/**
 * Runs the always-live demo forever: one ball every BALL_INTERVAL_MS (<= 3 s).
 * When a match ends a new cycle starts with the same match id, and seq keeps
 * increasing so reconnecting fans never see seq go backwards.
 *
 * Only one instance may drive the simulator: it holds a Postgres advisory lock
 * on a dedicated connection; the others retry and take over if it dies.
 */
export async function startDemoLoop() {
  if (!config.runSimulator) return;
  const lockClient = await pool.connect();
  // If the database drops this connection the lock is gone too: stop bowling (another
  // instance may take over) and queue for the lock again. Without this listener the
  // 'error' event would end the process.
  let lost = false;
  lockClient.on('error', (e) => {
    if (lost) return;
    lost = true; leader = false; sims.delete(DEMO_ID);
    console.warn('[sim] lost the database lock, retrying:', e.message);
    lockClient.release(true);
    const retry = () => startDemoLoop().catch((err) => { console.error('[sim] restart failed', err.message); setTimeout(retry, 5000); });
    setTimeout(retry, 1000);
  });
  let sim: MatchSimulator;
  try {
    const tryLock = async () => (await lockClient.query('SELECT pg_try_advisory_lock(777) AS ok')).rows[0].ok as boolean;
    while (!lost && !(await tryLock())) await new Promise((r) => setTimeout(r, 5000));
    if (lost) return;
    leader = true;
    console.log('[sim] this instance drives the demo match');

    // After a restart or redeploy, carry on with the match in progress: rebuild the
    // simulator from the stored balls of the current cycle. Only a finished (or
    // unreadable) match starts a new cycle, so fans never see a reset mid-chase.
    const m = (await q('SELECT cycle FROM matches WHERE id = $1', [DEMO_ID])).rows[0];
    const stored = await getCycleBalls(DEMO_ID, m.cycle);
    sim = new MatchSimulator(TEAMS, config.demoOversPerInnings);
    if (stored.length) {
      try { sim.resume(stored); } catch (e: any) { console.warn('[sim] resume failed, starting a new match:', e.message); sim = new MatchSimulator(TEAMS, config.demoOversPerInnings); sim.done = true; }
      if (sim.done) {
        await newCycle(DEMO_ID, config.keepCycles);
        sim = new MatchSimulator(TEAMS, config.demoOversPerInnings);
      } else {
        console.log(`[sim] resumed the demo match after ${stored.length} stored balls`);
      }
    }
    sims.set(DEMO_ID, sim);
  } catch (e) {
    if (lost) return; // the listener above is already retrying
    lost = true; leader = false;
    lockClient.release(true);
    throw e;
  }

  const tick = async () => {
    if (lost) return;
    const started = Date.now();
    try {
      if (sim.done) {
        await newCycle(DEMO_ID, config.keepCycles);
        sim = new MatchSimulator(TEAMS, config.demoOversPerInnings);
        sims.set(DEMO_ID, sim);
      }
      const b = sim.next();
      if (b) await insertBall(DEMO_ID, b);
      if (sim.done) publish({ matchId: DEMO_ID, payload: { type: 'match_end' } });
    } catch (e: any) {
      console.error('[sim] tick failed', e.message);
    }
    // Subtract the time the insert took, so balls stay exactly one interval apart.
    setTimeout(tick, Math.max(0, config.ballIntervalMs - (Date.now() - started)));
  };
  tick();
}
