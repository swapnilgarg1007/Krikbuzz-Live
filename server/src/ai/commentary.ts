import { rowToBall, type Ball } from '../cricket/types.js';
import { q } from '../db.js';
import { whyRejected } from './commentary-check.js';
import { withFact } from './commentary-facts.js';
import { echoes, proven, shape, unfamiliar } from './commentary-familiar.js';
import { EXAMPLE_FACTS, kindOf, linesLike, say, turn, VOICE } from './commentary-voice.js';
import { budgetLeft, chat, llmEnabled, llmWaitMs, RateBudget } from './llm.js';
import { clientCount, recentHttpViewer } from '../hub.js';
import { config } from '../config.js';
import { onBallStored, setCommentary } from '../services/balls.js';
import { peekMatch } from '../services/live.js';

/**
 * One line of commentary per ball, generated from THIS ball's data only.
 * It runs after the ball is already broadcast (never blocks the feed) and
 * arrives as a separate {type:"commentary", seq} message. If the LLM is slow,
 * rate-limited or down, a template line is used, so every ball gets one.
 */

const pick = <T>(xs: T[], seed: number) => xs[seed % xs.length];
const last = (name: string | null | undefined) => (name ?? '').split(' ').at(-1) || 'the batter';
const runsText = (n: number) => `${n} run${n === 1 ? '' : 's'}`;

/**
 * A line for the ball without the AI: one of those written in advance for its kind (commentary-voice.ts),
 * a different one each time. Several extras on one ball are rare and get a plain line that counts them.
 */
export function templateCommentary(b: Ball): string {
  const bat = last(b.batter), bowl = last(b.bowler), lines = written(b);
  if (lines.length) return lines[turn(b.seq, lines.length)];
  if (b.wicket) return `OUT! ${last(b.dismissed ?? b.batter)} is ${b.wicketKind ?? 'gone'}.`;
  if (b.extraType === 'wd') return `Wide from ${bowl}. ${b.extras} extra.`;
  if (b.extraType === 'nb') return b.runsBat ? `No-ball from ${bowl}, and ${bat} takes ${runsText(b.runsBat)} off it.` : `No-ball from ${bowl}. ${b.extras} extra.`;
  if (b.extraType) return `${b.extras} ${b.extraType === 'b' ? 'byes' : 'leg byes'} off ${bowl}.`;
  return `${runsText(b.runsBat)} to ${bat}.`;
}
/** The written lines that are true of this ball, with its names in them. None for something rare. */
function written(b: Ball): string[] {
  const rare = b.wicket ? !b.fielder && ['caught', 'stumped', 'run out'].includes(b.wicketKind ?? '') : b.extraType ? b.extras !== 1 || b.runsBat > 0 : ![0, 1, 2, 3, 4, 6].includes(b.runsBat);
  const names = { B: last(b.wicket ? b.dismissed ?? b.batter : b.batter), W: last(b.bowler), F: last(b.fielder ?? b.bowler) };
  return rare ? [] : (VOICE[kindOf(b)] ?? []).map((l) => say(l, names));
}

/** Voice and rules for the AI commentator. commentary-check.ts re-checks every line against the ball. */
const SYSTEM = `You are the TV commentator at a cricket match, calling ONE ball live in an excited Indian voice.
You are told the batter, the bowler and the result. That is all you know.
Write five different lines for this ball, each on its own row, each of 12 to 20 words: one or two short sentences. They are five ways to call the same ball: only one of them will be used.

Every line must say what "Result" says, and nothing that contradicts it. Describe the shot, the fielder or the reaction in a few plain words, but:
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
Start each line in a different way: with the shot, the batter, the bowler or a reaction. Use strong, simple verbs and plain cricket words.
Reply with the five rows only: no numbers in front, quotation marks, hashtags or emojis.`;

/**
 * The other way to ask: five good lines about a ball like this one, to be said again in the model's own words.
 * A small model writes a clumsy sentence as easily as a good one, but it is good at changing one.
 */
const SAY_AGAIN = `You are a TV cricket commentator. You are given one ball and five lines that fit it. Say each of the five again in your own way.
Keep the sentence and its length. Change two or three things in it: another shot, another place on the field, another verb, or another reaction. Never give a line back as it was.
- The result stays exactly the same. Use only the names you are given.
- Add no number, no other player, nothing about other balls, the score, the over or the match, and do not say what kind of ball it was.
- A cut goes to point or cover. A pull, a flick and a sweep go to the leg side. A drive goes to cover, mid-off, mid-on, long-off or long-on.
- If there is no run, a fielder or the bowler has the ball. If it is four or six, nobody runs. If he is not out, nobody catches it.
- Plain cricket words only.
Reply with the five new lines only, each on its own row.`;
const SHOWN = [
  `Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: 2 runs.
Bose drives it wide of long-off, and the fielder has to run, so they come back for two.
Lovely hands from Bose! He guides it between point and third man, and they hurry back for two.
Pulled away into the deep, the sweeper cuts it off, and Bose gets a couple.
Good call, good running! Bose pushes it wide of long-on, and they get two.
Bose flicks it fine, calls loudly for two, and both batters make it with ease.`,
  `Bose works it wide of deep mid-wicket, and the fielder has to go after it, so they come back for two.
Soft hands from Bose! He steers it between cover and point, and they race back for two.
Swept away into the deep, the sweeper gets there late, and Bose has a couple.
Good call, quick feet! Bose drives it wide of long-off, and they run two.
Bose clips it to deep square leg, shouts for two, and both batters get home easily.`,
];
/** Five written lines for this ball, with its names in them; others on every try. */
const linesFor = (b: Ball, attempt: number) => { const all = written(b); return all.length ? [0, 1, 2, 3, 4].map((i) => all[turn(b.seq * 5 + (attempt - 1) * 5 + i, all.length)]) : []; };
export const sayAgain = (b: Ball, attempt = 1): { role: 'system' | 'user' | 'assistant'; content: string }[] => [
  { role: 'system', content: SAY_AGAIN }, { role: 'user', content: SHOWN[0] }, { role: 'assistant', content: SHOWN[1] },
  { role: 'user', content: `${factsOf(b)}\n${[...new Set(linesFor(b, attempt))].join('\n')}` },
];

/** For a model whose own lines were no good: three written ones about this very ball. */
function models(b: Ball, attempt: number): string {
  const all = written(b);
  return all.length ? `These are right for this ball:\n${[1, 2, 3].map((i) => all[turn(b.seq + attempt * 3 + i, all.length)]).join('\n')}\nWrite five of your own for it, as plain as these, with another shot, place or reaction.` : 'Write five other lines for the same ball, in plainer words.';
}
const letters = (line: string) => line.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const factsOf = (b: Ball, who = { batter: b.batter, bowler: b.bowler }) => `Batter: ${who.batter}. Bowler: ${who.bowler}. Result: ${resultOf(b)}.`;

/** What the model is asked: the rules, lines written in advance for the same kind of ball, and this ball. */
export function promptFor(b: Ball): { role: 'system' | 'user' | 'assistant'; content: string }[] {
  // The written lines are about people nobody in the match is, so a name that is copied shows.
  const alike: Ball = { ...b, batter: EXAMPLE_FACTS.batter, bowler: EXAMPLE_FACTS.bowler, dismissed: b.wicket ? EXAMPLE_FACTS.batter : null, fielder: b.fielder && (b.fielder === b.bowler ? EXAMPLE_FACTS.bowler : EXAMPLE_FACTS.fielder) };
  return [
    { role: 'system', content: SYSTEM },
    ...linesLike(b).flatMap((lines) => [{ role: 'user' as const, content: factsOf(alike) }, { role: 'assistant' as const, content: lines.join('\n') }]),
    { role: 'user', content: factsOf(b) + avoidHint() },
  ];
}

/**
 * Words a small model leans on: of 224 lines read on the live site, 58 had the batters
 * "scamper". The ones in its last lines are named, so that it picks others.
 */
const OVERUSED: [stem: RegExp, word: string][] = [
  [/\bscamper/, 'scamper'], [/\bnudg/, 'nudge'], [/\btap(s|ped)?\b/, 'taps'], [/\bpush/, 'pushes'], [/\bcuts?\b/, 'cuts'], [/\bflick/, 'flicks'], [/\bslic/, 'slices'], [/\bpunch/, 'punches'],
  [/\bpull/, 'pulls'], [/\bdriv/, 'drives'], [/\bedg/, 'edges'], [/\bgent(le|ly)\b/, 'gentle'], [/\bsoft/, 'softly'], [/\bkeeps it tight\b/, 'keeps it tight'], [/\bholds? (firm|his)\b/, 'holds firm'], [/\bfinds? (no|nothing)\b/, 'finds no'], [/\bfinds the fielder\b/, 'finds the fielder'],
];
/** Phrases that sound like a machine when they come back at once. Verbs have synonyms (below); a line with one of these loses to one without. */
const TIRED = [/\bon offer\b/, /\bno (room|gaps?|space|way through|opening)\b|\bfinds? nothing\b|\bcan't find\b/, /\bkeeps? (it|things) tight\b|\btighten/, /\b(stands?|holds?|stays?) (firm|his ground|solid)\b/, /\bstraight (back )?to\b/, /\bwhat a (shot|strike|hit)\b/, /\bpure (power|class)\b/, /\bin the groove\b/, /\bsteady\b/, /\bfinds? the (gap|fence)\b/, /\bcontrolled\b/,
  /, and they\b/, /\bthere(['’]s| is| are)\b/]; // 53 of 121 running lines on 24 Dec ended in "..., and they ..."
/** Not wrong, but a commentator says it another way. */
const CLUMSY = [/\bto (the|his) (right|left)\b(?! of)/, /['’]s (\w+ )?(ball|delivery)\b/, /\bfor a dot\b/, /\bedge[sd]?\b.*\b(past|to|towards?|through) (the )?(deep |extra )?(covers?|point)\b/, /\b(nudges|taps|pushes) a (\w+ )?(nudge|tap|push)\b/, /\bfinds? (the|a) gaps?\b.*\bsix\b/, /\bstrolls? to get\b/, /\bbut finds nothing\b/, /\bsquares? it\b/, /\bscoots? and\b/, /\bto the square\b/, /\bcover region\b/, /\bholds? (his|the|a) line\b/, /\bcuts? it to the fielder\b/, /\braces it\b/, /\bpast the bowler\b.*\bsix\b/, /\bback, but the fielder\b/, /\bwell played back\b/, /\bruns? it to\b/, /\bsneaks? it to\b/, /\b(two|three) comes\b/, /\bball stays on\b/, /\bslash\w* .*\blong-o(n|ff)\b/, /\bhas no run\b/, /\boff the pitch\b/, /\bpast the leg side\b/, /\bbowls? it (fine|sharp)\b/, /, goes to\b/, /\bdash\w* it\b/, /\bmake their way\b/, /\bstands? firm\b.*\b(four|six|single|two|three)\b/, /\braces down the pitch\b/, /\bslices? it straight\b/, /\bthey make it[.!]/, /\bto the deep (leg|off) side\b/, /\bsafely four\b/];
/** "Rohan taps it to the leg side, and four runs for Desai!" reads as if they were two people. */
const asTwoPeople = (line: string, name: string) => { const [first, ...rest] = name.split(' '), last = rest.join(' '); return new RegExp(`\\b${first}\\b(?! ${last})`).test(line) && new RegExp(`(?<!\\b${first} )\\b${last}\\b`).test(line); };
/** How many such things a line has. It is shown only if there is nothing better. */
export const clumsy = (line: string, b: Ball) => CLUMSY.filter((re) => re.test(line.toLowerCase())).length + Number(new RegExp(`\\b${last(b.bowler)} (holds|stands) (his|firm)`).test(line))
  + Number(line.split(new RegExp(`\\b${last(b.batter)}\\b`)).length > 2) + [b.batter, b.bowler, b.wicket && b.fielder].filter((n) => n && asTwoPeople(line, n)).length;
/** How much a line sounds like the last few: its tired phrases, and then its overused words. */
function worn(line: string): number {
  const l = line.toLowerCase();
  return 3 * TIRED.filter((re) => re.test(l) && recent.slice(0, 3).some((x) => re.test(x))).length + OVERUSED.filter(([stem]) => stem.test(l) && recent.some((x) => stem.test(x))).length;
}
const REMEMBERED = 6;
let recent: string[] = [];
let recentShape: string[][] = []; // how the last lines were put together
export const forgetLines = () => { recent = []; recentShape = []; };
const remember = (line: string, b: Ball) => { recent = [line.toLowerCase(), ...recent].slice(0, REMEMBERED); recentShape = [shape(line, b), ...recentShape].slice(0, REMEMBERED + 2); };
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
    out = order.map(swap).find((l) => !whyRejected(l, b) && unfamiliar(l, b) <= unfamiliar(out, b)) ?? out;
  }
  return out;
}
/** "to the cover" is "to cover", but only where the place ends the phrase ("to the cover boundary" is right). */
const THE_PLACE = /\b(to|past|through|towards?|over|at|behind|near|into) the ((?:(?:deep|short|backward|extra) )?(?:cover-point|point|cover|mid-?o(?:n|ff)|mid-?wicket|long-?o(?:n|ff)|third man|(?:fine|square) leg|gully|slip))(?=[,.!?;:]|$| (?:and|for|as|but|with|to)\b)/gi;
/**
 * Three slips the model makes again and again, put right before the line is checked. They cost no
 * second request, and the line says the same: of 2,431 lines on the live site, 57 had "the point"
 * or "the cover", 7 "no runs for" the bowler, and 5 the batters going "to the other end for two".
 * Of 284 more on 24 Dec, 17 "defends, but no run", as if a defended ball should have brought one.
 */
export function tidy(line: string, b: Ball): string {
  let out = line.replace(THE_PLACE, (_, to: string, place: string) => (/^(through|into)$/i.test(to) && /^(extra )?cover$/i.test(place) ? `${to} the covers` : `${to} ${place}`))
    .replace(/\b(whips?|takes?|knocks?) off the stumps\b/g, '$1 off the bails').replace(/\btakes a direct hit\b/g, 'gets a direct hit').replace(/\boffside\b/g, 'off side').replace(/\b(long|mid) (on|off)\b/g, '$1-$2').replace(/\bdown to (?=(?:deep |extra |backward )?(?:cover|point|square leg|mid-?wicket)\b)/g, 'to ');
  if (b.runsBat === 2) out = out.replace(/\bto the other end\b(?! (?:and|then) )/gi, 'there and back'); // one run takes them to the other end, two bring them back
  if (b.runsBat === 1) out = out.replace(/\bback for (?=one\b|(?:a|the) single\b)/g, 'across for ');
  if (b.runsBat > 0 && b.runsBat < 4) out = out.replace(/\bthey glide\b/g, 'they jog').replace(/\b(trot|jog|walk|stroll|run)(s?) off for\b/g, '$1$2 across for').replace(/\bglides for (?=an?\b|one\b|two\b|three\b)/g, 'jogs for ').replace(/\bmake it to (?=(?:one|two|three)\b)/g, 'run ').replace(/\b((?:dash|scamper|race|hurry|jog|trot|hustle|rush|sprint)(?:e?s)?) (?=(?:two|three)\b(?! runs))/g, '$1 for ').replace(/\b((?:jog|trot|dash|scamper|run|race|hurry|rush|stroll|sprint|hustle|scoot)(?:e?s)?) to (?:the )?(one|two|three)\b(?=[.,!]|$)/g, '$1 for $2').replace(/, but ((?:it|that|there)(?:['’]s| is))\b(?! (?:only|just))/g, ', and $1');
  if (b.runsBat === 4) out = out.replace(/(,? and) (runs|races|speeds|rolls|rushes) (?=(?:away )?(?:(?:to|into|towards) the (?:boundary|fence|ropes?)|for four)\b)/g, '$1 it $2 '); // the ball does, not the batter
  if (b.runsBat + b.extras === 0) {
    out = out.replace(/\bfielder takes it\b/g, 'fielder stops it').replace(/\bno runs? (?:(?:for|to) the (?:bowler|fielder)|on the dot)\b/g, 'no run').replace(/,? but (?:there (?:is|are) )?no runs?\b(?: comes?| taken| scored)?/g, b.seq % 2 ? ', no run' : ', and there is no run').replace(/\band there is a dot\b/g, 'and that is a dot');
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

/** The rows of a reply, without the numbers, dashes and quotation marks some models put around them. */
export const rowsOf = (reply: string) => reply.split('\n')
  .map((t) => t.trim().replace(/^(?:(?:line|row|option)\s*)?\d+\s*[.):-]\s*|^[-*•]\s+/i, '').replace(/^["'“”\s]+|["'“”\s]+$/g, '').slice(0, 240))
  .filter(Boolean).slice(0, 6);

/** A line that is true of the ball. `odd`: 0 if every sentence is put together like an approved one, else 1 and one more for each group of words that no approved line has. `dull`: how flat it is, and how much it repeats. */
interface Candidate { line: string; odd: number; dull: number }
/** A line that is odder than this is not shown. Of 277 lines on the live site, 96 in 100 were good without an unknown group of words, 84 with one and 78 with two. */
const NATURAL = 1;
/** "Kumar defends, no run" is true and natural, and a feed full of it is dull. A wicket, a four or a six deserves a whole sentence. */
function dullness(line: string, b: Ball): number {
  const words = line.split(' ').length, enough = b.wicket || b.runsBat >= 4 ? 14 : 12;
  return 4 * clumsy(line, b) + worn(line) + 6 * echoes(line, b, recentShape) + Math.max(0, enough - words);
}
const best = (xs: Candidate[]) => [...xs].sort((x, y) => x.odd - y.odd || x.dull - y.dull)[0] as Candidate | undefined;

/**
 * One line per ball, from THIS ball's data only. Runs after the ball has already been
 * broadcast, so it never blocks the live feed.
 *
 * The model writes five lines at once. Those that say anything the ball can't confirm are
 * thrown out (commentary-check.ts); of the rest, the one that reads most like approved
 * commentary (commentary-familiar.ts), and then says the most and repeats the last few lines the least, is
 * shown. If none of the five is good, it is asked for five more, twice (three times for a wicket, a
 * four or a six), as long as that takes no more than a few seconds. One of the lines written in advance is used when the policy or the budget doesn't
 * allow a call, or the model is slow, fails, or wrote nothing usable.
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
    const again = written(b).length > 0 && !(b.matchId !== 'demo' && b.seq % 2 === 1); // both ways side by side in the lab
    let messages = again ? sayAgain(b) : promptFor(b);
    const found: Candidate[] = [], started = Date.now(), big = b.wicket || b.runsBat >= 4, way = again ? 'again' : 'own';
    const ours = new Set(written(b).map(letters));
    for (let attempt = 1; ; attempt++) {
      const reply = await chat(messages, { maxTokens: 260, temperature: 0.8, purpose: 'background', timeoutMs: 3500 });
      if (!reply && !found.length) return fallbackFor(b, llmWaitMs('background') > 0 ? 'rateLimited' : 'llmFailed');
      const refused = new Set<string>();
      for (const row of rowsOf(reply ?? '')) {
        if (ours.has(letters(row))) { note(b, row, `${way}: copied`); continue; } // it copied a written line: that is not the model's
        const line = tidy(row, b), why = whyRejected(line, b);
        if (why) { refused.add(why); turnedDown(b, line, why); note(b, line, `${way}: ${why}`); continue; }
        const odd = proven(line, b) ? 0 : 1 + unfamiliar(line, b);
        found.push({ line, odd, dull: dullness(line, b) });
        note(b, line, `${way}: ${odd ? `odd ${odd - 1}` : 'proven'}`);
      }
      const top = best(found);
      if ((top && top.odd === 0) || attempt === (big ? 4 : 3) || !reply || Date.now() - started > 2500 || !budget.take()) {
        if (!top || top.odd > NATURAL) { if (top) turnedDown(b, top.line, 'it does not sound like commentary'); return fallbackFor(b, 'rejected'); }
        const text = vary(top.line, b);
        commentaryStats.ai += 1;
        remember(text, b);
        return { text, source: 'ai' };
      }
      if (again) messages = sayAgain(b, attempt + 1);
      else messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `${refused.size ? `Not allowed: ${[...refused].slice(0, 3).join('; ')}. ` : ''}${models(b, attempt)} ${factsOf(b)}` });
    }
  } finally {
    inFlight--;
  }
}

/** Keeps the last lines that were not shown, for the admin panel and the log. */
function turnedDown(b: Ball, line: string, why: string) {
  console.warn(`[commentary] turned down (${why}), ${resultOf(b)}: ${line}`);
  commentaryStats.rejectedLines = [{ result: resultOf(b), line, why }, ...commentaryStats.rejectedLines].slice(0, 20);
}

/** Every line the model wrote lately, and what became of it, for whoever judges them (GET /api/admin/commentary, checks/commentary.mjs). */
export const tried: { n: number; ball: string; line: string; verdict: string }[] = [];
let triedSoFar = 0;
const shorthand = (b: Ball) => [b.ballInOver, b.wicket ? `${b.wicketKind?.replace(' ', '-')}${b.fielder ? ` ${b.fielder}` : ''}` : b.extraType ? `${b.extraType}${b.extraType === 'nb' && b.runsBat ? `+${b.runsBat}` : b.extras > 1 ? b.extras : ''}` : b.runsBat, b.dismissed ?? b.batter, b.bowler].join(' | ');
function note(b: Ball, line: string, verdict: string) {
  tried.push({ n: ++triedSoFar, ball: shorthand(b), line, verdict });
  if (tried.length > 2000) tried.splice(0, 500);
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
    if (source === 'ai') await setCommentary(matchId, b.seq, complete(text, b), source);
    else if (llmWaitMs('background') > 0) return;
  }
}

/** The call, and one fact about the match as it stood after the ball (commentary-facts.ts). */
export function complete(line: string, b: Ball): string {
  const m = peekMatch(b.matchId);
  return m ? withFact(line, b, m, m.balls) : line;
}

/** For a ball the AI has no line for: one written in advance, with its fact. */
export const writtenLine = (b: Ball) => complete(templateCommentary(b), b);

export function registerCommentaryHook() {
  const quiet = new Set<string>(); // matches nobody was watching at their last ball
  onBallStored(async (b) => {
    const watching = isWatched(b.matchId);
    if (!watching) quiet.add(b.matchId);
    else if (quiet.delete(b.matchId) && config.commentaryAi === 'all' && llmEnabled()) freshenRecent(b.matchId, b.seq).catch((e) => console.warn('[commentary] refresh failed', e.message));
    const { text, source } = await generateCommentary(b, watching);
    await setCommentary(b.matchId, b.seq, complete(text, b), source);
  });
}
