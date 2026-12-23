import type { MatchState, InningsCard } from '../cricket/scorecard.js';
import { inningsOver } from '../cricket/scorecard.js';
import { chat, llmWaitMs } from './llm.js';
import { plural } from './ask.js';
import { whySummaryRejected } from './grounding.js';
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

const SYSTEM = `Write a 2-sentence summary of a cricket innings, using ONLY the facts you are given.
Do not add any number, name or event that is not in the facts. teamFours and teamSixes were hit by the whole team, not by one player.
Reply with the two sentences only.`;
/** The AI gets this many tries, told each time what was wrong with the last one. Then it is the computed text. */
const TRIES = 3;
/** The next innings starts by itself, so a provider's rate-limit pause of up to this long can be waited out. */
const WAIT_MS = 15_000;

export async function buildSummary(s: MatchState, i: InningsCard): Promise<Summary> {
  const hl = highlights(i);
  const base = `${i.battingTeam} finished on ${i.runs}/${i.wickets} in ${i.overs} overs (${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}).`;
  const facts = { team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, runRate: i.runRate, teamFours: i.fours, teamSixes: i.sixes, highlights: hl, result: s.result };
  const messages: Parameters<typeof chat>[0] = [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(facts) }];
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const pause = llmWaitMs('background');
    if (pause > WAIT_MS) break; // no AI today, or not for a while
    if (pause > 0) await new Promise((r) => setTimeout(r, pause));
    const out = await chat(messages, { maxTokens: 100, temperature: 0.6, timeoutMs: 6000, purpose: 'background' });
    if (!out) continue; // a timeout or a busy provider: nobody is waiting for this, so ask again
    const text = out.replace(/\s+/g, ' ').replace(/^["'“”\s]+|["'“”\s]+$/g, ''), why = whySummaryRejected(text, i, facts);
    if (!why) return { innings: i.innings, text, highlights: hl, source: 'ai' };
    console.warn(`[summary] try ${attempt} turned down (${why}): ${text.slice(0, 200)}`);
    messages.push({ role: 'assistant', content: text }, { role: 'user', content: `Not allowed: ${why}. Write it again, using only the facts.` });
  }
  return { innings: i.innings, text: base, highlights: hl, source: 'template' };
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
