import type { MatchState, InningsCard, BatterLine } from '../cricket/scorecard.js';
import { chat, llmEnabled } from './llm.js';

/**
 * "Ask the match" — answers ONLY from stored data.
 *
 * 1. Deterministic tools: common questions (score, top scorer, best bowler,
 *    sixes, run rate, target, a player's runs...) are answered by code over
 *    the scorecard that is computed from the stored balls. No LLM, no risk.
 * 2. Anything else goes to the LLM with the scorecard as the ONLY context and
 *    an instruction to reply UNANSWERABLE when the data can't answer.
 * 3. Number guard: every number in the LLM's answer must appear in the facts
 *    (or the question). Otherwise the answer is discarded and we refuse.
 */

export const REFUSAL = "I can only answer from this match's ball-by-ball data, and it doesn't cover that.";

export interface AskResult { answer: string; source: 'data' | 'ai' | 'refused' }

/** "1 six", "2 sixes", "1 wicket"... */
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : /(s|x|z|ch|sh)$/.test(w) ? 'es' : 's'}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.+ ]/g, ' ').replace(/\s+/g, ' ').trim();
const has = (q: string, ...words: string[]) => words.some((w) => q.includes(w));

const allBatters = (s: MatchState) => s.innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.battingTeam })));
const allBowlers = (s: MatchState) => s.innings.flatMap((i) => i.bowlers.map((b) => ({ ...b, team: s.teams.find((t) => t !== i.battingTeam)! })));

function findPlayer(q: string, s: MatchState): string | null {
  const names = new Set([...allBatters(s).map((b) => b.name), ...allBowlers(s).map((b) => b.name)]);
  let best: string | null = null;
  for (const n of names) {
    const full = n.toLowerCase();
    const parts = full.split(' ');
    const fullHit = new RegExp(`\\b${full}\\b`).test(q);
    if (fullHit || parts.some((p) => p.length > 3 && new RegExp(`\\b${p}\\b`).test(q))) {
      if (!best || fullHit) best = n;
    }
  }
  return best;
}

const cur = (s: MatchState): InningsCard => s.innings[s.innings.length - 1];
const scoreLine = (i: InningsCard) => `${i.battingTeam} ${i.runs}/${i.wickets} in ${i.overs} overs (run rate ${i.runRate})`;
const batLine = (b: BatterLine) => `${b.name}, ${b.runs} off ${plural(b.balls, 'ball')} (${plural(b.fours, 'four')}, ${plural(b.sixes, 'six')})${b.out ? `, ${b.howOut}` : ', not out'}`;

/** Questions that the data can never answer — refuse without asking the LLM. */
const OUT_OF_SCOPE = /\b(weather|pitch report|toss|who will win|will win|predict|prediction for|tomorrow|next match|salary|age|born|wife|ipl|world cup|career|history|record|ranking|stadium|venue|umpire|odds|bet)\b/;

export function answerFromData(question: string, s: MatchState): string | null {
  const q = norm(question);
  if (OUT_OF_SCOPE.test(q)) return REFUSAL;
  const c = cur(s);
  if (!s.innings.some((i) => i.legalBalls > 0 || i.runs > 0)) return 'No balls have been bowled yet in this match.';
  const player = findPlayer(q, s);

  if (player) {
    const bat = allBatters(s).find((b) => b.name === player);
    const bowl = allBowlers(s).find((b) => b.name === player);
    if (has(q, 'wicket', 'bowl', 'economy', 'figures') && bowl) return `${bowl.name}: ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')} in ${bowl.overs} overs (economy ${bowl.economy}).`;
    if (has(q, 'six') && bat) return `${bat.name} has hit ${plural(bat.sixes, 'six')}.`;
    if (has(q, 'four', 'boundar') && bat) return `${bat.name} has hit ${plural(bat.fours, 'four')} and ${plural(bat.sixes, 'six')}.`;
    if (has(q, 'strike rate') && bat) return `${bat.name} is striking at ${bat.strikeRate} (${bat.runs} off ${bat.balls}).`;
    if (bat) return `${batLine(bat)}.`;
    if (bowl) return `${bowl.name}: ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')} in ${bowl.overs} overs (economy ${bowl.economy}).`;
  }

  if (has(q, 'top scorer', 'top score', 'highest scorer', 'highest score', 'most runs', 'leading scorer', 'best batter', 'best batsman', 'scored the most')) {
    const bs = allBatters(s);
    const max = Math.max(...bs.map((b) => b.runs));
    const tops = bs.filter((b) => b.runs === max);
    return tops.length === 1 ? `The top scorer is ${batLine(tops[0])}.` : `Joint top scorers on ${max}: ${tops.map((t) => t.name).join(', ')}.`;
  }
  if (has(q, 'most wickets', 'best bowler', 'best bowling', 'top wicket', 'leading wicket')) {
    const bw = allBowlers(s);
    const best = [...bw].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    if (!best || best.wickets === 0) return 'No bowler has taken a wicket yet.';
    return `The best bowler so far is ${best.name}: ${plural(best.wickets, 'wicket')} for ${plural(best.runs, 'run')} in ${best.overs} overs.`;
  }
  if (has(q, 'most sixes')) {
    const b = [...allBatters(s)].sort((x, y) => y.sixes - x.sixes)[0];
    return b.sixes ? `${b.name} has hit the most sixes: ${b.sixes}.` : 'No sixes have been hit yet.';
  }
  if (has(q, 'most fours')) {
    const b = [...allBatters(s)].sort((x, y) => y.fours - x.fours)[0];
    return b.fours ? `${b.name} has hit the most fours: ${b.fours}.` : 'No fours have been hit yet.';
  }
  if (has(q, 'how many six', 'sixes', 'number of six')) return s.innings.map((i) => `${i.battingTeam}: ${plural(i.sixes, 'six')}`).join('; ') + '.';
  if (has(q, 'how many four', 'fours', 'boundaries')) return s.innings.map((i) => `${i.battingTeam}: ${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}`).join('; ') + '.';
  if (has(q, 'extras', 'wides', 'no ball', 'noball')) return s.innings.map((i) => `${i.battingTeam}: ${i.extras.total} extras (${i.extras.wd} wides, ${i.extras.nb} no-balls, ${i.extras.b} byes, ${i.extras.lb} leg byes)`).join('; ') + '.';
  if (has(q, 'required', 'need', 'to win', 'chase')) {
    if (s.result) return `The match is over: ${s.result}.`;
    if (s.target === null || c.innings !== 2) return 'The chase has not started yet; the first innings is still in progress.';
    const left = s.oversPerInnings * 6 - c.legalBalls;
    return `${c.battingTeam} need ${plural(s.target - c.runs, 'run')} from ${plural(left, 'ball')} (required run rate ${s.requiredRunRate}).`;
  }
  if (has(q, 'target')) return s.target === null ? 'There is no target yet; the first innings is in progress.' : `The target is ${s.target}.`;
  if (has(q, 'run rate', 'runrate', 'rpo')) return `Current run rate: ${c.runRate} (${c.battingTeam}).${s.requiredRunRate !== null ? ` Required run rate: ${s.requiredRunRate}.` : ''}`;
  if (has(q, 'who won', 'result', 'winner')) return s.result ? `${s.result}.` : 'The match is still in progress, so there is no result yet.';
  if (has(q, 'batting now', 'who is batting', 'at the crease', 'on strike', 'striker')) return c.striker ? `${c.striker} is on strike, with ${c.nonStriker ?? 'a new batter'} at the other end.` : REFUSAL;
  if (has(q, 'bowling now', 'who is bowling', 'current bowler')) return c.currentBowler ? `${c.currentBowler} is bowling.` : REFUSAL;
  if (has(q, 'last over', 'previous over', 'this over')) {
    const o = has(q, 'this over') ? c.overRuns[c.overRuns.length - 1] : [...c.overRuns].reverse().find((x) => x.complete);
    return o ? `Over ${o.over + 1}: ${plural(o.runs, 'run')}, ${plural(o.wickets, 'wicket')}.` : 'No over has been completed yet.';
  }
  if (has(q, 'wicket')) return s.innings.map((i) => `${i.battingTeam} have lost ${plural(i.wickets, 'wicket')}`).join('; ') + '.';
  if (has(q, 'score', 'how many runs', 'total', 'scorecard', 'whats happening', 'what is happening', 'situation', 'summary')) {
    const lines = s.innings.map(scoreLine);
    if (s.result) lines.push(s.result);
    else if (s.target !== null && c.innings === 2) lines.push(`target ${s.target}`);
    return lines.join('; ') + '.';
  }
  return null;
}

function numbersIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'number') { out.add(String(v)); }
  else if (typeof v === 'string') { for (const m of v.match(/\d+(\.\d+)?/g) ?? []) { out.add(m); m.split('.').forEach((p) => out.add(p)); } }
  else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}

/** True if every number in `answer` is present in the facts or the question. */
export function numbersGrounded(answer: string, facts: unknown, question: string) {
  const allowed = numbersIn(facts);
  numbersIn(question, allowed);
  for (const n of answer.match(/\d+(\.\d+)?/g) ?? []) if (!allowed.has(n)) return false;
  return true;
}

export function factsFor(s: MatchState) {
  return {
    teams: s.teams, oversPerInnings: s.oversPerInnings, target: s.target, requiredRunRate: s.requiredRunRate, result: s.result,
    innings: s.innings.map((i) => ({
      innings: i.innings, battingTeam: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, runRate: i.runRate,
      extras: i.extras, fours: i.fours, sixes: i.sixes, striker: i.striker, nonStriker: i.nonStriker, currentBowler: i.currentBowler,
      batters: i.batters.map(({ name, runs, balls, fours, sixes, out, howOut, strikeRate }) => ({ name, runs, balls, fours, sixes, out, howOut, strikeRate })),
      bowlers: i.bowlers.map(({ name, overs, runs, wickets, economy }) => ({ name, overs, runs, wickets, economy })),
      runsPerOver: i.overRuns.map((o) => ({ over: o.over + 1, runs: o.runs, wickets: o.wickets })),
    })),
  };
}

export async function askMatch(question: string, s: MatchState): Promise<AskResult> {
  const direct = answerFromData(question, s);
  if (direct) return { answer: direct, source: direct === REFUSAL ? 'refused' : 'data' };
  if (!llmEnabled()) return { answer: REFUSAL, source: 'refused' };

  const facts = factsFor(s);
  const out = await chat([
    { role: 'system', content: 'You answer questions about ONE cricket match using ONLY the JSON facts provided. Never guess, estimate or use outside knowledge. Never state a number that is not in the facts. If the facts cannot answer the question (future events, players or matches not in the facts, opinions, weather, history), reply exactly: UNANSWERABLE. Answer in at most 2 short sentences.' },
    { role: 'user', content: `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}` },
  ], { maxTokens: 120, temperature: 0, timeoutMs: 6000, purpose: 'user' });
  if (!out || /UNANSWERABLE/i.test(out)) return { answer: REFUSAL, source: 'refused' };
  if (!numbersGrounded(out, facts, question)) return { answer: REFUSAL, source: 'refused' };
  return { answer: out, source: 'ai' };
}
