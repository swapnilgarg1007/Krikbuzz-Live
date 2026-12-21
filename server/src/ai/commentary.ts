import type { Ball } from '../cricket/types.js';
import { chat, RateBudget } from './llm.js';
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

export async function generateCommentary(b: Ball): Promise<string> {
  const fallback = templateCommentary(b);
  if (inFlight >= 3 || !budget.take()) return fallback;
  inFlight++;
  try {
    const facts = {
      over: `${b.over}.${b.ballInOver}`, bowler: b.bowler, batter: b.batter, runsOffBat: b.runsBat,
      extras: b.extras, extraType: b.extraType, wicket: b.wicket, wicketKind: b.wicketKind, dismissed: b.dismissed,
    };
    const out = await chat([
      { role: 'system', content: 'You are a lively cricket commentator. Write ONE short line (max 20 words) describing this delivery. Use ONLY the facts given. Do not mention scores, totals, milestones, or any number not in the facts. No hashtags or emojis.' },
      { role: 'user', content: JSON.stringify(facts) },
    ], { maxTokens: 60, temperature: 0.8 });
    if (!out) return fallback;
    const line = out.split('\n')[0].replace(/^["']|["']$/g, '').slice(0, 200);
    // Guardrail: reject any line containing a number that isn't in the ball facts.
    const allowed = new Set([b.over, b.ballInOver, b.runsBat, b.extras].map(String));
    const nums = line.match(/\d+/g) ?? [];
    if (nums.some((n) => !allowed.has(n))) return fallback;
    return line;
  } finally {
    inFlight--;
  }
}

export function registerCommentaryHook() {
  onBallStored(async (b) => {
    const text = await generateCommentary(b);
    await setCommentary(b.matchId, b.seq, text);
  });
}
