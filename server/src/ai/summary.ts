import type { MatchState, InningsCard } from '../cricket/scorecard.js';
import { inningsOver } from '../cricket/scorecard.js';
import { chat } from './llm.js';
import { plural } from './ask.js';
import { summaryGrounded } from './grounding.js';
import { q } from '../db.js';
import { publish } from '../bus.js';
import { getMatchState, onBallStored } from '../services/balls.js';

/** `source` says who wrote the text: only an AI-written one may be labelled AI. The highlights are always computed. */
export interface Summary { innings: number; text: string; highlights: string[]; source: 'ai' | 'template' }

/** G2: when an innings ends, publish a summary with 3 highlights (grounded in data). */
export function highlights(i: InningsCard): string[] {
  const topBat = [...i.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...i.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const bestOver = [...i.overRuns].sort((a, b) => b.runs - a.runs)[0];
  const h: string[] = [];
  if (topBat) h.push(`${topBat.name} top-scored with ${topBat.runs} off ${plural(topBat.balls, 'ball')}.`);
  if (topBowl) h.push(`${topBowl.name} took ${plural(topBowl.wickets, 'wicket')} for ${plural(topBowl.runs, 'run')}.`);
  if (bestOver) h.push(`The biggest over was over ${bestOver.over + 1}, worth ${plural(bestOver.runs, 'run')}.`);
  return h;
}

export async function buildSummary(s: MatchState, i: InningsCard): Promise<Summary> {
  const hl = highlights(i);
  const base = `${i.battingTeam} finished on ${i.runs}/${i.wickets} in ${i.overs} overs (${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}).`;
  const facts = { team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, fours: i.fours, sixes: i.sixes, highlights: hl, result: s.result };
  const out = await chat([
    { role: 'system', content: 'Write a 2-sentence cricket innings summary using ONLY these facts. Do not add any number, name or event not present in the facts.' },
    { role: 'user', content: JSON.stringify(facts) },
  ], { maxTokens: 100, temperature: 0.6, timeoutMs: 6000, purpose: 'background' });
  const good = out && summaryGrounded(out, i, facts);
  if (out && !good) console.warn(`[summary] AI text rejected: ${out.slice(0, 200)}`);
  return { innings: i.innings, text: good ? out : base, highlights: hl, source: good ? 'ai' : 'template' };
}

export function registerSummaryHook() {
  onBallStored(async (b) => {
    const s = await getMatchState(b.matchId);
    if (!s || s.cycle !== b.cycle) return;
    const i = s.innings.find((x) => x.innings === b.innings);
    if (!i) return;
    const ended = inningsOver(i, s.oversPerInnings) || (b.innings === 2 && !!s.result);
    if (!ended) return;
    const exists = await q('SELECT 1 FROM innings_summaries WHERE match_id=$1 AND cycle=$2 AND innings=$3', [b.matchId, b.cycle, b.innings]);
    if (exists.rowCount) return;
    const summary = await buildSummary(s, i);
    const r = await q(
      'INSERT INTO innings_summaries (match_id, cycle, innings, text, highlights, source) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING 1',
      [b.matchId, b.cycle, b.innings, summary.text, JSON.stringify(summary.highlights), summary.source]);
    if (r.rowCount) publish({ matchId: b.matchId, payload: { type: 'innings_summary', cycle: b.cycle, ...summary } });
  });
}

export async function getSummaries(matchId: string, cycle: number): Promise<Summary[]> {
  const r = await q('SELECT innings, text, highlights, source FROM innings_summaries WHERE match_id=$1 AND cycle=$2 ORDER BY innings', [matchId, cycle]);
  return r.rows;
}
