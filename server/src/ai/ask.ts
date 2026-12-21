import type { MatchState, InningsCard, BatterLine } from '../cricket/scorecard.js';
import { chat, llmEnabled } from './llm.js';
import { ballNumber, type Ball } from '../cricket/types.js';
import { SQUADS } from '../cricket/simulator.js';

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
  // Everyone in both squads, not only players who have appeared yet.
  const names = new Set([
    ...allBatters(s).map((b) => b.name), ...allBowlers(s).map((b) => b.name),
    ...s.teams.flatMap((t) => SQUADS[t] ?? []),
  ]);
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

/** A legal delivery with nothing off the bat and no extras (a wicket ball can be a dot). */
const isDot = (b: Ball) => b.legal && b.runsBat === 0 && b.extras === 0;
const ballDesc = (b: Ball) => `${b.batter} off ${b.bowler}, ball ${ballNumber(b)} of innings ${b.innings}`;

/** Questions answered from the ball-by-ball list (needs the stored balls). */
function answerFromBalls(q: string, s: MatchState, balls: Ball[], player: string | null): string | null {
  const ordered = [...balls].sort((a, b) => a.seq - b.seq);
  // first / last six, four, wicket (optionally for one player)
  const kind = /\bsix(es)?\b/.test(q) ? 'six' : /\b(four|fours|boundary)\b/.test(q) ? 'four' : /\b(wicket|dismissal|out|fell)\b/.test(q) ? 'wicket' : null;
  const which = /\bfirst\b/.test(q) ? 'first' : /\b(last|latest|most recent)\b/.test(q) ? 'last' : null;
  // "last over" questions are handled by the over summary, not here
  if (/\b(last|this|previous) over\b/.test(q)) return null;
  if (kind && which) {
    const match = (b: Ball) => (kind === 'six' ? b.runsBat === 6 : kind === 'four' ? b.runsBat === 4 : b.wicket)
      && (!player || b.batter === player || b.bowler === player || b.dismissed === player);
    const list = ordered.filter(match);
    const b = which === 'first' ? list[0] : list[list.length - 1];
    if (!b) return `There hasn't been a ${kind}${player ? ` involving ${player}` : ''} yet in this match.`;
    if (kind === 'wicket') return `The ${which} wicket was ${b.dismissed ?? b.batter} (${b.wicketKind}), bowled by ${b.bowler} at ball ${ballNumber(b)} of innings ${b.innings}.`;
    return `The ${which} ${kind} was hit by ${ballDesc(b)}.`;
  }
  if (has(q, 'dot ball', 'dot balls', 'dots')) {
    const asBowler = player && ordered.some((b) => b.bowler === player);
    const asBatter = player && ordered.some((b) => b.batter === player);
    if (player && asBowler && (!asBatter || has(q, 'bowl'))) return `${player} has bowled ${plural(ordered.filter((b) => b.bowler === player && isDot(b)).length, 'dot ball')}.`;
    if (player && asBatter) return `${player} has faced ${plural(ordered.filter((b) => b.batter === player && isDot(b)).length, 'dot ball')}.`;
    if (player) return null;
    return s.innings.map((i) => `${i.battingTeam} innings: ${plural(ordered.filter((b) => b.innings === i.innings && isDot(b)).length, 'dot ball')}`).join('; ') + '.';
  }
  if (has(q, 'maiden')) {
    const overs = new Map<string, { bowler: string; legal: number; conceded: number }>();
    for (const b of ordered) {
      const k = `${b.innings}-${b.over}`;
      const o = overs.get(k) ?? { bowler: b.bowler, legal: 0, conceded: 0 };
      if (b.legal) o.legal += 1;
      o.conceded += b.runsBat + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras : 0);
      overs.set(k, o);
    }
    const maidens = [...overs.values()].filter((o) => o.legal === 6 && o.conceded === 0 && (!player || o.bowler === player));
    return player ? `${player} has bowled ${plural(maidens.length, 'maiden')}.` : `${plural(maidens.length, 'maiden over')} so far in this match.`;
  }
  return null;
}

/** With a player named, only these generic asks get the player's summary line. */
const GENERIC_PLAYER_ASK = /(score|scored|runs|doing|perform|stats|figures|how is|how s|how did|batting|bowling|innings|played|playing|summary|update)/;

export function answerFromData(question: string, s: MatchState, balls: Ball[] = []): string | null {
  const q = norm(question);
  if (OUT_OF_SCOPE.test(q)) return REFUSAL;
  const c = cur(s);
  if (!s.innings.some((i) => i.legalBalls > 0 || i.runs > 0)) return 'No balls have been bowled yet in this match.';
  const player = findPlayer(q, s);
  if (player) {
    // A squad player who hasn't batted / bowled yet: say so, never answer something else.
    const batted = allBatters(s).some((b) => b.name === player);
    const bowled = allBowlers(s).some((b) => b.name === player);
    // "Is he out?" / "lost his wicket" / "dismissed" are batting questions, whatever words they use.
    if (/\b(out|dismissed|lost (his |their )?wicket|got out|still batting|not out)\b/.test(q) && !/\b(took|taken|take|bowled out|get out of)\b/.test(q)) {
      const bat = allBatters(s).find((b) => b.name === player);
      if (!bat) return `${player} hasn't batted yet in this match.`;
      return bat.out
        ? `${bat.name} is out, ${bat.howOut}, after scoring ${bat.runs} off ${plural(bat.balls, 'ball')}.`
        : `${bat.name} is not out, on ${bat.runs} off ${plural(bat.balls, 'ball')}.`;
    }
    const aboutBowling = /\b(bowl|bowled|bowling|wicket|wickets|economy|dot|dots|maiden|maidens|figures|overs)\b/.test(q);
    if (aboutBowling && !bowled) return `${player} hasn't bowled yet in this match.`;
    if (!aboutBowling && !batted && !bowled) return `${player} hasn't batted or bowled yet in this match.`;
    if (!aboutBowling && !batted && /\b(bat|batting|runs|score|scored|six|sixes|four|fours|strike)\b/.test(q)) return `${player} hasn't batted yet in this match.`;
  }
  if (balls.length) {
    const fromBalls = answerFromBalls(q, s, balls, player);
    if (fromBalls) return fromBalls;
  }

  if (player) {
    const bat = allBatters(s).find((b) => b.name === player);
    const bowl = allBowlers(s).find((b) => b.name === player);
    if (has(q, 'wicket', 'bowl', 'economy', 'figures') && bowl) return `${bowl.name}: ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')} in ${bowl.overs} overs (economy ${bowl.economy}).`;
    if (has(q, 'six') && bat) return `${bat.name} has hit ${plural(bat.sixes, 'six')}.`;
    if (has(q, 'four', 'boundar') && bat) return `${bat.name} has hit ${plural(bat.fours, 'four')} and ${plural(bat.sixes, 'six')}.`;
    if (has(q, 'strike rate') && bat) return `${bat.name} is striking at ${bat.strikeRate} (${bat.runs} off ${bat.balls}).`;
    // Only a generic question gets the player's summary; anything more specific that
    // isn't handled above must not be answered with a different statistic.
    if (!GENERIC_PLAYER_ASK.test(q) && q.split(' ').length > 3) return null;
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

export function factsFor(s: MatchState, balls: Ball[] = []) {
  return {
    // Every delivery, so questions like "who hit the first six?" are answerable.
    balls: [...balls].sort((a, b) => a.seq - b.seq).map((b) => ({
      inn: b.innings, ball: ballNumber(b), bowler: b.bowler, batter: b.batter, runs: b.runsBat,
      ...(b.extraType ? { extra: `${b.extras}${b.extraType}` } : {}),
      ...(b.wicket ? { out: `${b.dismissed} ${b.wicketKind}` } : {}),
    })),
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

export async function askMatch(question: string, s: MatchState, balls: Ball[] = []): Promise<AskResult> {
  const direct = answerFromData(question, s, balls);
  if (direct) return { answer: direct, source: direct === REFUSAL ? 'refused' : 'data' };
  if (!llmEnabled()) return { answer: REFUSAL, source: 'refused' };

  // Only ball-level questions get the ball-by-ball list. Everything else gets the scorecard
  // alone, so the number guard checks against a small set of numbers and stays strict.
  const ballLevel = /\b(first|last|latest|which ball|ball|balls|delivery|deliveries|when|before|after|order|sequence|over \d+|in over)\b/.test(norm(question));
  const facts = factsFor(s, ballLevel ? balls : []);
  const out = await chat([
    { role: 'system', content: 'You answer questions about ONE cricket match using ONLY the JSON facts provided (a scorecard plus every ball in order; ball \"4.3\" means over 5, ball 3). Never guess, estimate or use outside knowledge. Never state a number that is not in the facts. If the facts cannot answer the question (future events, players or matches not in the facts, opinions, weather, history), reply exactly: UNANSWERABLE. Answer in at most 2 short sentences.' },
    { role: 'user', content: `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}` },
  ], { maxTokens: 140, temperature: 0, timeoutMs: 8000, purpose: 'user' });
  if (!out || /UNANSWERABLE/i.test(out)) return { answer: REFUSAL, source: 'refused' };
  if (!numbersGrounded(out, facts, question)) return { answer: REFUSAL, source: 'refused' };
  return { answer: out, source: 'ai' };
}
