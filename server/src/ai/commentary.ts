import type { Ball } from '../cricket/types.js';
import { chat, llmAvailable, RateBudget } from './llm.js';
import { clientCount } from '../hub.js';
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

const budget = new RateBudget(config.commentaryPerMinute);
let inFlight = 0;

export type CommentarySource = 'ai' | 'template';

/**
 * Guardrails for an AI line, checked against the ball itself:
 *  - no number that isn't in the ball's facts (no invented scores or milestones);
 *  - no event the ball doesn't contain (a "SIX" on a dot ball, "OUT" without a wicket...).
 */
export function lineMatchesBall(line: string, b: Ball): boolean {
  const allowed = new Set([b.over, b.ballInOver, b.runsBat, b.extras, b.runsBat + b.extras].map(String));
  if ((line.match(/\d+/g) ?? []).some((n) => !allowed.has(n))) return false;
  const l = line.toLowerCase();
  if (/\b(six|sixer|maximum)\b/.test(l) && b.runsBat !== 6) return false;
  if (/\b(four|boundary)\b/.test(l) && b.runsBat !== 4 && b.runsBat !== 6) return false;
  if (/\b(out|wicket|dismissed|bowled him|caught|lbw|stumped|run out)\b/.test(l) && !b.wicket) return false;
  if (/\bwide\b/.test(l) && b.extraType !== 'wd') return false;
  if (/\bno[- ]ball\b/.test(l) && b.extraType !== 'nb') return false;
  return true;
}

/** Should this ball get an AI line (vs. a template), given the policy and who's watching? */
export function wantsAi(b: Ball, watching: boolean): boolean {
  if (config.commentaryAi === 'off') return false;
  if (config.commentaryOnlyWhenWatched && !watching) return false;
  if (config.commentaryAi === 'all') return true;
  return b.wicket || b.runsBat === 4 || b.runsBat === 6;
}

/**
 * One line per ball, from THIS ball's data only. Runs after the ball has
 * already been broadcast, so it never blocks the live feed. Uses the LLM when
 * the policy and budget allow; otherwise, or if the LLM is slow, fails, or
 * its line breaks a guardrail, a template line describes the same ball.
 */
export async function generateCommentary(b: Ball, watching = true): Promise<{ text: string; source: CommentarySource }> {
  const fallback = { text: templateCommentary(b), source: 'template' as const };
  if (!wantsAi(b, watching) || !llmAvailable('background') || inFlight >= 3 || !budget.take()) return fallback;
  inFlight++;
  try {
    const facts = {
      over: `${b.over}.${b.ballInOver}`, bowler: b.bowler, batter: b.batter, runsOffBat: b.runsBat,
      extras: b.extras, extraType: b.extraType, wicket: b.wicket, wicketKind: b.wicketKind, dismissed: b.dismissed,
    };
    const out = await chat([
      { role: 'system', content: 'You are a lively cricket commentator. Write ONE short line (max 20 words) describing this single delivery. Use ONLY the facts given. Do not mention scores, totals, milestones, or any number not in the facts. Do not describe anything that did not happen on this ball. No hashtags or emojis. Reply with the line only.' },
      { role: 'user', content: JSON.stringify(facts) },
    ], { maxTokens: 60, temperature: 0.8, purpose: 'background', timeoutMs: 3000 });
    if (!out) return fallback;
    const line = out.split('\n')[0].replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 200);
    if (!line || !lineMatchesBall(line, b)) return fallback;
    return { text: line, source: 'ai' };
  } finally {
    inFlight--;
  }
}

export function registerCommentaryHook() {
  onBallStored(async (b) => {
    const { text, source } = await generateCommentary(b, clientCount(b.matchId) > 0);
    await setCommentary(b.matchId, b.seq, text, source);
  });
}
