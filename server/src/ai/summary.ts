import { aiCounts } from './report.js';
import type { MatchState, InningsCard } from '../cricket/scorecard.js';
import { inningsOver } from '../cricket/scorecard.js';
import { chat, llmWaitMs } from './llm.js';
import { plural } from './ask.js';
import { playersIn } from './grounding.js';
import { whyStoryRejected } from './summary-check.js';
import { q } from '../db.js';
import { publish } from '../bus.js';
import { getMatchState, onBallStored } from '../services/balls.js';

/** `source` says who wrote the text: only an AI-written one may be labelled AI. The highlights are always computed. */
export interface Summary {
  innings: number;
  text: string;
  highlights: string[];
  source: 'ai' | 'template';
}

/** G2: when an innings ends, publish a summary with 3 highlights (grounded in data). */
export function highlights(i: InningsCard): string[] {
  const topBat = [...i.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...i.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const tight = [...i.bowlers].filter((b) => b.legalBalls >= 6).sort((a, b) => a.runs / a.legalBalls - b.runs / b.legalBalls)[0] ?? topBowl;
  const bestOver = [...i.overRuns].sort((a, b) => b.runs - a.runs)[0];
  const h: string[] = [];
  if (topBat) h.push(`${topBat.name} top-scored with ${topBat.runs} off ${plural(topBat.balls, 'ball')}.`);
  // "took 0 wickets" is nobody's highlight
  if (topBowl && !topBowl.wickets)
    h.push(`${tight.name} was the hardest to score off, giving ${plural(tight.runs, 'run')} in ${tight.overs} overs.`);
  else if (topBowl) h.push(`${topBowl.name} took ${plural(topBowl.wickets, 'wicket')} for ${plural(topBowl.runs, 'run')}.`);
  if (bestOver) h.push(`The biggest over was over ${bestOver.over + 1}, worth ${plural(bestOver.runs, 'run')}.`);
  return h;
}

const SYSTEM = `Write a 2-sentence summary of how a cricket innings went, using ONLY the facts you are given.
The first sentence is about the total. The second says what it means for the match: the target the other team has, or how the match ended.
Plain facts only: no opinion and no guess about what comes next. Never call a total low, high, modest or strong, and never write words like narrow, crucial, pressure, collapse, comfortable or impressive.
Do not add any number, name or event that is not in the facts. teamFours and teamSixes were hit by the whole team.
Do not name a player or talk about one over: the page lists the top scorer, the best bowler and the biggest over right below your text.
Reply with the two sentences only.`;

/** In the voice wanted: a small model follows examples better than rules. The numbers are of other matches, so a copied one is caught. */
const EXAMPLES: Record<number, [facts: string, text: string][]> = {
  1: [
    [
      '{"team":"Pune Pacers","opponents":"Delhi Dynamos","runs":117,"wickets":6,"overs":"10.0","runRate":11.7,"teamFours":9,"teamSixes":7,"targetForOpponents":118}',
      'Pune Pacers finished on 117/6 in 10.0 overs, with 9 fours and 7 sixes. Delhi Dynamos need 118 to win.',
    ],
    [
      '{"team":"Delhi Dynamos","opponents":"Pune Pacers","runs":74,"wickets":3,"overs":"10.0","runRate":7.4,"teamFours":6,"teamSixes":2,"targetForOpponents":75}',
      'Batting first, Delhi Dynamos lost 3 wickets and made 74 at 7.4 runs an over. That sets Pune Pacers a target of 75.',
    ],
  ],
  2: [
    [
      '{"team":"Delhi Dynamos","opponents":"Pune Pacers","runs":119,"wickets":4,"overs":"9.2","runRate":12.75,"teamFours":8,"teamSixes":8,"targetTheyChased":118,"result":"Delhi Dynamos won by 6 wickets"}',
      'Chasing 118, Delhi Dynamos reached 119/4 in 9.2 overs, scoring at 12.75 an over. They won by 6 wickets.',
    ],
    [
      '{"team":"Pune Pacers","opponents":"Delhi Dynamos","runs":61,"wickets":7,"overs":"10.0","runRate":6.1,"teamFours":4,"teamSixes":2,"targetTheyChased":75,"result":"Delhi Dynamos won by 13 runs"}',
      'Pune Pacers ended on 61/7 with 4 fours and 2 sixes, chasing a target of 75. Delhi Dynamos won by 13 runs.',
    ],
  ],
};
/** What the summary is written from. The three highlights are left out, so it can't just say them again. */
export function summaryFacts(s: MatchState, i: InningsCard) {
  const target = i.innings === 1 ? i.runs + 1 : s.target;
  return {
    team: i.battingTeam,
    opponents: s.teams.find((t) => t !== i.battingTeam),
    runs: i.runs,
    wickets: i.wickets,
    overs: i.overs,
    runRate: i.runRate,
    teamFours: i.fours,
    teamSixes: i.sixes,
    ...(i.innings === 1 ? { targetForOpponents: target } : { targetTheyChased: target, result: s.result }),
  };
}
/** The same, without the AI. */
export function plainSummary(s: MatchState, i: InningsCard): string {
  const f = summaryFacts(s, i);
  return (
    `${f.team} finished on ${i.runs}/${i.wickets} in ${i.overs} overs, at ${i.runRate} an over, with ${plural(i.fours, 'four')} and ${plural(i.sixes, 'six')}. ` +
    (i.innings === 1 ? `${f.opponents} need ${i.runs + 1} to win.` : s.result ? `${s.result}.` : `The target was ${s.target}.`)
  );
}
/** The AI gets this many tries, told each time what was wrong with the last one. Then it is the computed text. */
const TRIES = 3;
/** The next innings starts by itself, so a provider's rate-limit pause of up to this long can be waited out. */
const WAIT_MS = 15_000;

/** Does it say what the highlights already say? */
function repeats(text: string, i: InningsCard): string | null {
  const who = playersIn(
    text,
    [...i.batters, ...i.bowlers].map((p) => p.name),
  )[0];
  if (who) return `${who} is in the highlights below it, so leave the players out`;
  return /\b(biggest|best|big|costliest|most expensive) over\b|\bover \d+\b(?! (balls|overs))|\d(st|nd|rd|th) over\b/i.test(text)
    ? 'the biggest over is in the highlights below it'
    : null;
}

/** "No." says nothing wrong either, and it is no summary: the total has to be in it. */
const tooLittle = (text: string, i: InningsCard) =>
  new RegExp(`\\b${i.runs}\\b`).test(text) && text.split(' ').length >= 10 ? null : `it does not say that ${i.battingTeam} made ${i.runs}`;

export async function buildSummary(s: MatchState, i: InningsCard): Promise<Summary> {
  const hl = highlights(i);
  const facts = summaryFacts(s, i);
  const messages: Parameters<typeof chat>[0] = [
    { role: 'system', content: SYSTEM },
    ...EXAMPLES[i.innings === 1 ? 1 : 2].flatMap(([q, a]) => [
      { role: 'user' as const, content: q },
      { role: 'assistant' as const, content: a },
    ]),
    { role: 'user', content: JSON.stringify(facts) },
  ];
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const pause = llmWaitMs('background');
    if (pause > WAIT_MS) break; // no AI today, or not for a while
    if (pause > 0) await new Promise((r) => setTimeout(r, pause + 20)); // a timer may fire a moment early
    const out = await chat(messages, { maxTokens: 100, temperature: 0.6, timeoutMs: 6000, purpose: 'background' });
    if (!out) continue; // a timeout or a busy provider: nobody is waiting for this, so ask again
    const text = out.replace(/\s+/g, ' ').replace(/^["'“”\s]+|["'“”\s]+$/g, ''),
      why = repeats(text, i) ?? whyStoryRejected(text, i, facts) ?? tooLittle(text, i);
    if (!why) {
      aiCounts.summaries.ai++;
      return { innings: i.innings, text, highlights: hl, source: 'ai' };
    }
    console.warn(`[summary] try ${attempt} turned down (${why}): ${text.slice(0, 200)}`);
    messages.push(
      { role: 'assistant', content: text },
      { role: 'user', content: `Not allowed: ${why}. Write it again, using only the facts.` },
    );
  }
  aiCounts.summaries.template++;
  return { innings: i.innings, text: plainSummary(s, i), highlights: hl, source: 'template' };
}

export function registerSummaryHook() {
  onBallStored(async (b) => {
    const s = await getMatchState(b.matchId);
    if (!s || s.cycle !== b.cycle) return;
    const i = s.innings.find((x) => x.innings === b.innings);
    if (!i) return;
    const ended = inningsOver(i, s.oversPerInnings) || (b.innings === 2 && !!s.result);
    if (!ended) return;
    const exists = await q('SELECT 1 FROM innings_summaries WHERE match_id=$1 AND cycle=$2 AND innings=$3', [
      b.matchId,
      b.cycle,
      b.innings,
    ]);
    if (exists.rowCount) return;
    const summary = await buildSummary(s, i);
    const r = await q(
      'INSERT INTO innings_summaries (match_id, cycle, innings, text, highlights, source) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING 1',
      [b.matchId, b.cycle, b.innings, summary.text, JSON.stringify(summary.highlights), summary.source],
    );
    if (r.rowCount) publish({ matchId: b.matchId, payload: { type: 'innings_summary', cycle: b.cycle, ...summary } });
  });
}
