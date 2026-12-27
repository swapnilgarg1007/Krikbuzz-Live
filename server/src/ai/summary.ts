import { aiCounts, noteSummary } from './report.js';
import type { MatchState, InningsCard } from '../cricket/scorecard.js';
import { inningsOver } from '../cricket/scorecard.js';
import { chat, llmWaitMs } from './llm.js';
import { plural } from './ask.js';
import { readSummary, scoreAfter } from './summary-check.js';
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

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
/** What an innings is remembered for, besides its best batter and bowler: the first of these that happened. */
function turningPoint(i: InningsCard, s?: MatchState): string | null {
  const overs = i.overRuns,
    last = overs.at(-1);
  if (s?.target && i.innings === 2 && last?.over === s.oversPerInnings - 1) {
    const needed = s.target - (i.runs - last.runs);
    if (needed <= 18) return `It went to the last over: ${i.battingTeam} needed ${needed} from it and made ${last.runs}.`;
  }
  const fall = [...overs].sort((a, b) => b.wickets - a.wickets)[0];
  if (fall?.wickets >= 3)
    return `${COUNT[fall.wickets].replace(/^./, (c) => c.toUpperCase())} wickets fell in over ${fall.over + 1} alone.`;
  const stand = [...i.partnerships].sort((a, b) => b.runs - a.runs)[0];
  if (stand && (stand.runs >= 40 || (stand.runs >= 25 && stand.runs * 2 >= i.runs)))
    return `${stand.batters.join(' and ')} put on ${stand.runs} for the ${NTH[i.partnerships.indexOf(stand)]} wicket, off ${plural(stand.balls, 'ball')}.`;
  const big = [...overs].sort((a, b) => b.runs - a.runs)[0];
  return big ? `The biggest over was over ${big.over + 1}, worth ${plural(big.runs, 'run')}.` : null;
}

/** G2: when an innings ends, publish a summary with 3 highlights (grounded in data). */
export function highlights(i: InningsCard, s?: MatchState): string[] {
  const topBat = [...i.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...i.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const tight = [...i.bowlers].filter((b) => b.legalBalls >= 6).sort((a, b) => a.runs / a.legalBalls - b.runs / b.legalBalls)[0] ?? topBowl;
  const turn = turningPoint(i, s);
  const h: string[] = [];
  if (topBat) {
    const six = topBat.sixes >= 2 ? ` and hit ${COUNT[topBat.sixes] ?? topBat.sixes} sixes` : '';
    h.push(`${topBat.name} top-scored with ${topBat.runs} off ${plural(topBat.balls, 'ball')}${six}.`);
  }
  // "took 0 wickets" is nobody's highlight
  if (topBowl && !topBowl.wickets)
    h.push(
      `${tight.name} was the hardest to score off, giving ${plural(tight.runs, 'run')} in ${tight.legalBalls % 6 ? `${tight.overs} overs` : plural(tight.legalBalls / 6, 'over')}.`,
    );
  else if (topBowl) h.push(`${topBowl.name} took ${plural(topBowl.wickets, 'wicket')} for ${plural(topBowl.runs, 'run')}.`);
  if (turn) h.push(turn);
  return h;
}

/** What a summary is written from. The three highlights are left out, so it can't just say them again. */
export interface SummaryFacts {
  team: string;
  opponents: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  /** The score half way through, if the innings went on for longer than that. */
  half: { overs: number; runs: number; wickets: number } | null;
  /** What the opponents need after a first innings, or what this team was chasing. */
  target: number;
  /** How the match ended; null after a first innings. */
  result: string | null;
}
function halfway(s: MatchState, i: InningsCard): SummaryFacts['half'] {
  const overs = Math.floor(s.oversPerInnings / 2);
  return overs > 1 && i.legalBalls > overs * 6 ? { overs, ...scoreAfter(i, overs) } : null;
}
export const summaryFacts = (s: MatchState, i: InningsCard): SummaryFacts => ({
  team: i.battingTeam,
  opponents: s.teams.find((t) => t !== i.battingTeam)!,
  runs: i.runs,
  wickets: i.wickets,
  overs: String(i.overs),
  runRate: i.runRate,
  fours: i.fours,
  sixes: i.sixes,
  half: halfway(s, i),
  target: i.innings === 1 ? i.runs + 1 : s.target!,
  result: i.innings === 1 ? null : s.result,
});

const inOvers = (f: SummaryFacts) => (f.overs === '1.0' ? '1 over' : `${f.overs.replace(/\.0$/, '')} overs`);
const boundaries = (f: SummaryFacts) =>
  [f.fours && plural(f.fours, 'four'), f.sixes && plural(f.sixes, 'six')].filter(Boolean).join(' and ');

/**
 * The facts in plain sentences, true as they stand: this is what fans read when there is no AI.
 * The AI used to get them as JSON and had to work out who batted, who chased and who won. When a
 * chase failed it gave the score to the winners. Now it only has to say this in its own words.
 */
export function notes(f: SummaryFacts, take = 0): string {
  const made =
      f.wickets >= 10
        ? `were all out for ${f.runs} in ${inOvers(f)}`
        : f.wickets
          ? `made ${f.runs}/${f.wickets} in ${inOvers(f)}`
          : `made ${f.runs} in ${inOvers(f)} without losing a wicket`,
    how = [
      f.half && `After ${f.half.overs} overs they were ${f.half.runs}/${f.half.wickets}.`,
      take % 2 || !boundaries(f) ? `They went at ${f.runRate} runs an over.` : `They hit ${boundaries(f)}.`,
    ]
      .filter(Boolean)
      .join(' ');
  return f.result === null
    ? `${f.team} batted first and ${made}. ${how} ${f.opponents} need ${f.target} to win.`
    : `${f.opponents} had set a target of ${f.target}. ${f.team} chased it and ${made}. ${how} ${/tied/.test(f.result) ? 'The match was tied' : f.result}.`;
}
/** Every summary would begin alike, so the AI is told how to. It also fixes whose innings it is. */
export function opening(f: SummaryFacts, take: number): string {
  const ways =
    f.result === null
      ? [`Batting first, ${f.team}`, f.team, `In ${inOvers(f)}, ${f.team}`]
      : [`Chasing ${f.target}, ${f.team}`, f.team, `Needing ${f.target} to win, ${f.team}`];
  return ways[take % ways.length];
}
const ask = (f: SummaryFacts, take: number) => `${notes(f, take)}\nBegin with "${opening(f, take)}".`;

const SYSTEM = `You write the summary of a cricket innings for a live score page. You get notes: a few true sentences. Say what they say in your own words, in two sentences.
The first sentence is about how the innings went and its total. The second is about what that means: what the other team needs, or how the match ended.
Every number keeps the team and the meaning it has in the notes. Whoever won in the notes won.
Plain facts only: no opinion, no player, no guess about what comes next, nothing that is not in the notes.
Reply with the two sentences only.`;

/** In the voice wanted: a small model follows examples better than rules. The numbers are of other matches, so a copied one is caught. */
const PUNE = 'Pune Pacers',
  DELHI = 'Delhi Dynamos';
const about = (
  team: string,
  score: string,
  half: string,
  [runRate, fours, sixes]: number[],
  target: number,
  result: string | null = null,
): SummaryFacts => {
  const read = (x: string) => /(\d+)\/(\d+) in (.+)/.exec(x)!,
    [, runs, wickets, overs] = read(score),
    [, r, w, o] = read(half);
  return {
    team,
    opponents: team === PUNE ? DELHI : PUNE,
    runs: +runs,
    wickets: +wickets,
    overs,
    runRate,
    fours,
    sixes,
    half: { overs: +o, runs: +r, wickets: +w },
    target,
    result,
  };
};
export const EXAMPLES: Record<'first' | 'won' | 'lost' | 'tied', [facts: SummaryFacts, take: number, text: string][]> = {
  first: [
    [
      about(PUNE, '117/6 in 10.0', '49/3 in 5', [11.7, 9, 7], 118),
      0,
      'Batting first, Pune Pacers went from 49/3 after 5 overs to 117/6 after 10, with 9 fours and 7 sixes. That leaves Delhi Dynamos needing 118 to win.',
    ],
    [
      about(DELHI, '74/3 in 10.0', '31/1 in 5', [7.4, 6, 2], 75),
      1,
      'Delhi Dynamos were 31/1 after 5 overs and finished on 74/3, scoring at 7.4 runs an over. The target for Pune Pacers is 75.',
    ],
  ],
  won: [
    [
      about(DELHI, '119/4 in 9.2', '58/2 in 5', [12.75, 8, 8], 118, 'Delhi Dynamos won by 6 wickets'),
      0,
      'Chasing 118, Delhi Dynamos were 58/2 after 5 overs and got there in 9.2 overs, ending on 119/4. They won by 6 wickets.',
    ],
    [
      about(PUNE, '76/2 in 7.3', '44/1 in 5', [10.13, 7, 4], 75, 'Pune Pacers won by 8 wickets'),
      1,
      'Pune Pacers had 44/1 on the board after 5 overs and reached 76/2 in 7.3 overs. That took them past the target of 75, and they won by 8 wickets.',
    ],
  ],
  lost: [
    [
      about(PUNE, '61/7 in 10.0', '33/2 in 5', [6.1, 4, 2], 75, 'Delhi Dynamos won by 13 runs'),
      0,
      'Chasing 75, Pune Pacers were 33/2 after 5 overs but ended on 61/7, with 4 fours and 2 sixes. Delhi Dynamos won by 13 runs.',
    ],
    [
      about(DELHI, '92/5 in 10.0', '40/3 in 5', [9.2, 7, 5], 118, 'Pune Pacers won by 25 runs'),
      1,
      'Delhi Dynamos made 92/5 in 10 overs, after 40/3 at halfway, and did not reach the target of 118. Pune Pacers won by 25 runs.',
    ],
  ],
  tied: [
    [
      about(PUNE, '93/8 in 10.0', '51/4 in 5', [9.3, 5, 4], 94, 'Match tied'),
      2,
      'Needing 94 to win, Pune Pacers were 51/4 after 5 overs and finished on 93/8. The scores were level, so the match was tied.',
    ],
    [
      about(DELHI, '86/5 in 10.0', '37/1 in 5', [8.6, 6, 3], 87, 'Match tied'),
      1,
      'Delhi Dynamos went from 37/1 after 5 overs to 86/5, chasing 87. The match ended in a tie.',
    ],
  ],
};
const kindOf = (f: SummaryFacts) =>
  f.result === null ? 'first' : f.result.startsWith(f.team) ? 'won' : f.result.startsWith(f.opponents) ? 'lost' : 'tied';

/** The same, without the AI. */
export const plainSummary = (s: MatchState, i: InningsCard) => notes(summaryFacts(s, i), s.cycle);

/** The AI gets this many tries, told each time what was wrong with the last one. Then it is the computed text. */
const TRIES = 3;
/** The next innings starts by itself, so a provider's rate-limit pause of up to this long can be waited out. */
const WAIT_MS = 15_000;

/** Why this one can't be shown, or null: it has to be true, and to be a summary. */
export function whyRejected(text: string, s: MatchState, i: InningsCard): string | null {
  const r = readSummary(text, s, i),
    f = summaryFacts(s, i);
  if (r.wrong) return r.wrong;
  if (!r.total) return `it does not say that ${f.team} made ${f.runs}`;
  return r.outcome
    ? null
    : `it does not say ${f.result === null ? `that ${f.opponents} need ${f.target}` : `how the match ended: ${f.result}`}`;
}

export async function buildSummary(s: MatchState, i: InningsCard): Promise<Summary> {
  const hl = highlights(i, s),
    facts = summaryFacts(s, i);
  const messages: Parameters<typeof chat>[0] = [
    { role: 'system', content: SYSTEM },
    ...EXAMPLES[kindOf(facts)].flatMap(([f, take, text]) => [
      { role: 'user' as const, content: ask(f, take) },
      { role: 'assistant' as const, content: text },
    ]),
    { role: 'user', content: ask(facts, s.cycle) },
  ];
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const pause = llmWaitMs('background');
    if (pause > WAIT_MS) break; // no AI today, or not for a while
    if (pause > 0) await new Promise((r) => setTimeout(r, pause + 20)); // a timer may fire a moment early
    const out = await chat(messages, { maxTokens: 100, temperature: 0.6, timeoutMs: 6000, purpose: 'background' });
    if (!out) continue; // a timeout or a busy provider: nobody is waiting for this, so ask again
    const text = out.replace(/\s+/g, ' ').replace(/^["'“”\s]+|["'“”\s]+$/g, ''),
      why = whyRejected(text, s, i);
    noteSummary(notes(facts, s.cycle), text, why);
    if (!why) {
      aiCounts.summaries.ai++;
      return { innings: i.innings, text, highlights: hl, source: 'ai' };
    }
    messages.push(
      { role: 'assistant', content: text },
      { role: 'user', content: `Not allowed: ${why}. Write it again from the notes. Begin with "${opening(facts, s.cycle + attempt)}".` },
    );
  }
  aiCounts.summaries.template++;
  return { innings: i.innings, text: notes(facts, s.cycle), highlights: hl, source: 'template' };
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
