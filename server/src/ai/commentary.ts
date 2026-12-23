import { rowToBall, type Ball } from '../cricket/types.js';
import { q } from '../db.js';
import { whyRejected } from './commentary-check.js';
import { budgetLeft, chat, llmEnabled, llmWaitMs, RateBudget } from './llm.js';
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
const last = (name: string | null | undefined) => (name ?? '').split(' ').at(-1) || 'the batter';
const runsText = (n: number) => `${n} run${n === 1 ? '' : 's'}`;

/** A plain line for the ball, from its own facts only. Used when the AI has nothing to offer. */
export function templateCommentary(b: Ball): string {
  const s = b.seq, bat = last(b.batter), bowl = last(b.bowler);
  if (b.wicket) {
    const out = last(b.dismissed ?? b.batter), f = b.fielder && b.fielder !== b.bowler ? last(b.fielder) : null;
    switch (b.wicketKind) {
      case 'run out': return `OUT! ${out} is run out${f ? ` by ${f}` : ''}, short of the crease.`;
      case 'caught': return f ? pick([`OUT! ${out} is caught by ${f}. ${bowl} strikes!`, `Gone! ${f} takes the catch and ${out} has to go.`], s) : `OUT! ${out} is caught, and ${bowl} strikes!`;
      case 'stumped': return `OUT! ${out} is stumped${f ? ` by ${f}` : ''} off ${bowl}.`;
      case 'bowled': return pick([`OUT! ${bowl} hits the stumps, ${out} is bowled.`, `Bowled! ${bowl} gets through ${out}.`], s);
      case 'lbw': return `OUT! ${out} is trapped lbw by ${bowl}.`;
      default: return `OUT! ${out} is ${b.wicketKind ?? 'gone'}.`;
    }
  }
  if (b.extraType === 'wd') return `Wide from ${bowl}. ${b.extras} extra.`;
  if (b.extraType === 'nb') return b.runsBat ? `No-ball from ${bowl}, and ${bat} takes ${runsText(b.runsBat)} off it.` : `No-ball from ${bowl}. ${b.extras} extra.`;
  if (b.extraType === 'b' || b.extraType === 'lb') return `${b.extras} ${b.extraType === 'b' ? 'bye' : 'leg bye'}${b.extras === 1 ? '' : 's'} off ${bowl}.`;
  switch (b.runsBat) {
    case 0: return pick([`Dot ball. ${bowl} gives ${bat} nothing.`, `${bowl} to ${bat}, no run.`, `${bat} can't get it away. No run.`], s);
    case 1: return pick([`${bat} works it away for a single.`, `${bat} takes a quick single off ${bowl}.`, `One run, ${bat} gets to the other end.`], s);
    case 2: return pick([`${bat} finds the gap and they come back for two.`, `A couple of runs for ${bat} off ${bowl}.`], s);
    case 3: return `${bat} finds the gap and they run three.`;
    case 4: return pick([`FOUR! ${bat} finds the boundary off ${bowl}.`, `FOUR! ${bat} beats the field.`, `FOUR! ${bat} puts ${bowl} away.`], s);
    case 6: return pick([`SIX! ${bat} sends ${bowl} over the ropes!`, `SIX! ${bat} clears the ropes off ${bowl}.`, `SIX! That is a big hit from ${bat}.`], s);
    default: return `${runsText(b.runsBat)} to ${bat}.`;
  }
}

/** Voice and rules for the AI commentator. commentary-check.ts re-checks every line against the ball. */
const SYSTEM = `You are the TV commentator at a cricket match, calling ONE ball live in an excited Indian voice.
You are told the batter, the bowler and the result. That is all you know.
Write one line of 6 to 18 words.

The line must say what "Result" says, and nothing that contradicts it. You may describe the shot or the reaction in a few words, but:
- Do not say what kind of ball it was: no yorker, bouncer, full toss, spin, swing, line, length, too short, too full or slower ball.
- Do not talk about any other ball, the over, the innings or a spell: no "another", "again", "still", "finally", "first", "back-to-back", "off the mark".
- Do not mention the score, totals, milestones, partnerships, the chase, umpires, reviews, appeals, injuries, throws or dropped catches.
- If the batter is not out, nobody caught it: the ball does not go to the keeper and no fielder holds it.
- On a dot ball there is no edge, and the ball does not get past a fielder. Do not say the batter misses it or is beaten: you only know that there was no run.
- A four or a six reaches the boundary, so nobody runs: no scampering, no "they come back for four".
- On a wide nobody runs, and the batter does not hit it. On a bye the bat does not touch the ball. Byes and leg byes are not the batter's runs.
- Two or three runs are never hit straight to a fielder.
- Cuts go to point or cover. Pulls, flicks and sweeps go to the leg side.
- Only the batter takes runs, never the bowler or a fielder. Write "one run" or "a single", never "one runs".
- Use only the names you are given. Do not name the teams.
- A six is called a six, never just a boundary.
Start with the shot, the batter, the bowler or a reaction, and vary it. Use strong, simple verbs.
Reply with the line only: no quotation marks, hashtags or emojis.`;

/** Few-shot examples, so the voice is set by demonstration rather than adjectives. */
export const EXAMPLES: [facts: string, line: string][] = [
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: dot ball, no run. Style: tension.', 'Bose pushes at it and finds the fielder, Qureshi gives him nothing.'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: SIX. Style: celebration.', 'Oh, that is massive! Bose launches Qureshi high into the stands for six!'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: 1 run. Style: understated.', 'Tucked away into the gap, and Bose jogs through for a single.'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: 2 runs. Style: vivid.', 'Clipped through mid-wicket! Good running from Bose, and they hustle back for two.'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: dot ball, no run. Style: praise for the bowler.', 'Well bowled, Qureshi! Bose plays it straight back and gets nothing for it.'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: 1 run. Style: punchy.', 'Bose drives it down to long-on, and they stroll across for one.'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: WICKET, Nikhil Bose is out lbw. Style: shock.', 'Trapped in front! Bose is struck on the pad, and Qureshi has his man, lbw!'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: FOUR. Style: punchy.', 'Cracked through the covers! Bose leaves the fielders standing, that is four!'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: WICKET, Nikhil Bose is out caught by Imran Rahman. Style: drama.', 'Up in the air, and Rahman takes it! Bose has to go, Qureshi strikes!'],
  ['Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: wide, 1 run extra. Style: wry.', 'Way too wide from Qureshi, and that is a free gift to the batting side.'],
];

/** A tone hint that fits the event, varied by ball so consecutive lines don't sound alike. */
function styleFor(b: Ball): string {
  if (b.wicket) return pick(['drama', 'shock', 'celebration for the bowler'], b.seq);
  if (b.runsBat === 6 || b.runsBat === 4) return pick(['celebration', 'vivid', 'punchy'], b.seq);
  if (b.extraType) return pick(['wry', 'understated'], b.seq);
  if (b.runsBat === 0) return pick(['tension', 'understated', 'praise for the bowler'], b.seq);
  return pick(['punchy', 'understated', 'vivid'], b.seq);
}

/** What examples to send: those of the same kind of ball, and enough others to set the voice. All ten would double the size of every request. */
export function examplesFor(b: Ball): [facts: string, line: string][] {
  const kind = b.wicket ? /WICKET/ : b.extraType && b.extraType !== 'nb' ? /wide/ : b.runsBat === 6 ? /SIX/ : b.runsBat === 4 ? /FOUR/ : b.runsBat ? /\d runs?\./ : /dot ball/;
  const same = EXAMPLES.filter(([f]) => kind.test(f)), rest = EXAMPLES.filter(([f]) => !kind.test(f));
  const from = b.seq % rest.length;
  return [...[...rest.slice(from), ...rest.slice(0, from)].slice(0, Math.max(2, 5 - same.length)), ...same]; // the closest ones last, next to the question
}

/**
 * Words a small model leans on: of 224 lines read on the live site, 58 had the batters
 * "scamper". The ones in its last lines are named, so that it picks others.
 */
const OVERUSED: [stem: RegExp, word: string][] = [
  [/\bscamper/, 'scamper'], [/\bnudg/, 'nudge'], [/\btap(s|ped)?\b/, 'taps'], [/\bpush/, 'pushes'], [/\bcuts?\b/, 'cuts'], [/\bflick/, 'flicks'], [/\bslic/, 'slices'], [/\bpunch/, 'punches'],
  [/\bpull/, 'pulls'], [/\bdriv/, 'drives'], [/\bedg/, 'edges'], [/\bgent(le|ly)\b/, 'gentle'], [/\bsoft/, 'softly'], [/\bkeeps it tight\b/, 'keeps it tight'], [/\bholds? (firm|his)\b/, 'holds firm'], [/\bfinds? (no|nothing)\b/, 'finds no'], [/\bfinds the fielder\b/, 'finds the fielder'],
];
/** Phrases that sound like a machine when they come back at once. Verbs have synonyms (below); for these the model is asked for another line, once. */
const TIRED = [/\bon offer\b/, /\bno (room|gaps?|space|way through|opening)\b|\bfinds? nothing\b|\bcan't find\b/, /\bkeeps? (it|things) tight\b|\btighten/, /\b(stands?|holds?|stays?) (firm|his ground|solid)\b/, /\bstraight (back )?to\b/, /\bwhat a (shot|strike|hit)\b/, /\bpure (power|class)\b/, /\bin the groove\b/, /\bsteady\b/, /\bfinds? the (gap|fence)\b/, /\bcontrolled\b/];
const tired = (line: string) => TIRED.some((re) => re.test(line.toLowerCase()) && recent.slice(0, 3).some((l) => re.test(l)));
const REMEMBERED = 6;
let recent: string[] = [];
export const forgetLines = () => { recent = []; };
const remember = (line: string) => { recent = [line.toLowerCase(), ...recent].slice(0, REMEMBERED); };
export function avoidHint(): string {
  const used = OVERUSED.filter(([stem]) => recent.some((l) => stem.test(l))).map(([, w]) => w).slice(0, 7);
  return used.length ? ` Do not use these words: ${used.join(', ')}.` : '';
}

/**
 * It often uses them anyway. These have a plain synonym that says the same about the ball,
 * so when one comes back within a few lines, another word is put in its place. Nothing else
 * in the line changes, and it is only done if the line still passes every check.
 */
const SAME_MEANING: [stem: RegExp, word: RegExp, others: string[]][] = [
  [/\bscamper/, /\bscamper(?=s?\b (a|one|two|three)\b)/i, ['steal', 'take', 'run']], // "scamper a single"
  [/\bscamper/, /\bscamper(?=s?\b(?! (a|one|two|three)\b))/i, ['run', 'jog', 'trot', 'hurry', 'race', 'dash']],
  [/\bnudg/, /\bnudge(?=s\b (it|this|that|one)\b)/i, ['push', 'work', 'steer', 'guide', 'place']],
  [/\btap(s|ped)?\b/, /\btap(?=s\b (it|this|that|one)\b)/i, ['push', 'play', 'place', 'work', 'roll']],
];
/** "They calmly hurry" and "they trot for a quick one" contradict themselves. */
const UNHURRIED = /\b(calm|eas(y|ily)|gentl[ey]|stead(y|ily)|comfortabl[ey]|relaxed|leisurely|casual(ly)?|simple)/, HURRIED = /\b(quick|swift|hard|sharp|brisk|rapid|furious|frantic)/;
const suits = (line: string, verb: string) => !(/^(hurry|race|dash)$/.test(verb) && UNHURRIED.test(line)) && !(/^(jog|trot)$/.test(verb) && HURRIED.test(line));
const plural = (verb: string) => (/(sh|ch|s|x)$/.test(verb) ? `${verb}es` : /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : `${verb}s`);
export function vary(line: string, b: Ball): string {
  let out = line;
  for (const [stem, word, others] of SAME_MEANING) {
    const m = word.exec(out);
    if (!m || !recent.some((l) => stem.test(l))) continue;
    const s = out[m.index + m[0].length] === 's';
    // the one that was used longest ago, or not at all; the ball picks between equals
    const from = b.seq % others.length, order = [...others.slice(from), ...others.slice(0, from)].filter((v) => !uses(out.toLowerCase(), v) && suits(out.toLowerCase(), v)).sort((x, y) => lastUsed(y) - lastUsed(x));
    const swap = (v: string) => out.slice(0, m.index) + (s ? plural(v) : v) + out.slice(m.index + m[0].length + (s ? 1 : 0));
    out = order.map(swap).find((l) => !whyRejected(l, b)) ?? out;
  }
  return out;
}
/** "to the cover" is "to cover", but only where the place ends the phrase ("to the cover boundary" is right). */
const THE_PLACE = /\b(to|past|through|towards?|over|at|behind|near|into) the ((?:(?:deep|short|backward|extra) )?(?:point|cover|mid-?o(?:n|ff)|mid-?wicket|long-?o(?:n|ff)|third man|(?:fine|square) leg|gully|slip))(?=[,.!?;:]|$| (?:and|for|as|but|with|to)\b)/gi;
/**
 * Three slips the model makes again and again, put right before the line is checked. They cost no
 * second request, and the line says the same: of 2,431 lines on the live site, 57 had "the point"
 * or "the cover", 7 "no runs for" the bowler, and 5 the batters going "to the other end for two".
 */
export function tidy(line: string, b: Ball): string {
  let out = line.replace(THE_PLACE, (_, to: string, place: string) => (/^(through|into)$/i.test(to) && /^(extra )?cover$/i.test(place) ? `${to} the covers` : `${to} ${place}`));
  if (b.runsBat === 2) out = out.replace(/\bto the other end\b(?! (?:and|then) )/gi, 'there and back'); // one run takes them to the other end, two bring them back
  if (b.runsBat + b.extras === 0) {
    const batter = b.batter.split(' '), bowler = b.bowler.split(' ').filter((n) => !batter.includes(n));
    if (bowler.length) out = out.replace(new RegExp(`\\b(no runs?) (?:for|to) (?=(?:${bowler.join('|')})\\b(?!['’]s))`, 'gi'), '$1 off ');
  }
  return out;
}

/** How many lines ago a verb was used. */
const lastUsed = (v: string) => { const i = recent.findIndex((l) => uses(l, v)); return i < 0 ? REMEMBERED : i; };
const uses = (line: string, verb: string) => new RegExp(`\\b(${verb}|${plural(verb)})\\b`).test(line);

const budget = new RateBudget(config.commentaryPerMinute);
let inFlight = 0;

export type CommentarySource = 'ai' | 'template';

/** The ball's outcome in plain words, so the model doesn't have to work it out from the fields. */
export function resultOf(b: Ball): string {
  if (b.wicket) {
    const by = b.wicketKind === 'caught' && b.fielder === b.bowler ? ' and bowled' : b.fielder && b.wicketKind !== 'bowled' && b.wicketKind !== 'lbw' ? ` by ${b.fielder}` : '';
    return `WICKET, ${b.dismissed ?? b.batter} is out ${b.wicketKind ?? ''}`.trim() + by;
  }
  if (b.extraType === 'wd') return `wide, ${runsText(b.extras)} extra`;
  if (b.extraType === 'nb') return `no-ball${b.runsBat ? `, ${runsText(b.runsBat)} off the bat` : ''}`;
  if (b.extraType) return `${runsText(b.extras)}, ${b.extraType === 'b' ? 'byes' : 'leg byes'}, not off the bat`;
  return b.runsBat === 6 ? 'SIX' : b.runsBat === 4 ? 'FOUR' : b.runsBat ? runsText(b.runsBat) : 'dot ball, no run';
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

/** Why balls got the line they got, since start (shown in GET /api/admin/stats). */
export const commentaryStats = {
  ai: 0,
  template: { notWatched: 0, policy: 0, rateLimited: 0, perMinuteCap: 0, busy: 0, llmFailed: 0, rejected: 0 },
  /** The last AI lines that were turned down, and why. */
  rejectedLines: [] as { result: string; line: string; why: string }[],
};
const fallbackFor = (b: Ball, why: keyof typeof commentaryStats.template) => {
  commentaryStats.template[why] += 1;
  return { text: templateCommentary(b), source: 'template' as const };
};

const clean = (t: string) => t.trim().split('\n')[0].replace(/^["'“”\s]+|["'“”\s]+$/g, '').slice(0, 240);

/**
 * One line per ball, from THIS ball's data only. Runs after the ball has already been
 * broadcast, so it never blocks the live feed. Uses the LLM when the policy and budget
 * allow; otherwise, or if the LLM is slow, fails, or its lines keep breaking a rule, a
 * template line describes the same ball.
 */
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
    const facts = `Batter: ${b.batter}. Bowler: ${b.bowler}. Result: ${resultOf(b)}. Style: ${styleFor(b)}.${avoidHint()}`;
    const messages = [
      { role: 'system' as const, content: SYSTEM },
      ...examplesFor(b).flatMap(([q, a]) => [{ role: 'user' as const, content: q }, { role: 'assistant' as const, content: a }]),
      { role: 'user' as const, content: facts },
    ];
    const started = Date.now();
    const use = (line: string) => { const text = vary(line, b); commentaryStats.ai += 1; remember(text); return { text, source: 'ai' as const }; };
    let spare: string | null = null; // true, but it sounds like one of the last lines
    for (let attempt = 1; ; attempt++) {
      const out = await chat(messages, { maxTokens: 60, temperature: 0.7, purpose: 'background', timeoutMs: 3000 });
      if (!out) return spare ? use(spare) : fallbackFor(b, llmWaitMs('background') > 0 ? 'rateLimited' : 'llmFailed');
      const line = tidy(clean(out), b), why = whyRejected(line, b);
      if (spare !== null) return use(why ? spare : line);
      if (!why) {
        if (!tired(line) || Date.now() - started > 1200 || !budget.take()) return use(line);
        spare = line;
        messages.push({ role: 'assistant', content: line }, { role: 'user', content: `True, but you said nearly the same a moment ago. Put it in other words: ${facts}` });
        continue;
      }
      console.warn(`[commentary] turned down (${why}), ${resultOf(b)}: ${line}`);
      commentaryStats.rejectedLines = [{ result: resultOf(b), line, why }, ...commentaryStats.rejectedLines].slice(0, 20);
      // Up to two more tries, told what was wrong, while the replies are quick.
      if (attempt === 3 || Date.now() - started > 1500 || !budget.take()) return fallbackFor(b, 'rejected');
      messages.push({ role: 'assistant', content: line }, { role: 'user', content: `Not allowed: ${why}. Write a different line for the same ball: ${facts}` });
    }
  } finally {
    inFlight--;
  }
}

/** Fans on the WebSocket or on the polling fallback both count as watching. */
const isWatched = (matchId: string) => clientCount(matchId) > 0 || recentHttpViewer(matchId);

/**
 * Balls bowled while nobody watched have template lines. When a fan arrives, the last
 * couple of overs get their AI line, so the feed they open isn't a wall of templates.
 */
async function freshenRecent(matchId: string, before: number, howMany = 12) {
  const { rows } = await q("SELECT * FROM balls WHERE match_id = $1 AND seq < $2::bigint AND seq >= $2::bigint - $3::int AND commentary_source = 'template' ORDER BY seq DESC", [matchId, before, howMany]);
  for (const b of rows.map(rowToBall)) {
    const { text, source } = await generateCommentary(b);
    if (source === 'ai') await setCommentary(matchId, b.seq, text, source);
    else if (llmWaitMs('background') > 0) return;
  }
}

export function registerCommentaryHook() {
  const quiet = new Set<string>(); // matches nobody was watching at their last ball
  onBallStored(async (b) => {
    const watching = isWatched(b.matchId);
    if (!watching) quiet.add(b.matchId);
    else if (quiet.delete(b.matchId) && config.commentaryAi === 'all' && llmEnabled()) freshenRecent(b.matchId, b.seq).catch((e) => console.warn('[commentary] refresh failed', e.message));
    const { text, source } = await generateCommentary(b, watching);
    await setCommentary(b.matchId, b.seq, text, source);
  });
}
