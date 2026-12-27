import { forgetOldLogouts } from '../auth.js';
import { removeEndedSubscriptions } from './push.js';
import type pg from 'pg';
import { feed, q } from '../db.js';
import { config } from '../config.js';
import { MatchSimulator, SQUADS } from '../cricket/simulator.js';
import type { Ball } from '../cricket/types.js';
import { OutOfStep, fillMissingCommentary, inOrder, matchListChanged, newCycle, storeAndPublish } from './balls.js';
import { doubt, getMatch, knownMatch, type LiveMatch } from './live.js';
import { settleOpen } from './predictions.js';
import { isTestEmailSql } from './testdata.js';
import { writtenLine } from '../ai/commentary.js';
import { publish } from '../bus.js';
import { clientCount, closeFans, recentHttpViewer } from '../hub.js';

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
 * Hourly housekeeping, so the database stays small: admin test matches are removed
 * after a day (balls, predictions and chat go with them), and the accounts our own
 * automated tests create after an hour.
 */
export function startCleanup() {
  const clean = async () => {
    try {
      const r = await q(`DELETE FROM matches WHERE id <> $1 AND created_at < now() - interval '24 hours' RETURNING id`, [DEMO_ID]);
      for (const row of r.rows) sims.delete(row.id);
      if (r.rowCount) matchListChanged();
      const u = await q(
        `DELETE FROM users u WHERE ${isTestEmailSql('u')} AND u.role <> 'admin' AND u.created_at < now() - interval '1 hour'`,
      );
      await removeEndedSubscriptions();
      await forgetOldLogouts();
      if (r.rowCount || u.rowCount) console.log(`[cleanup] removed ${r.rowCount} old test matches, ${u.rowCount} test accounts`);
    } catch (e: any) {
      console.warn('[cleanup]', e.message);
    }
  };
  clean();
  setInterval(clean, 60 * 60_000).unref();
}

export async function createMatch(teamA: string, teamB: string, overs: number) {
  const id = `m${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  await q('INSERT INTO matches (id, title, team_a, team_b, overs_per_innings) VALUES ($1,$2,$3,$4,$5)', [
    id,
    `${teamA} vs ${teamB}`,
    teamA,
    teamB,
    overs,
  ]);
  matchListChanged();
  return id;
}

// ------------------------------------------------------------------ one ball

/** A match's simulator, and the last stored ball it knows about. */
interface Sim {
  sim: MatchSimulator;
  cycle: number;
  seq: number;
}
const sims = new Map<string, Sim>();

/**
 * The simulator for a match. The stored balls are the truth: whenever the one in memory
 * doesn't match them (after a restart, a failed write, or a ball bowled by another
 * instance) it is rebuilt from them, so the match carries on where it was.
 */
function simulatorFor(m: LiveMatch): Sim {
  const hit = sims.get(m.id);
  if (hit && hit.cycle === m.cycle && hit.seq === m.lastSeq) return hit;
  const stored = m.ballsOf(m.cycle);
  const fresh: Sim = { sim: new MatchSimulator(m.state.teams, m.oversPerInnings).resume(stored), cycle: m.cycle, seq: m.lastSeq };
  sims.set(m.id, fresh);
  if (stored.length) console.log(`[sim] ${m.id}: carrying on after ${stored.length} stored balls`);
  return fresh;
}

/**
 * Bowl the next ball of a match, or return null if the match is over. Asking the
 * simulator, storing the ball and publishing it are one step in the match's queue,
 * so an admin's /simulate can overlap the demo loop without mixing up the order.
 *
 * It is worked out from our copy of the match, without asking the database first: the
 * ball is only stored if that copy is up to date. If it isn't, or the ball can't be
 * stored, the simulator (now one ball ahead) is dropped and rebuilt from the stored
 * balls. A database error delays a ball, it never loses one.
 */
export const bowl = (matchId: string): Promise<{ ball: Ball; matchOver: boolean } | null> =>
  inOrder(matchId, async () => {
    for (let attempt = 1; ; attempt++) {
      const m = await (attempt === 1 ? knownMatch(matchId) : getMatch(matchId));
      if (!m) throw new Error('match not found');
      const cur = simulatorFor(m);
      const next = cur.sim.next();
      if (!next) return null;
      try {
        const ball = await storeAndPublish(matchId, next, cur.seq, cur.cycle);
        cur.seq = ball.seq;
        if (cur.sim.done && matchId !== DEMO_ID)
          await q(`UPDATE matches SET status = 'finished' WHERE id = $1`, [matchId]).then(matchListChanged, () => {}); // the demo goes on
        return { ball, matchOver: cur.sim.done };
      } catch (e) {
        sims.delete(matchId);
        if (e instanceof OutOfStep && attempt < 6) {
          // another instance bowled: catch up and go again
          if (attempt === 3) doubt(matchId, true); // still not: read the whole match again
          continue;
        }
        throw e;
      }
    }
  });

// ------------------------------------------------------------------ the always-live demo

/**
 * Runs the demo forever: one ball every BALL_INTERVAL_MS (<= 3 s). When a match ends
 * a new cycle starts with the same match id, and seq keeps increasing, so reconnecting
 * fans never see seq go backwards.
 *
 * Only one instance drives it: the one holding a Postgres advisory lock on its own
 * connection. The others wait in line for the lock and take over the moment it is free.
 *
 * During a deploy two instances overlap for a minute or more, and fans are already on
 * the new one while the old one still holds the lock. So an instance that has fans but
 * not the lock asks for it (askToLead), and the leader steps down for a newer instance.
 * Asking once is not enough: a fan can arrive before this instance knows its number, the
 * leader may only just have begun to listen, or the database is away. So it asks again
 * for as long as fans are here and the match isn't.
 */
const ASK_AGAIN_MS = 2000;
const LOCK = 777;
const CHANNEL = 'krikbuzz_lead';
let bornAs = 0; // order of birth, counted by the database: the newest instance wins
let leader = false;
let inLine = false; // for the lock
let stopping = false;
let lockClient: pg.PoolClient | null = null;
let timer: NodeJS.Timeout | undefined;
let bowling: Promise<void> = Promise.resolve(); // the tick in progress

/** True on the one instance that holds the simulator lock. */
export const isDemoLeader = () => leader;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * A server that dies loses its lock at once. One that freezes keeps it, and nobody bowls. So whoever waits in
 * line looks every few seconds, and when no ball has been stored for this long, it has the database end the
 * session that holds the lock. If the frozen one wakes up, it finds itself without the lock and gets in line too.
 */
const FROZEN_MS = Math.max(15_000, config.ballIntervalMs * 6);
const freeFrozenLock = () =>
  q(
    `SELECT pg_terminate_backend(l.pid) FROM pg_locks l
     WHERE l.locktype = 'advisory' AND l.classid = 0 AND l.objid = $1 AND l.granted
       AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
       AND (SELECT created_at FROM balls WHERE match_id = $2 ORDER BY seq DESC LIMIT 1) < now() - $3 * interval '1 millisecond'`,
    [LOCK, DEMO_ID, FROZEN_MS],
  );

export async function startDemoLoop() {
  if (!config.runSimulator) return;
  setInterval(() => {
    if (clientCount(DEMO_ID) || recentHttpViewer(DEMO_ID)) askToLead();
  }, ASK_AGAIN_MS).unref();
  setInterval(() => {
    if (leader || stopping || !inLine) return;
    freeFrozenLock().then(
      (r) => r.rowCount && console.warn('[sim] the server that drives the match has stopped bowling: taking the lock from it'),
      (e) => console.warn('[sim] could not look after the lock:', e.message),
    );
  }, 5_000).unref();
  while (!bornAs && !stopping) {
    try {
      bornAs = Number(
        (
          await q(`INSERT INTO settings (key, value) VALUES ('instances', '1')
        ON CONFLICT (key) DO UPDATE SET value = (settings.value::bigint + 1)::text RETURNING value`)
        ).rows[0].value,
      );
    } catch (e: any) {
      console.warn('[sim] waiting for the database:', e.message);
      await wait(2000);
    }
  }
  lead();
}

/** Wait for the lock, then drive the demo until the lock is lost or handed over. Never throws. */
async function lead() {
  if (stopping) return;
  let c: pg.PoolClient;
  try {
    c = await feed.connect();
  } catch (e: any) {
    console.warn('[sim] no database connection, retrying:', e.message);
    setTimeout(lead, 2000);
    return;
  }
  lockClient = c;
  let lost = false;
  // The database can drop this connection at any time (a restart, a network blip), and the
  // lock goes with it: stop bowling and get back in line. An 'error' event without a
  // listener would end the whole process.
  const onLost = (e: Error) => {
    if (lost || lockClient !== c) return;
    lost = true;
    leader = false;
    lockClient = null;
    clearTimeout(timer);
    console.warn('[sim] lost the database lock, getting back in line:', e.message);
    c.release(true);
    setTimeout(lead, 1000);
  };
  c.on('error', onLost);
  try {
    inLine = true;
    await c.query({ text: 'SELECT pg_advisory_lock($1)', values: [LOCK], query_timeout: 2 ** 31 - 1 } as pg.QueryConfig); // waits its turn
    inLine = false;
    if (lost) return;
    if (stopping) {
      lockClient = null;
      c.release(true);
      return;
    }
    c.on('notification', (n) => {
      if (Number(n.payload) > bornAs) stepDown(c);
    });
    await c.query(`LISTEN ${CHANNEL}`);
    // Another server may have bowled until a moment ago.
    doubt(DEMO_ID);
    await getMatch(DEMO_ID);
    leader = true;
    console.log(`[sim] this instance (no. ${bornAs}) drives the demo match`);
  } catch (e: any) {
    onLost(e);
    return;
  }
  tick();
  // Whatever a stopped server left half done: overs not scored, balls without a line.
  settleOpen().catch((e) => console.warn('[predictions] settle failed', e.message));
  fillMissingCommentary(DEMO_ID, writtenLine, 2).catch((e) => console.warn('[commentary] fill failed', e.message));
}

function tick() {
  if (!leader) return;
  const started = Date.now();
  bowling = (async () => {
    try {
      let r = await bowl(DEMO_ID);
      if (!r) {
        await newCycle(DEMO_ID, config.keepCycles);
        r = await bowl(DEMO_ID);
        settleOpen(DEMO_ID).catch(() => {}); // nothing of the finished match may stay open
      }
      if (r?.matchOver) publish({ matchId: DEMO_ID, payload: { type: 'match_end' } });
      if (r?.ball.legal && r.ball.ballInOver === 6) fillMissingCommentary(DEMO_ID, writtenLine, 15).catch(() => {});
    } catch (e: any) {
      console.error('[sim] ball not stored, trying again:', e.message);
    }
  })();
  // Subtract the time the ball took, so balls stay exactly one interval apart.
  bowling.then(() => {
    if (leader) timer = setTimeout(tick, Math.max(0, config.ballIntervalMs - (Date.now() - started)));
  });
}

/** Stop bowling and give up the lock, after the ball in progress. */
async function release(c: pg.PoolClient) {
  leader = false;
  clearTimeout(timer);
  await bowling;
  sims.delete(DEMO_ID);
  if (lockClient === c) lockClient = null;
  c.release(true); // closing the connection frees the lock at once
}

/** A newer instance has the fans now: let it bowl, and send ours over to it. */
async function stepDown(c: pg.PoolClient) {
  if (!leader || lockClient !== c) return;
  console.log('[sim] a newer instance has taken over the fans: handing the match to it');
  await release(c);
  // Without Redis our fans would get no more balls from this instance. They reconnect
  // with `since`, reach the new one, and miss nothing.
  if (!config.redisUrl) setTimeout(() => closeFans(1012, 'moved to a newer server'), 500);
  if (!stopping) setTimeout(lead, 5000); // back in line, in case the new one stops
}

let askedAt = 0;
/** This instance has fans. If it isn't the one bowling, ask the leader (if older) to step down. */
export function askToLead() {
  if (leader || stopping || !bornAs || !config.runSimulator || Date.now() - askedAt < 1000) return;
  askedAt = Date.now();
  feed.query('SELECT pg_notify($1, $2)', [CHANNEL, String(bornAs)]).catch(() => {});
}

/** For a clean shutdown: finish the ball in progress and free the lock for the next instance. */
export async function stopDemoLoop() {
  stopping = true;
  if (lockClient) await release(lockClient);
}
