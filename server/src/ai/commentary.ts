import { ballNumber } from '../cricket/types.js';
import type { Ball } from '../cricket/types.js';
import { playersIn, wordsToDigits } from './grounding.js';
import { chat, llmAvailable, RateBudget, llmWaitMs, budgetLeft } from './llm.js';
import { clientCount, recentHttpViewer } from '../hub.js';
import { config } from '../config.js';
import { onBallStored, setCommentary } from '../services/balls.js';

/**
 * One line of commentary per ball, generated from THIS ball's data only.
 * It runs after the ball is already broadcast (never blocks the feed) and
 * arrives as a separate {type:"commentary", seq} message. If the LLM is slow,
 * rate-limited or down, a template line is used, so every ball gets one.
 */

const pick = <T>(xs: T[], seed: number) => xs[seed % xs.length];

export function templateCommentary(b: Ball): string {
  const t = rawTemplate(b);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function rawTemplate(b: Ball): string {
    const s = b.seq;
  if (b.wicket) {
    if (b.wicketKind === 'run out') return `OUT! Run out, ${b.dismissed} is short of the crease.`;
    return `OUT! ${pick(['Gone!', 'Big wicket!', 'Got him!'], s)} ${b.dismissed} is ${b.wicketKind}.`;
  }
  if (b.extraType === 'wd') return `wide, strays down the leg side. ${b.extras} extra.`;
  if (b.extraType === 'nb') return `no-ball! ${b.runsBat ? `${b.runsBat} off the bat as well.` : 'Free hit coming up.'}`;
  if (b.extraType === 'b' || b.extraType === 'lb') return `${b.extras} ${b.extraType === 'b' ? 'bye' : 'leg bye'}${b.extras > 1 ? 's' : ''}.`;
  const lines: Record<number, string[]> = {
    0: ['dot ball, defended solidly.', 'beaten outside off! No run.', 'straight to the fielder, no run.'],
    1: ['nudged into the gap for a single.', 'pushed to long-on, one run.', 'quick single taken.'],
    2: ['driven into the gap, they come back for two.', 'worked off the pads for a couple.'],
    3: ['placed into the deep, they run three.'],
    4: ['FOUR! Crunched through the covers.', 'FOUR! Pulled away to the boundary.', 'FOUR! Edged, and it races away.'],
    6: ['SIX! Launched over long-on!', 'SIX! Into the stands!', 'SIX! Cleared the ropes with ease.'],
  };
  return `${pick(lines[b.runsBat] ?? ['runs taken.'], s)}`;
}

/** Voice and rules for the AI commentator. Facts come only from the ball; the guardrail below re-checks every line. */
const COMMENTARY_SYSTEM = `You are a TV cricket commentator calling one delivery live, in the voice of an excited Indian broadcast.
Write ONE line, 6 to 18 words, about this delivery only.
Rules:
- Use only the facts given. Never mention the score, totals, run rate, milestones, partnerships or any number not in the facts.
- "result" says exactly what happened. Your line must agree with it.
- Never add events that did not happen: no edges on a dot ball, no dropped or missed chances, no misfields, reviews, injuries, appeals or fielder names.
- Call a six a six, never just "a boundary".
- Do not open with "<bowler> bowls". Vary the opening; start with the action, the batter or a reaction.
- A wicket should sound like a wicket, a dot ball like pressure, a single like rotating strike. Match the excitement to the event.
- Follow the "style" hint. No hashtags, emojis or quotation marks. Reply with the line only.`;

/** Few-shot examples, so the voice is set by demonstration rather than adjectives. */
const COMMENTARY_EXAMPLES: { role: 'user' | 'assistant'; content: string }[] = [
  { role: 'user', content: JSON.stringify({ over: '3.2', bowler: 'R Iyer', batter: 'K Shah', runsOffBat: 0, extras: 0, extraType: null, wicket: false, wicketKind: null, dismissed: null, result: 'dot ball, no run', style: 'tension' }) },
  { role: 'assistant', content: 'Shah plays and misses, Iyer has him groping outside off, the pressure builds.' },
  { role: 'user', content: JSON.stringify({ over: '7.5', bowler: 'A Ramesh', batter: 'V Rao', runsOffBat: 6, extras: 0, extraType: null, wicket: false, wicketKind: null, dismissed: null, result: 'SIX', style: 'celebration' }) },
  { role: 'assistant', content: 'That is huge! Rao gets under it and sends it sailing into the crowd for six!' },
  { role: 'user', content: JSON.stringify({ over: '5.2', bowler: 'A Ramesh', batter: 'R Desai', runsOffBat: 0, extras: 0, extraType: null, wicket: true, wicketKind: 'stumped', dismissed: 'R Desai', result: 'WICKET, R Desai is out stumped', style: 'drama' }) },
  { role: 'assistant', content: 'Desai charges, misses, and the keeper whips the bails off! Ramesh gets his man, stumped!' },
];

/** A tone hint that fits the event, varied by ball so consecutive lines don't sound alike. */
function styleFor(b: Ball): string {
  if (b.wicket) return pick(['drama', 'shock', 'celebration for the bowler'], b.seq);
  if (b.runsBat === 6 || b.runsBat === 4) return pick(['celebration', 'vivid', 'punchy'], b.seq);
  if (b.extraType) return pick(['wry', 'understated'], b.seq);
  if (b.runsBat === 0) return pick(['tension', 'understated', 'praise for the bowler'], b.seq);
  return pick(['punchy', 'understated', 'vivid'], b.seq);
}

const budget = new RateBudget(config.commentaryPerMinute);
let inFlight = 0;

export type CommentarySource = 'ai' | 'template';

/** The ball's outcome in plain words, so the model doesn't have to work it out from the fields. */
export function resultOf(b: Ball): string {
  const runs = (n: number) => `${n} run${n === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (b.wicket) parts.push(`WICKET, ${b.dismissed ?? b.batter} is out ${b.wicketKind ?? ''}`.trim());
  if (b.extraType === 'wd') parts.push(`wide, ${runs(b.extras)} extra`);
  else if (b.extraType === 'nb') parts.push(`no-ball${b.runsBat ? `, ${runs(b.runsBat)} off the bat` : ''}`);
  else if (b.extraType) parts.push(`${runs(b.extras)}, ${b.extraType === 'b' ? 'byes' : 'leg byes'}`);
  else if (b.runsBat === 6) parts.push('SIX');
  else if (b.runsBat === 4) parts.push('FOUR');
  else if (b.runsBat > 0) parts.push(runs(b.runsBat));
  else if (!b.wicket) parts.push('dot ball, no run');
  return parts.join(', ');
}

/** Things a ball record can never tell us, so a line that mentions one made it up. */
const INVENTED = [
  // dropped or missed chances
  /\b(drop(s|ped)?|spill(s|ed)?|shell(s|ed)|put(s)? (him |it )?down|grassed|fumbl\w+|misfield\w*|overthrow\w*)\b/,
  /\b(fail(s|ed)? to (hold|grab|take|catch|gather)|(can't|cannot|couldn't|could not|doesn't|unable to) (hold|grab|cling)|hold on to)\b/,
  /\b(keeper|slips?|fielder|gully|point|cover|mid-?o(n|ff)|bowler) (just |nearly |almost )?(miss(es|ed)?|can't|couldn't|fails?|failed)\b/,
  /\b(missed|half|big|tough|early) (chance|catch|stumping|opportunity)\b/,
  /\b(reprieve|let[- ]off|lifeline|survives?|survived|(another|second|extra) life|lucky escape|escapes?|no luck|out of luck)\b/,
  // officials, injuries, reviews
  /\b(appeal\w*|review\w*|drs|umpires?|third umpire|injur\w+|physio)\b/,
  // milestones and match state
  /\b(fifty|half-?century|century|hundred|hat-?trick|milestone|partnership|maiden|required rate|run rate|powerplay)\b/,
];

/** Each way of getting out, and the words that claim it. */
const KIND_WORDS: Record<string, RegExp> = {
  caught: /\b(caught|catch(es)?|holes? out|holed out|edged and taken)\b/,
  bowled: /\b(clean bowled|bowled him|bowled(?! by)|castled|timbers?|(shatters?|rattles?|hits?|into) the stumps)\b/,
  lbw: /\b(lbw|leg before|trapped|plumb)\b/,
  stumped: /\b(stumped|stumping)\b/,
  'run out': /\b(run out|short of (the|his) crease)\b/,
};
const OUT_WORDS = /\b(out|wicket|gone|got him|gets? (him|his man)|dismiss\w*|departs?|falls?|walks? back|strikes?|bails|has to go|breakthrough)\b/;

/** Words that claim a number of runs. */
const RUN_CLAIMS: [RegExp, number][] = [
  [/\b(singles?|one run|just one|quick one|for one)\b/, 1],
  [/\b(two runs|for two|a two|back for (two|the second)|couple( of runs)?|brace|a double|doubles?|pair of runs)\b/, 2],
  [/\b(three runs|for three|all three|a three|triple)\b/, 3],
];

/**
 * Guardrails for an AI line, checked against the ball itself:
 *  - no number that isn't in the ball's facts (no invented scores or milestones);
 *  - no event the ball doesn't contain (a "SIX" on a dot ball, "OUT" without a wicket...);
 *  - no chance, review or milestone the ball record can't know about (a dropped catch on a dot ball);
 *  - nobody named except the batter, the bowler and whoever is out;
 *  - the right number of runs (digits or words), a six called a six, and the right kind of dismissal.
 */
export function lineMatchesBall(line: string, b: Ball): boolean {
  const runs = new Set([b.runsBat, b.extras, b.runsBat + b.extras]);
  const allowed = new Set([b.over, b.ballInOver, ...runs].map(String));
  if ((wordsToDigits(line).match(/\d+/g) ?? []).some((n) => !allowed.has(n))) return false;
  const involved = [b.batter, b.bowler, b.dismissed ?? ''].join(' ').toLowerCase();
  if (playersIn(line).some((n) => !n.toLowerCase().split(' ').some((p) => involved.includes(p)))) return false;
  const l = line.toLowerCase().replace(/[‘’]/g, "'");
  if (INVENTED.some((re) => re.test(l))) return false;

  // Runs
  const saysSix = /\b(six|sixer|maximum)\b/.test(l);
  if (saysSix && b.runsBat !== 6) return false;
  if (/\b(four|fours)\b/.test(l) && b.runsBat !== 4) return false;
  if (/\b(boundary|fence|ropes?)\b/.test(l)) {
    if (b.runsBat !== 4 && b.runsBat !== 6) return false;
    if (b.runsBat === 6 && !saysSix) return false;
  }
  if (RUN_CLAIMS.some(([re, n]) => re.test(l) && !runs.has(n))) return false;
  if (/\b(dot|no runs?|scoreless)\b/.test(l) && b.runsBat + b.extras > 0) return false;
  // An edge that brings neither a run nor a wicket reads as a chance that went begging.
  if (/\b(edge[sd]?|edging|nick(s|ed)?|snicks?)\b/.test(l) && !b.wicket && b.runsBat + b.extras === 0) return false;

  // Wickets
  if (b.wicket) {
    const kinds = Object.keys(KIND_WORDS).filter((k) => KIND_WORDS[k].test(l));
    if (b.wicketKind && kinds.some((k) => k !== b.wicketKind)) return false;
    if (!kinds.length && !OUT_WORDS.test(l)) return false;
  } else if (/\b(out|wicket|dismissed|bowled him|clean bowled|castled|caught|lbw|stumped|run out)\b/.test(l)) return false;

  // Extras
  if (/\bwide\b/.test(l) && b.extraType !== 'wd') return false;
  if (/\bno[- ]ball\b/.test(l) && b.extraType !== 'nb') return false;
  if (/\bfree hit\b/.test(l) && b.extraType !== 'nb') return false;
  return true;
}

/** Should this ball get an AI line (vs. a template), given the policy and who's watching? */
export function wantsAi(b: Ball, watching: boolean): boolean {
  if (config.commentaryAi === 'off') return false;
  if (config.commentaryOnlyWhenWatched && !watching) return false;
  const notable = b.wicket || b.runsBat === 4 || b.runsBat === 6;
  // Stretch the day's budget: once 70% of it is gone, keep AI for the big moments,
  // so it never runs out completely before the daily reset.
  if (config.commentaryAi === 'all') return budgetLeft('background') > 0.3 || notable;
  return notable;
}

/**
 * One line per ball, from THIS ball's data only. Runs after the ball has
 * already been broadcast, so it never blocks the live feed. Uses the LLM when
 * the policy and budget allow; otherwise, or if the LLM is slow, fails, or
 * its line breaks a guardrail, a template line describes the same ball.
 */
/** Why balls got the line they got, since start (shown in GET /api/admin/stats). */
export const commentaryStats = {
  ai: 0,
  template: { notWatched: 0, policy: 0, rateLimited: 0, perMinuteCap: 0, busy: 0, llmFailed: 0, guardrail: 0 },
};
const fallbackFor = (b: Ball, why: keyof typeof commentaryStats.template) => {
  commentaryStats.template[why] += 1;
  return { text: templateCommentary(b), source: 'template' as const };
};

export async function generateCommentary(b: Ball, watching = true): Promise<{ text: string; source: CommentarySource }> {
  if (!wantsAi(b, watching)) return fallbackFor(b, watching ? 'policy' : 'notWatched');
  // A short provider pause (rate limit back-off) is worth waiting out: the ball is already live.
  let wait = llmWaitMs('background');
  if (wait > 0 && wait <= 2_000) { await new Promise((r) => setTimeout(r, wait)); wait = llmWaitMs('background'); }
  if (wait > 0) return fallbackFor(b, 'rateLimited');
  if (inFlight >= 3) return fallbackFor(b, 'busy');
  if (!budget.take()) return fallbackFor(b, 'perMinuteCap');
  inFlight++;
  try {
    const facts = {
      over: ballNumber(b), bowler: b.bowler, batter: b.batter, runsOffBat: b.runsBat,
      extras: b.extras, extraType: b.extraType, wicket: b.wicket, wicketKind: b.wicketKind, dismissed: b.dismissed, result: resultOf(b),
    };
    const ask = () => chat([
      { role: 'system', content: COMMENTARY_SYSTEM },
      ...COMMENTARY_EXAMPLES,
      { role: 'user', content: JSON.stringify({ ...facts, style: styleFor(b) }) },
    ], { maxTokens: 60, temperature: 0.7, purpose: 'background', timeoutMs: 3000 });
    const clean = (t: string) => t.split('\n')[0].replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 200);
    const started = Date.now();
    let out = await ask();
    // A line that breaks a guardrail gets one more try, if the first reply was quick.
    if (out && !lineMatchesBall(clean(out), b) && Date.now() - started < 1500 && budget.take()) out = (await ask()) ?? out;
    if (!out) return fallbackFor(b, llmWaitMs('background') > 0 ? 'rateLimited' : 'llmFailed');
    const line = clean(out);
    if (!line || !lineMatchesBall(line, b)) return fallbackFor(b, 'guardrail');
    commentaryStats.ai += 1;
    return { text: line, source: 'ai' };
  } finally {
    inFlight--;
  }
}

export function registerCommentaryHook() {
  onBallStored(async (b) => {
    // Fans on the WebSocket or on the polling fallback both count as watching.
    const { text, source } = await generateCommentary(b, clientCount(b.matchId) > 0 || recentHttpViewer(b.matchId));
    await setCommentary(b.matchId, b.seq, text, source);
  });
}
