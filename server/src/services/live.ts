import type pg from 'pg';
import { feed, pool } from '../db.js';
import type { Summary } from '../ai/summary.js';
import { buildMatchState, type MatchState } from '../cricket/scorecard.js';
import { rowToBall, type Ball } from '../cricket/types.js';
import { Shared } from './shared.js';

/**
 * The matches people are looking at, in memory.
 *
 * Everything a fan can read about a match comes from here: the balls, the score, the page.
 * A thousand fans opening the page, or polling it every second, cost the database one small
 * query a second between them. (Each used to cost several, on the few connections that also
 * store the balls: 200 polling fans stopped the match.)
 *
 * How the copy stays right:
 *  - what this server stores, or hears from another one through Redis, is added at once;
 *  - a copy the database hasn't confirmed for a second is checked against it before use.
 *    That finds balls stored by a server we can't hear, as happens during a deploy.
 */
const TRUST_MS = 1_000;
/** Newest balls kept per match: more than three hours of the demo, so a replay doesn't have to read the database. */
const KEEP = 5_000;
/** How old an unconfirmed copy may be and still be shown while the database doesn't answer. */
const STILL_USEFUL_MS = 60_000;
/** A check that takes longer than this has failed: better an error now than fans waiting for a frozen database. */
const CHECK_TIMEOUT_MS = 4_000;

/** The demo has its own connections, so nothing fans do can hold up a ball. */
export const lane = (matchId: string): pg.Pool => (matchId === 'demo' ? feed : pool);

/** A ball as text, written out once however many fans it goes to, until its commentary changes. */
const texts = new WeakMap<Ball, string>();
export function ballText(b: Ball): string {
  let text = texts.get(b);
  if (!text) {
    text = JSON.stringify(b);
    texts.set(b, text);
  }
  return text;
}

export class LiveMatch {
  readonly id: string;
  readonly title: string;
  readonly teams: [string, string];
  readonly oversPerInnings: number;
  /** Which match of the looping demo this is. */
  cycle: number;
  lastSeq: number;
  /** In order, without a gap, up to lastSeq. */
  readonly balls: Ball[] = [];
  /** Innings summaries of this match and the one before it. */
  summaries: (Summary & { cycle: number })[] = [];
  /** When this copy was last known to be complete, and when something last said that it may not be. */
  confirmedAt = 0;
  doubtedAt = 0;
  /** Whatever was worked out from the copy, until it changes. */
  private memo = new Map<string, unknown>();

  constructor(row: any, balls: Ball[] = []) {
    this.id = row.id;
    this.title = row.title;
    this.teams = [row.team_a, row.team_b];
    this.oversPerInnings = row.overs_per_innings;
    this.cycle = row.cycle;
    this.balls.push(...balls);
    // The row and the balls are two reads: a ball stored in between counts too.
    this.lastSeq = Math.max(Number(row.last_seq), balls.at(-1)?.seq ?? 0);
  }

  /** Work something out once per change. */
  once<T>(key: string, make: () => T): T {
    if (!this.memo.has(key)) this.memo.set(key, make());
    return this.memo.get(key) as T;
  }
  changed() {
    this.memo.clear();
  }

  /** The scorecard, target, next over to predict... as of the newest ball. */
  get state(): MatchState {
    return this.once('state', () => this.stateAt(this.lastSeq));
  }
  stateAt(seq: number): MatchState {
    const balls = this.ballsOf(this.cycle);
    return buildMatchState(
      this.id,
      this.cycle,
      this.teams,
      this.oversPerInnings,
      seq === this.lastSeq ? balls : balls.filter((b) => b.seq <= seq),
      seq,
    );
  }

  /** The balls of one match of the demo, if they are all here. A copy of the list, so callers may sort it. */
  ballsOf(cycle: number): Ball[] {
    let from = this.balls.length;
    while (from > 0 && this.balls[from - 1].cycle >= cycle) from--;
    let to = from;
    while (to < this.balls.length && this.balls[to].cycle === cycle) to++;
    return this.balls.slice(from, to);
  }

  /** The oldest ball in memory (the next one, if there is none yet). */
  get oldest(): number {
    return this.balls[0]?.seq ?? this.lastSeq + 1;
  }

  /** Where the match before this one begins, or as far back towards that as memory goes. */
  get recentFrom(): number {
    let i = this.balls.length;
    while (i > 0 && this.balls[i - 1].cycle >= this.cycle - 1) i--;
    return this.balls[i]?.seq ?? this.lastSeq + 1;
  }

  /** Every ball after `seq`, or null if that goes back further than memory does. */
  since(seq: number): Ball[] | null {
    if (seq >= this.lastSeq) return [];
    const first = this.balls[0]?.seq ?? Infinity;
    return seq < first - 1 ? null : this.balls.slice(Math.max(0, seq - first + 1));
  }

  /** The next ball. False if one before it is missing: then the database has to be asked. */
  add(ball: Ball): boolean {
    if (ball.seq <= this.lastSeq) return true; // already here
    if (ball.seq !== this.lastSeq + 1) {
      this.doubt();
      return false;
    }
    this.balls.push(ball);
    if (this.balls.length > KEEP + 500) this.balls.splice(0, 500);
    this.lastSeq = ball.seq;
    this.startCycle(ball.cycle);
    if (!this.doubted) this.confirmedAt = Date.now();
    this.changed();
    return true;
  }

  /** The database has to be asked before this copy is relied on again. It can still be shown meanwhile. */
  doubt() {
    this.doubtedAt = Date.now();
  }
  get doubted() {
    return this.doubtedAt >= this.confirmedAt;
  }

  comment(seq: number, text: string, source: 'ai' | 'template') {
    const ball = this.balls[seq - (this.balls[0]?.seq ?? 0)];
    if (ball?.seq === seq) {
      ball.commentary = text;
      ball.commentarySource = source;
      texts.delete(ball);
      this.changed();
    }
  }

  startCycle(cycle: number) {
    if (cycle <= this.cycle) return;
    this.cycle = cycle;
    this.summaries = this.summaries.filter((s) => s.cycle >= cycle - 1);
    this.changed();
  }

  addSummary(s: Summary & { cycle: number }) {
    this.summaries = [...this.summaries.filter((x) => x.cycle !== s.cycle || x.innings !== s.innings), s].sort(
      (a, b) => a.cycle - b.cycle || a.innings - b.innings,
    );
    this.changed();
  }
  summariesOf(cycle: number): Summary[] {
    return this.summaries.filter((s) => s.cycle === cycle).map(({ cycle: _, ...s }) => s);
  }
}

const copies = new Map<string, LiveMatch>();
/** The ids there are, for requests about a match we have no copy of: made-up ids don't cost a query each. */
const ids = new Shared<Set<string>>(250, async () => new Set((await pool.query('SELECT id FROM matches')).rows.map((r) => r.id)));
const checks = new Shared<LiveMatch | null>(0, check);

/** Compare our copy with the database, and add what is missing (or make the copy). */
async function check(id: string): Promise<LiveMatch | null> {
  const asked = Date.now(),
    db = lane(id);
  const row = (
    await db.query({ text: 'SELECT * FROM matches WHERE id = $1', values: [id], query_timeout: CHECK_TIMEOUT_MS } as pg.QueryConfig)
  ).rows[0];
  if (!row) {
    copies.delete(id);
    return null;
  }
  let m = copies.get(id);
  const readSummaries = async (m: LiveMatch) => {
    const r = await db.query('SELECT cycle, innings, text, highlights, source FROM innings_summaries WHERE match_id = $1 AND cycle >= $2', [
      id,
      row.cycle - 1,
    ]);
    for (const s of r.rows) m.addSummary(s);
  };
  if (m && Number(row.last_seq) > m.lastSeq) {
    // Another server stored these, and we didn't hear about it.
    const missed = (
      await db.query('SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [id, m.lastSeq, KEEP])
    ).rows.map(rowToBall);
    if (missed.every((b) => m!.add(b))) await readSummaries(m);
    else m = undefined; // away for so long that older balls are gone: start again
  }
  if (!m) {
    const balls = (
      await db.query('SELECT * FROM (SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT $2) b ORDER BY seq', [id, KEEP])
    ).rows.map(rowToBall);
    m = new LiveMatch(row, balls);
    await readSummaries(m);
    copies.set(id, m);
  }
  m.startCycle(row.cycle);
  if (asked >= m.doubtedAt) {
    m.doubtedAt = 0;
    m.confirmedAt = Math.max(m.confirmedAt, asked);
  }
  return m;
}

/** A match, confirmed by the database within the last second. Null if there is no such match. */
export async function getMatch(id: string): Promise<LiveMatch | null> {
  const m = copies.get(id);
  if (m && !m.doubted && Date.now() - m.confirmedAt < TRUST_MS) return m;
  if (!m && id !== 'demo' && !(/^[\w-]{1,64}$/.test(id) && (await ids.get()).has(id))) return null;
  return checks.get(id);
}

/** For opening a page or a socket: a database that is slow or away doesn't keep a fan from seeing the match. */
export async function viewMatch(id: string): Promise<LiveMatch | null> {
  const m = copies.get(id),
    sure = getMatch(id);
  if (!m || Date.now() - m.confirmedAt > STILL_USEFUL_MS) return sure;
  return Promise.race([sure.catch(() => m), new Promise<LiveMatch>((r) => setTimeout(r, 500, m).unref())]);
}

/** Our copy as it is, if we have one. */
export const peekMatch = (id: string) => copies.get(id);
/** Our copy as it is, for the one who stores the next ball: storing it checks the copy (see storeAndPublish). */
export async function knownMatch(id: string) {
  const m = copies.get(id);
  return m && !m.doubted ? m : getMatch(id);
}

/** Don't trust our copy: ask the database before it is used again. `all` = read everything again. */
export function doubt(id: string, all = false) {
  checks.forget(id);
  if (all) copies.delete(id);
  copies.get(id)?.doubt();
}

/** Matches were created or deleted by this server. */
export const matchesChanged = () => ids.forget();

/** Something happened, here or on another server. */
export function hear(matchId: string, p: any) {
  const m = copies.get(matchId);
  if (!m) return;
  if (p.type === 'ball') {
    const { type: _t, sentAt: _a, score: _s, target: _g, result: _r, ...ball } = p;
    m.add(ball as Ball);
  } else if (p.type === 'commentary') m.comment(p.seq, p.text, p.source);
  else if (p.type === 'new_match') m.startCycle(p.cycle);
  else if (p.type === 'innings_summary')
    m.addSummary({ cycle: p.cycle, innings: p.innings, text: p.text, highlights: p.highlights, source: p.source });
}
