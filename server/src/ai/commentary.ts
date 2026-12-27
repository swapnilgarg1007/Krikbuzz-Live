import type { Ball } from '../cricket/types.js';
import { whyRejected } from './commentary-check.js';
import { withFact } from './commentary-facts.js';
import { echoes, OWN_LINES, proven, shape, wordsApart } from './commentary-familiar.js';
import { kindOf, say, turn, VOICE, type Kind } from './commentary-voice.js';
import { budgetLeft, chat, llmEnabled, llmWaitMs, RateBudget } from './llm.js';
import { clientCount, recentHttpViewer } from '../hub.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { thrifty } from '../services/traffic.js';
import { onBallStored, setCommentary } from '../services/balls.js';
import { peekMatch } from '../services/live.js';

/**
 * One line of commentary per ball, generated from THIS ball's data only.
 * It runs after the ball is already broadcast (never blocks the feed) and
 * arrives as a separate {type:"commentary", seq} message. If the LLM is slow,
 * rate-limited or down, a template line is used, so every ball gets one.
 */

const last = (name: string | null | undefined) => (name ?? '').split(' ').at(-1) || 'the batter';
const runsText = (n: number) => `${n} run${n === 1 ? '' : 's'}`;

/**
 * A line for the ball without the AI: one of those written in advance for its kind (commentary-voice.ts),
 * a different one each time. What comes up once in a match or less has a few plain lines of its own.
 */
export function templateCommentary(b: Ball): string {
  const lines = written(b),
    from = lines.length ? lines : rarely(b);
  return from[turn(b.seq, from.length)];
}
const COUNTED = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
/** Runs with a wicket, more than one extra, runs off a no-ball. */
function rarely(b: Ball): string[] {
  const bat = last(b.batter),
    bowl = last(b.bowler),
    n = COUNTED[b.extras] ?? String(b.extras);
  if (b.wicket) {
    const out = last(b.dismissed ?? b.batter),
      by = b.fielder ? ` by ${last(b.fielder)}` : '',
      how = `${b.wicketKind ?? 'out'}${by}`;
    if (b.extraType === 'nb') return [`No-ball from ${bowl}, and a wicket as well! ${out} is ${how}!`];
    if (b.extraType === 'wd') return [`It is a wide, but ${out} is out of his crease, and he is ${how}!`];
    if (b.runsBat)
      return [
        `They run ${COUNTED[b.runsBat]} and go back, but ${out} does not make it! He is ${how}!`,
        `${b.runsBat === 1 ? 'One run is' : 'The runs are'} safe, but they go for too much, and ${out} is ${how}!`,
        `They get ${COUNTED[b.runsBat]}, look for more, and that is trouble! ${out} is ${how}!`,
      ];
    return [`OUT! ${out} is ${how}.`];
  }
  if (b.extraType === 'wd')
    return b.extras === 5
      ? [
          `Wide from ${bowl}, and it runs all the way to the rope! Five wides.`,
          `Way down the leg side from ${bowl}, and nobody can stop it! Five wides.`,
        ]
      : [`Wide from ${bowl}, and they run as well: ${n} extras.`];
  if (b.extraType === 'nb' && b.runsBat)
    return b.runsBat >= 4
      ? [
          `No-ball from ${bowl}, and ${bat} hits it for ${COUNTED[b.runsBat]} as well!`,
          `${bowl} has overstepped, and ${bat} hits the no-ball for ${COUNTED[b.runsBat]}!`,
        ]
      : [
          `No-ball! ${bowl} has overstepped, and ${bat} takes ${runsText(b.runsBat)} off it as well.`,
          `${bowl} oversteps, and they run ${COUNTED[b.runsBat]} off the no-ball.`,
        ];
  if (b.extraType === 'b')
    return b.extras === 4
      ? [`It beats everybody and runs away to the rope! Four byes.`, `${bat} misses, so does the keeper, and that is four byes!`]
      : [`Past the bat and past the keeper, and they run ${n} byes.`];
  if (b.extraType === 'lb')
    return b.extras === 4
      ? [`Off the pad, and all the way to the rope! Four leg byes.`, `It hits ${bat} on the pad and races away: four leg byes!`]
      : [`Off the pad of ${bat}, and they run ${n} leg byes.`];
  return [`${runsText(b.runsBat)} to ${bat}.`];
}
/** The lines from a list that are true of this ball, with its names in them. None for something rare. */
function fitting(b: Ball, from: Partial<Record<Kind, string[]>>): string[] {
  const rare = b.wicket
    ? b.runsBat + b.extras > 0 || (!b.fielder && ['caught', 'stumped', 'run out'].includes(b.wicketKind ?? ''))
    : b.extraType
      ? b.extras !== 1 || b.runsBat > 0
      : ![0, 1, 2, 3, 4, 6].includes(b.runsBat);
  const names = { B: last(b.wicket ? (b.dismissed ?? b.batter) : b.batter), W: last(b.bowler), F: last(b.fielder ?? b.bowler) };
  return rare ? [] : (from[kindOf(b)] ?? []).map((l) => say(l, names));
}
/** Written in advance, for when the AI has nothing. */
const written = (b: Ball) => fitting(b, VOICE);

/**
 * What the model is asked: here is the ball, and here are seven good lines that fit it; say each again in your
 * own way. They are lines it wrote itself on other days, picked by reading them (data/commentary-lines.txt). Left to itself, a small model writes a clumsy sentence as easily as a good one: on 25 Dec, of the
 * lines it made up on its own at this length, 2 in 100 were put together like approved ones. It is good at
 * changing a line. commentary-check.ts then compares every line with the ball, whatever it was told here.
 */
const instructions = (
  how: string,
) => `You are a TV cricket commentator. You are given one ball and seven lines that fit it. ${how} Never give a line back exactly as it was.
- The result stays exactly the same. Use only the names you are given.
- Add no number, no other player, nothing about other balls, the score, the over or the match, and do not say what kind of ball it was.
- A cut goes to point or cover. A pull, a flick and a sweep go to the leg side. A drive goes to cover, mid-off, mid-on, long-off or long-on.
- If there is no run, a fielder or the bowler has the ball. If it is four or six, nobody runs. If he is not out, nobody catches it.
- Plain cricket words only.
Reply with the seven new lines only, each on its own row.`;
const SAY_AGAIN = instructions(`Say each of the seven again in your own way.
Keep its length, and change two or three things in it: another shot, another place on the field, another verb for the running, or another way to begin.`);
/** For the second request and later ones, when none of the first seven lines was good enough. */
const KEEP_CLOSE = instructions(`Say each of the seven again with one or two words changed.
Change only the shot, the place on the field, the verb for the running, or a word like "great", "quick" or "happy". Every other word stays exactly as it is.`);
const SHOWN = [
  `Batter: Nikhil Bose. Bowler: Farhan Qureshi. Result: 2 runs.
Bose drives it wide of long-off, and the fielder has to run, so they come back for two.
Lovely hands from Bose! He guides it between point and third man, and they hurry back for two.
Pulled away into the deep, the sweeper cuts it off, and Bose gets a couple.
Good call, good running! Bose pushes it wide of long-on, and they get two.
Bose flicks it fine, calls loudly for two, and both batters make it with ease.
Bose lofts it high over the infield, and they have run two before the fielder can stop it.
Into the gap at deep mid-wicket, and Bose hurries back for two.`,
  `Bose works it wide of deep mid-wicket, the fielder has some running to do, and they come back for two.
Soft hands from Bose! He steers it between cover and point, and they race back for a couple.
Swept away into the deep, the fielder gets round to it, and Bose has two.
Quick between the wickets! Bose drives it wide of long-off, and they get two.
Bose clips it past square leg, shouts for two, and both batters get there with ease.
Up over the infield from Bose, and they are back for two before the fielder gets to it.
There is a gap at deep cover, Bose finds it, and they run back for two.`,
];
/** Seven lines for this ball, with its names in them; others on every try. For what is rare there are few, so the written ones join in. */
const linesFor = (b: Ball, attempt: number) => {
  const own = fitting(b, OWN_LINES),
    all = own.length < 40 ? [...own, ...written(b)] : own;
  return [...new Set(Array.from({ length: Math.min(7, all.length) }, (_, i) => all[turn(b.seq * 7 + (attempt - 1) * 7 + i, all.length)]))];
};
export const promptFor = (b: Ball, attempt = 1, memory = now): { role: 'system' | 'user' | 'assistant'; content: string }[] => [
  { role: 'system', content: attempt === 1 ? SAY_AGAIN : KEEP_CLOSE },
  { role: 'user', content: SHOWN[0] },
  { role: 'assistant', content: SHOWN[1] },
  { role: 'user', content: `${factsOf(b)}\n${linesFor(b, attempt).join('\n')}${attempt === 1 ? avoidHint(memory) : ''}` },
];

const letters = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
const factsOf = (b: Ball) => `Batter: ${b.batter}. Bowler: ${b.bowler}. Result: ${resultOf(b)}.`;

/**
 * Words a small model leans on: of 224 lines read on the live site, 58 had the batters
 * "scamper". The ones in its last lines are named, so that it picks others.
 */
const OVERUSED: [stem: RegExp, word: string][] = [
  [/\bguid/, 'guides'],
  [/\bscamper/, 'scamper'],
  [/\bnudg/, 'nudge'],
  [/\btap(s|ped)?\b/, 'taps'],
  [/\bpush/, 'pushes'],
  [/\bcuts?\b/, 'cuts'],
  [/\bflick/, 'flicks'],
  [/\bslic/, 'slices'],
  [/\bpunch/, 'punches'],
  [/\bpull/, 'pulls'],
  [/\bdriv/, 'drives'],
  [/\bstroll/, 'strolls'],
  [/\btrot/, 'trots'],
  [/\bambl/, 'ambles'],
  [/\bedg/, 'edges'],
  [/\bgent(le|ly)\b/, 'gentle'],
  [/\bsoft/, 'softly'],
  [/\bkeeps it tight\b/, 'keeps it tight'],
  [/\bholds? (firm|his)\b/, 'holds firm'],
  [/\bfinds? (no|nothing)\b/, 'finds no'],
  [/\bfinds the fielder\b/, 'finds the fielder'],
];
/** Phrases that sound like a machine when they come back at once. Verbs have synonyms (below); a line with one of these loses to one without. */
const TIRED = [
  /\bon offer\b/,
  /\bno (room|gaps?|space|way through|opening)\b|\bfinds? nothing\b|\bcan't find\b/,
  /\bkeeps? (it|things) tight\b|\btighten/,
  /\b(stands?|holds?|stays?) (firm|his ground|solid)\b/,
  /\bstraight (back )?to\b/,
  /\bwhat a (shot|strike|hit)\b/,
  /\bpure (power|class)\b/,
  /\bin the groove\b/,
  /\bsteady\b/,
  /\bfinds? the (gap|fence)\b/,
  /\bcontrolled\b/,
  /, and they\b/,
  /\bthere(['’]s| is| are)\b/,
]; // 53 of 121 running lines on 24 Dec ended in "..., and they ..."
/** Not wrong, but a commentator says it another way, so such a line isn't shown. */
const CLUMSY = [
  /\bto (the|his) (right|left)\b(?! of)/,
  /['’]s (\w+ )?(ball|delivery)\b/,
  /\bfor a dot\b/,
  /\bedge[sd]?\b.*\b(past|to|towards?|through) (the )?(deep |extra )?(covers?|point)\b/,
  /\b(nudges|taps|pushes|flicks|cuts|drives) a (\w+ )?(nudge|tap|push|flick|cut|drive|sweep)\b/,
  /\bfinds? (the|a) gaps?\b.*\bsix\b/,
  /\bstrolls? to get\b/,
  /\bbut finds nothing\b/,
  /\bsquares? it\b/,
  /\bscoots? and\b/,
  /\bto the square\b/,
  /\bcover region\b/,
  /\bholds? (his|the|a) line\b/,
  /\bcuts? it to the fielder\b/,
  /\braces it\b/,
  /\bback, but the fielder\b/,
  /\bwell played back\b/,
  /\bruns? it to\b/,
  /\bsneaks? it to\b/,
  /\b(two|three) comes\b/,
  /\bball stays on\b/,
  /\bslash\w* .*\blong-o(n|ff)\b/,
  /\bhas no run\b/,
  /\boff the pitch\b/,
  /\bpast the leg side\b/,
  /\bbowls? it (fine|sharp)\b/,
  /, goes to\b/,
  /\bdash\w* it\b/,
  /\bmake their way\b/,
  /\bstands? firm\b.*\b(four|six|single|two|three)\b/,
  /\braces down the pitch\b/,
  /\bslices? it straight\b/,
  /(?<!\bfor (?:one|two|three), (?:and )?)\bthey make it[.!]/,
  /\bto the deep (leg|off) side\b/,
  /\bsafely four\b/,
  // 25 Dec: slips of English in lines that were said again
  /\bfour from (the )?start\b/,
  /\braces? to four\b/,
  /\bfour (is|are) (made|there|on)\b/,
  /\bfour on the\b/,
  /\bfour runs,? all along the (boundary|fence)\b/,
  /\bboundary four\b/,
  /\bfour to the (boundary|fence)\b/,
  /\b(leg|point|cover|mid-?o(n|ff)|long-?o(n|ff)|man|fielder|mid-?wicket)\b[^.,!]{0,24} (stands|holds|remains|stays) firm\b/,
  /\b(remains?|stays) (stationary|grounded|still)\b/,
  /\bfor no run\b/,
  /\bno-score\b/,
  /\b(long-?o(n|ff)|mid-?o(n|ff)|cover|point|(square|fine) leg|third man|mid-?wicket), who\b/,
  /\bbetween (mid-on|long-on|mid-wicket) and (deep |extra )?(cover|point)\b/,
  /\bpast (the |deep )*(sweeper|third man)\b.*\b(one|single)\b/,
  /\bpast the fielder at third man\b/,
  /, \w+ly, (and|but)\b/,
  /\b(crowd|fans) cheers? for (a|the)\b/,
  /\bpast [\w -]+, and by then they\b/,
  /\bon his knee\b/,
  /^sliding\b/,
  /\b(hoists?|skies) (it|this|that) past\b/,
  /\bpulled\b.*\bhooks\b/,
  /\bfaces it\b/,
  /\bon the bounce\b/,
  /\brocks it\b/,
  /\bshifts (it|forward|for|his)\b/,
  /\b(fielder|man)( at [\w -]+?)? stays put\b/,
  /\bdeep leg\b(?! side)/,
  /\bon the walk\b/,
  /\bnot an? (?!good|great|fine)\w+ effort\b/,
  /\btight (block|defence|drive|shot|push|stroke)\b/,
  /^bowled \w+ly\b/,
  /\blets it alone\b/,
  /\bpulls it (softly|gently)\b/,
  /\bdenies the run\b.*\bno run\b/,
  /^(?!.*\btime (to|for)\b.*\btime to\b).*\band time to\b/,
  /\b(?!smart|good|clever|great|brilliant|excellent|superb|lovely)\w+ cricket from\b/,
];
/** "Rohan taps it to the leg side, and four runs for Desai!" reads as if they were two people. */
const asTwoPeople = (line: string, name: string) => {
  const [first, ...rest] = name.split(' '),
    last = rest.join(' ');
  return new RegExp(`\\b${first}\\b(?! ${last})`).test(line) && new RegExp(`(?<!\\b${first} )\\b${last}\\b`).test(line);
};
/** How many such things a line has. */
export const clumsy = (line: string, b: Ball) =>
  CLUMSY.filter((re) => re.test(line.toLowerCase())).length +
  Number(new RegExp(`\\b${last(b.bowler)} (holds|stands) (his ground|firm)`).test(line)) +
  Number(!b.wicket && /\bgrabs (it|the ball)\b/i.test(line)) +
  Number(line.split(/[.!?] /).some((s) => s.split(new RegExp(`\\b${last(b.batter)}\\b`)).length > 2)) +
  [b.batter, b.bowler, b.wicket && b.fielder].filter((n) => n && asTwoPeople(line, n)).length;
/** How much a line sounds like the last few: its tired phrases, and then its overused words. */
function worn(line: string, m: Memory): number {
  const l = line.toLowerCase();
  return (
    3 * TIRED.filter((re) => re.test(l) && m.recent.slice(0, 3).some((x) => re.test(x))).length +
    OVERUSED.filter(([stem]) => stem.test(l) && m.recent.some((x) => stem.test(x))).length
  );
}
const REMEMBERED = 6;
/** What the last lines said, so that the next one says it in another way. */
interface Memory {
  recent: string[];
  /** How they were put together. */
  shapes: string[][];
  /** How many of them in a row have begun with the batter's name. */
  named: number;
}
const nothing = (): Memory => ({ recent: [], shapes: [], named: 0 });
/** The lines of the live balls, and those written afterwards for older ones: they stand in different places of the feed. */
let now = nothing(),
  older = nothing();
export const forgetLines = () => {
  now = nothing();
  older = nothing();
};
const remember = (line: string, b: Ball, m: Memory) => {
  m.recent = [line.toLowerCase(), ...m.recent].slice(0, REMEMBERED);
  m.shapes = [shape(line, b), ...m.shapes].slice(0, REMEMBERED + 2);
  m.named = line.startsWith(last(b.batter)) ? m.named + 1 : 0;
};
export function avoidHint(m = now): string {
  const used = OVERUSED.filter(([stem]) => m.recent.some((l) => stem.test(l)))
    .map(([, w]) => w)
    .slice(0, 9);
  return used.length ? `\nDo not use these words: ${used.join(', ')}.` : '';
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
  [/\bguid/, /\bguide(?=s\b (it|this|that|one)\b)/i, ['steer', 'place', 'work', 'push', 'play']],
  [/\bstroll/, /\bstroll(?=s?\b (across|through|to the other end)\b)/i, ['jog', 'trot', 'walk', 'amble']],
  [/\btrot/, /\btrot(?=s?\b (across|through|to the other end)\b)/i, ['jog', 'stroll', 'run', 'amble']],
  [/\bambl/, /\bamble(?=s?\b (across|through|to the other end)\b)/i, ['jog', 'stroll', 'trot', 'walk']],
];
/** "They calmly hurry" and "they trot for a quick one" contradict themselves. */
const UNHURRIED = /\b(calm|eas(y|ily)|gentl[ey]|stead(y|ily)|comfortabl[ey]|relaxed|leisurely|casual(ly)?|simple)/,
  HURRIED = /\b(quick|swift|hard|sharp|brisk|rapid|furious|frantic)/;
const suits = (line: string, verb: string) =>
  !(/^(hurry|race|dash)$/.test(verb) && UNHURRIED.test(line)) && !(/^(jog|trot)$/.test(verb) && HURRIED.test(line));
const plural = (verb: string) =>
  /(sh|ch|s|x)$/.test(verb) ? `${verb}es` : /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : `${verb}s`;
export function vary(line: string, b: Ball, memory = now): string {
  let out = line;
  for (const [stem, word, others] of SAME_MEANING) {
    const m = word.exec(out);
    if (!m || !memory.recent.some((l) => stem.test(l))) continue;
    const s = out[m.index + m[0].length] === 's';
    // the one that was used longest ago, or not at all; the ball picks between equals
    const from = b.seq % others.length,
      order = [...others.slice(from), ...others.slice(0, from)]
        .filter((v) => !uses(out.toLowerCase(), v) && suits(out.toLowerCase(), v))
        .sort((x, y) => lastUsed(y, memory) - lastUsed(x, memory));
    const swap = (v: string) => out.slice(0, m.index) + (s ? plural(v) : v) + out.slice(m.index + m[0].length + (s ? 1 : 0));
    out = order.map(swap).find((l) => !whyRejected(l, b) && proven(l, b)) ?? out;
  }
  return out;
}
/**
 * Seven lines in ten began with the batter's name, once eighteen in a row. After two of those a
 * third is turned round: "Iyer guides it past cover, and they..." is also "Guided past cover by
 * Iyer, and they...". Only plain sentences of that kind, and only if every check still passes.
 */
const DONE: Record<string, string> = {
  angles: 'angled',
  chips: 'chipped',
  clips: 'clipped',
  cuts: 'cut',
  dabs: 'dabbed',
  drives: 'driven',
  edges: 'edged',
  flicks: 'flicked',
  glides: 'glided',
  guides: 'guided',
  hammers: 'hammered',
  hooks: 'hooked',
  lifts: 'lifted',
  lofts: 'lofted',
  nudges: 'nudged',
  places: 'placed',
  plays: 'played',
  powers: 'powered',
  pulls: 'pulled',
  punches: 'punched',
  pushes: 'pushed',
  rolls: 'rolled',
  sends: 'sent',
  slashes: 'slashed',
  slices: 'sliced',
  smashes: 'smashed',
  steers: 'steered',
  sweeps: 'swept',
  taps: 'tapped',
  turns: 'turned',
  works: 'worked',
};
const PLACE = String.raw`(?:\w+ly |hard |high |back |straight )?(?:past|to|towards|wide of|through|into|between|over|down)\b[\w' -]*`;
export function turnRound(line: string, b: Ball): string {
  const name = last(b.batter),
    m = new RegExp(`^${name} (\\w+) it (${PLACE}), (and|but) ((?:they|it|there|he|his partner|the|nobody|no one)\\b.*)$`).exec(line);
  if (b.wicket || !m || !DONE[m[1]] || /\b(man|fielder|with)\b/.test(m[2])) return line; // "past the man at cover by Iyer" can be misread
  const other = `${DONE[m[1]][0].toUpperCase()}${DONE[m[1]].slice(1)} ${m[2]} by ${name}, ${m[3]} ${m[4]}`;
  return whyRejected(other, b) ? line : other;
}
/** "to the cover" is "to cover", but only where the place ends the phrase ("to the cover boundary" is right). */
const THE_PLACE =
  /\b(to|past|through|towards?|over|at|behind|near|into) the ((?:(?:deep|short|backward|extra) )?(?:cover-point|point|cover|mid-?o(?:n|ff)|mid-?wicket|long-?o(?:n|ff)|third man|(?:fine|square) leg|gully|slip))(?=[,.!?;:]|$| (?:and|for|as|but|with|to)\b)/gi;
/** The page knows the players by their last names, so a line with "Aravind" alone says "Kumar". */
function lastName(line: string, b: Ball): string {
  const people = [b.batter, b.bowler, b.wicket ? b.fielder : null].filter((n): n is string => Boolean(n));
  return people.reduce((out, name) => {
    const first = name.split(' ')[0];
    return first === last(name) || new RegExp(`\\b${last(name)}\\b`).test(out) || people.some((n) => last(n) === first)
      ? out
      : out.replace(new RegExp(`\\b${first}\\b`, 'g'), last(name));
  }, line);
}
/** "Mehta taps it past square leg, and Mehta strolls across": the second time he is "he". Only where nobody else is in the line. */
function nameOnce(line: string, b: Ball): string {
  const [first, ...rest] = b.batter.split(' '),
    last = rest.join(' ') || first,
    others = [b.bowler, b.wicket ? b.fielder : null].flatMap((n) => (n ?? '').split(' ')).filter(Boolean);
  if (b.wicket || others.some((n) => line.includes(n))) return line;
  let seen = 0;
  return line.replace(new RegExp(`(?:\\b${first} )?\\b${last}\\b`, 'g'), (name, at: number) => {
    const verb = /^ (?:\w+ly )?([a-z]+)\b/.exec(line.slice(at + name.length))?.[1] ?? '';
    return !seen++ || !/^(will|can|has|is|\w+s)$/.test(verb) ? name : /[.!?] $/.test(line.slice(0, at)) ? 'He' : 'he';
  });
}
/** "He steered it between them, and they race back": the rest of the line is in the present. */
const PAST: Record<string, string> = {
  steered: 'steers',
  guided: 'guides',
  pushed: 'pushes',
  worked: 'works',
  nudged: 'nudges',
  flicked: 'flicks',
  clipped: 'clips',
  tapped: 'taps',
  placed: 'places',
  punched: 'punches',
  pulled: 'pulls',
  lofted: 'lofts',
  chipped: 'chips',
  played: 'plays',
  rolled: 'rolls',
  lifted: 'lifts',
  turned: 'turns',
  tucked: 'tucks',
  slid: 'slides',
  slashed: 'slashes',
  sliced: 'slices',
  swept: 'sweeps',
  drove: 'drives',
  launched: 'launches',
  smashed: 'smashes',
  knocked: 'knocks',
  eased: 'eases',
  dabbed: 'dabs',
};
/**
 * Three slips the model makes again and again, put right before the line is checked. They cost no
 * second request, and the line says the same: of 2,431 lines on the live site, 57 had "the point"
 * or "the cover", 7 "no runs for" the bowler, and 5 the batters going "to the other end for two".
 * Of 284 more on 24 Dec, 17 "defends, but no run", as if a defended ball should have brought one.
 */
export function tidy(line: string, b: Ball): string {
  let out = line
    .replace(THE_PLACE, (_, to: string, place: string) =>
      /^(through|into)$/i.test(to) && /^(extra )?cover$/i.test(place) ? `${to} the covers` : `${to} ${place}`,
    )
    .replace(/ {2,}/g, ' ')
    .replace(/\bdeep (over|into|past) deep\b/g, '$1 deep')
    .replace(/\ba free run\b/g, 'an extra run') // "free" is a hit, not a run
    .replace(/\b(whips?|takes?|knocks?) off the stumps\b/g, '$1 off the bails')
    .replace(/\btakes a direct hit\b/g, 'gets a direct hit')
    .replace(/\boffside\b/g, 'off side')
    .replace(/\b(to|through|into|towards|down) (leg|off) side\b/g, '$1 the $2 side')
    .replace(/\b(to|through|into) covers\b/g, '$1 the covers')
    .replace(/\bpast covers\b/g, 'past cover')
    .replace(/\b(to|into) deep(?=[,.!])/g, '$1 the deep')
    .replace(/\b(?:at|in) (?:the )?deep (leg|off) side\b/g, 'in the deep on the $1 side')
    .replace(/\bdown the covers\b/g, 'through the covers')
    .replace(/\bat deep(?=[,.!])/g, 'in the deep')
    .replace(/\b(long|mid) (on|off)\b/g, '$1-$2')
    .replace(/\bdown to (?=(?:deep |extra |backward )?(?:cover|point|square leg|mid-?wicket)\b)/g, 'to ');
  out = out.replace(
    new RegExp(`\\b(He|${last(b.batter)}) (${Object.keys(PAST).join('|')}) (?=(?:it|that|hard)\\b)`, 'g'),
    (_, who: string, verb: string) => `${who} ${PAST[verb]} `,
  );
  out = nameOnce(lastName(out, b), b)
    .replace(/\bfor (four|six)[.!] (?:Four|Six)!$/, 'for $1!')
    .replace(
      /\bit (?=(?:square leg|fine leg|mid-wicket|third man|cover|point|mid-o(?:n|ff)) (?:runs|goes|comes|sprints|races|scrambles) )/g,
      'it, ',
    );
  if (b.runsBat === 2) out = out.replace(/\bto the other end\b(?! (?:and|then) )/gi, 'there and back'); // one run takes them to the other end, two bring them back
  if (b.runsBat === 1)
    out = out
      .replace(/\bback for (?=one\b|(?:a|the) single\b)/g, 'across for ')
      .replace(/\b(jogs|walks|strolls|trots|runs) back, (?=one run\b)/g, '$1 across, ');
  if (b.runsBat > 0 && b.runsBat < 4)
    out = out
      .replace(/\bthey (glide|shuffle)\b/g, 'they jog')
      .replace(/\b(trot|jog|walk|stroll|run)(s?) off for\b/g, '$1$2 across for')
      .replace(/\bglides for (?=an?\b|one\b|two\b|three\b)/g, 'jogs for ')
      .replace(/\bmake it to (?=(?:one|two|three)\b)/g, 'run ')
      .replace(/\b((?:dash|scamper|race|hurry|jog|trot|hustle|rush|sprint)(?:e?s)?) (?=(?:two|three)\b(?! runs))/g, '$1 for ')
      .replace(
        /\b((?:jog|trot|dash|scamper|run|race|hurry|rush|stroll|sprint|hustle|scoot)(?:e?s)?) to (?:the )?(one|two|three)\b(?=[.,!]|$)/g,
        '$1 for $2',
      )
      .replace(/, but ((?:it|that|there)(?:['’]s| is))\b(?! (?:only|just))/g, ', and $1');
  if (b.runsBat > 0 && b.runsBat < 4)
    out = out.replace(/\bpast (?=(?:the )?(?:(?:man|fielder) (?:at|on) )?(?:the )?(?:deep [a-z]|long-o(?:n|ff)\b))/g, 'wide of '); // past the man in the deep it would be four
  if (b.runsBat > 0 && b.runsBat < 4) out = out.replace(/\bpast (?=(?:fine leg|third man)\b)/g, 'towards '); // nobody is behind them but the rope
  if (b.runsBat === 6)
    out = out.replace(
      /\b(?:past|through) (?=(?:the )?(?:man at |fielder at )?(?:deep |extra |the )*(?:covers?|point|mid-?o(?:n|ff)|long-?o(?:n|ff)|mid-?wicket|square leg|fine leg|third man|leg side|rope|boundary|fence|fielders?|infield|bowler)\b)/g,
      'over ',
    ); // it does not go past anybody
  if (b.runsBat === 4)
    out = out.replace(
      /(,? and) (runs|races|speeds|rolls|rushes) (?=(?:away )?(?:(?:to|into|towards) the (?:boundary|fence|ropes?)|for four)\b)/g,
      '$1 it $2 ',
    ); // the ball does, not the batter
  if (b.runsBat + b.extras === 0) {
    out = out
      .replace(/\bfielder takes it\b/g, 'fielder stops it')
      .replace(/\band no runs?\b(?: (?:is |are |was )?(?:comes?|taken|scored|made))?/g, 'and there is no run')
      .replace(/\bno runs? (?:(?:for|to) the (?:bowler|fielder)|on the dot)\b/g, 'no run')
      .replace(
        /,? but (?:there(?: is| are|['’]s) )?no runs?\b(?: (?:is |are |was )?(?:comes?|taken|scored|made))?/g,
        b.seq % 2 ? '. No run' : ', and there is no run',
      )
      .replace(/, no runs?(?=[.!]?$)/, '. No run') // two sentences, not one with a comma in it
      .replace(/\band there is a dot\b/g, 'and that is a dot');
    const batter = b.batter.split(' '),
      bowler = b.bowler.split(' ').filter((n) => !batter.includes(n));
    if (bowler.length) out = out.replace(new RegExp(`\\b(no runs?) (?:for|to) (?=(?:${bowler.join('|')})\\b(?!['’]s))`, 'gi'), '$1 off ');
  }
  return out;
}

/** How many lines ago a verb was used. */
const lastUsed = (v: string, m: Memory) => {
  const i = m.recent.findIndex((l) => uses(l, v));
  return i < 0 ? REMEMBERED : i;
};
const uses = (line: string, verb: string) => new RegExp(`\\b(${verb}|${plural(verb)})\\b`).test(line);

const budget = new RateBudget(config.commentaryPerMinute);
let inFlight = 0;
/** Anybody can bowl test matches with the public admin login. The demo's fans come first: half of the calls are kept for them. */
const isDemo = (b: Ball) => b.matchId === 'demo';
const HALF = config.commentaryPerMinute / 2;
const mayCall = (b: Ball, late = false) => budget.take(isDemo(b) && !late ? 0 : HALF);

export type CommentarySource = 'ai' | 'template';

/** The ball's outcome in plain words, so the model doesn't have to work it out from the fields. */
export function resultOf(b: Ball): string {
  if (b.wicket) {
    const by =
      b.wicketKind === 'caught' && b.fielder === b.bowler
        ? ' and bowled'
        : b.fielder && b.wicketKind !== 'bowled' && b.wicketKind !== 'lbw'
          ? ` by ${b.fielder}`
          : '';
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
  if (!isDemo(b) && budgetLeft('background') < 0.5) return false;
  // The month's traffic is running out (services/traffic.ts): a line for every ball is more than all fans together are sent.
  const tight = thrifty();
  if (tight) return tight === 'yes' && notable;
  // Stretch the day's budget: once 85% of commentary's share is gone, keep AI for the big moments,
  // so it never runs out completely before the daily reset.
  if (config.commentaryAi === 'all') return budgetLeft('background') > 0.15 || notable;
  return notable;
}

/** Why the live match's balls got the line they got, since start. Test matches, which get fewer AI lines, aren't counted. */
export const commentaryStats = {
  ai: 0,
  template: { notWatched: 0, policy: 0, rateLimited: 0, perMinuteCap: 0, busy: 0, llmFailed: 0, rejected: 0 },
  /** The last AI lines that were turned down, and why. */
  rejectedLines: [] as { result: string; line: string; why: string }[],
};
const fallbackFor = (b: Ball, why: keyof typeof commentaryStats.template, late = false) => {
  if (isDemo(b) && !late) commentaryStats.template[why] += 1;
  return { text: templateCommentary(b), source: 'template' as const };
};

/** The rows of a reply, without the numbers, dashes and quotation marks some models put around them. */
export const rowsOf = (reply: string) =>
  reply
    .split('\n')
    .map((t) =>
      t
        .trim()
        .replace(/^(?:(?:line|row|option)\s*)?\d+\s*[.):-]\s*|^[-*•]\s+/i, '')
        .replace(/^["'“”\s]+|["'“”\s]+$/g, '')
        .replace(/[‘’]/g, "'")
        .slice(0, 240),
    )
    .filter(Boolean)
    .slice(0, 8);

/** "Kumar defends, no run" is true and natural, and a feed full of it is dull. A wicket, a four or a six deserves a whole sentence. */
function dullness(line: string, b: Ball, m: Memory): number {
  const words = line.split(' ').length,
    enough = b.wicket || b.runsBat >= 4 ? 14 : 12;
  return worn(line, m) + 6 * echoes(line, b, m.shapes) + 2 * Math.max(0, enough - words) + 2 * Math.max(0, OWN_WORDS - ownWords(line, b));
}
/** From this many words of its own on, a line counts as said in a new way. */
const OWN_WORDS = 6;
/** How many words of a line are the model's: how far it is from the nearest line written in advance. */
export const ownWords = (line: string, b: Ball) => Math.min(...written(b).map((l) => wordsApart(line, l)));

/**
 * One line per ball, from THIS ball's data only. Runs after the ball has already been
 * broadcast, so it never blocks the live feed.
 *
 * The model is given seven approved lines that fit the ball and says each again in its own way. Those that say
 * anything the ball can't confirm are thrown out (commentary-check.ts), and so is a line with a sentence
 * that is put together like none that was approved (commentary-familiar.ts). Of the rest, the one that says the most
 * and repeats the last few lines the least is shown. If there is none, it is asked about seven others, twice
 * (three times for a wicket, a four or a six), as long as that takes no more than a few seconds. After that,
 * or when the policy or the budget doesn't allow a call, or the model is slow or fails, one of the written
 * lines is shown as it is, without the AI label.
 *
 * `late`: a ball from before the fan came (catchUp). It only gets calls that the live balls leave over,
 * never takes one of their places in the queue, and doesn't count in the share that the page shows.
 */
export async function generateCommentary(b: Ball, watching = true, late = false): Promise<{ text: string; source: CommentarySource }> {
  if (!written(b).length) return { text: templateCommentary(b), source: 'template' }; // runs off a no-ball: too rare to have lines of its own
  if (!wantsAi(b, watching)) return fallbackFor(b, watching ? 'policy' : 'notWatched', late);
  // A short provider pause (rate limit back-off) is worth waiting out: the ball is already live.
  const purpose = late ? 'late' : 'background',
    memory = late ? older : now;
  let wait = llmWaitMs(purpose);
  if (wait > 0 && wait <= 2_000) {
    await new Promise((r) => setTimeout(r, wait));
    wait = llmWaitMs(purpose);
  }
  if (wait > 0) return fallbackFor(b, 'rateLimited', late);
  if (!late && inFlight >= (isDemo(b) ? 3 : 2)) return fallbackFor(b, 'busy');
  if (!mayCall(b, late)) return fallbackFor(b, 'perMinuteCap', late);
  if (!late) inFlight++;
  try {
    const found: { line: string; dull: number }[] = [],
      started = Date.now(),
      big = b.wicket || b.runsBat >= 4;
    let odd = '';
    const ours = new Set([...written(b), ...fitting(b, OWN_LINES)].map(letters));
    for (let attempt = 1; ; attempt++) {
      const reply = await chat(promptFor(b, attempt, memory), {
        maxTokens: 360,
        temperature: attempt === 1 ? 0.8 : 0.6,
        purpose,
        timeoutMs: 3500,
      });
      if (!reply) return fallbackFor(b, llmWaitMs(purpose) > 0 ? 'rateLimited' : 'llmFailed', late);
      for (const row of rowsOf(reply)) {
        if (ours.has(letters(row))) {
          note(b, row, `${attempt} copied`);
          continue;
        } // given back as it was: nothing new
        const line = tidy(row, b),
          why = whyRejected(line, b);
        if (why) {
          turnedDown(b, line, why);
          note(b, line, `${attempt} ${why}`);
          continue;
        }
        const good = proven(line, b) && !clumsy(line, b);
        note(b, line, `${attempt} ${good ? 'proven' : 'new'}`);
        const again = memory.named >= 2 && line.startsWith(last(b.batter)) && turnRound(line, b) === line;
        if (good) found.push({ line, dull: dullness(line, b, memory) + (again ? 4 : 0) });
        else odd ||= line;
      }
      if (found.length) {
        const best = vary(found.sort((x, y) => x.dull - y.dull)[0].line, b, memory),
          text = memory.named >= 2 ? turnRound(best, b) : best;
        if (isDemo(b) && !late) commentaryStats.ai += 1;
        remember(text, b, memory);
        return { text, source: 'ai' };
      }
      if (attempt === (big ? 4 : 3) || Date.now() - started > 2500 || !mayCall(b, late)) {
        if (odd) turnedDown(b, odd, 'no approved line is put together like that');
        return fallbackFor(b, 'rejected', late);
      }
    }
  } finally {
    if (!late) inFlight--;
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
const shorthand = (b: Ball) =>
  [
    b.ballInOver,
    b.wicket
      ? `${b.wicketKind?.replace(' ', '-')}${b.fielder ? ` ${b.fielder}` : ''}`
      : b.extraType
        ? `${b.extraType}${b.extraType === 'nb' && b.runsBat ? `+${b.runsBat}` : b.extras > 1 ? b.extras : ''}`
        : b.runsBat,
    b.dismissed ?? b.batter,
    b.bowler,
  ].join(' | ');
function note(b: Ball, line: string, verdict: string) {
  tried.push({ n: ++triedSoFar, ball: shorthand(b), line, verdict });
  if (tried.length > 2000) tried.splice(0, 500);
}

/** Fans on the WebSocket or on the polling fallback both count as watching. */
const isWatched = (matchId: string) => clientCount(matchId) > 0 || recentHttpViewer(matchId);

/**
 * Balls bowled while nobody watched have written lines. When a fan arrives, the whole match so far gets its
 * AI lines, the newest ball first, so the feed they open isn't a wall of written ones. One ball at a time, and
 * only with calls that the live balls leave over. False if it stopped before the end: the fans left, the AI doesn't
 * answer or wants a rest, or three in ten of the day's calls are gone.
 */
async function catchUp(matchId: string, before: number): Promise<boolean> {
  const m = peekMatch(matchId);
  if (!m) return false;
  // In the first overs of a match, the end of the one before it is still on the page.
  const bare = m.balls.filter(
    (b) => b.seq < before && (b.cycle === m.cycle || b.seq >= before - LAST_TWO_OVERS) && b.commentarySource === 'template',
  );
  let failed = 0;
  for (const b of bare.reverse()) {
    if (!written(b).length || !wantsAi(b, true)) continue;
    while (isWatched(matchId) && !budget.has(HALF)) await new Promise((r) => setTimeout(r, 250));
    if (!isWatched(matchId) || failed >= 5) return false;
    if (Math.max(llmWaitMs('late'), llmWaitMs('background')) > 0 || budgetLeft('background') < 0.7) return false; // the rest of the day is for the live balls
    const { text, source } = await generateCommentary(b, true, true);
    failed = source === 'ai' ? 0 : failed + 1;
    if (source === 'ai') await setCommentary(matchId, b.seq, complete(text, b), source, pool);
  }
  return true;
}
const LAST_TWO_OVERS = 12;
/** After it stopped early, this long until it goes on, so that a tired provider isn't asked at every ball. */
const CATCH_UP_AGAIN_MS = 30_000;

/** The call, and one fact about the match as it stood after the ball (commentary-facts.ts). */
export function complete(line: string, b: Ball): string {
  const m = peekMatch(b.matchId);
  return m ? withFact(line, b, m, m.balls) : line;
}

/** For a ball the AI has no line for: one written in advance, with its fact. */
export const writtenLine = (b: Ball) => complete(templateCommentary(b), b);

export function registerCommentaryHook() {
  // Matches with balls that nobody watched. The live one is in it from the start: a deploy may have cut the last run short.
  const behind = new Set<string>(['demo']),
    busy = new Set<string>(),
    notBefore = new Map<string, number>();
  const start = async (matchId: string, before: number) => {
    behind.delete(matchId);
    busy.add(matchId);
    const done = await catchUp(matchId, before).catch((e) => {
      console.warn('[commentary] refresh failed', e.message);
      return false;
    });
    busy.delete(matchId);
    if (done) notBefore.delete(matchId);
    else {
      behind.add(matchId);
      if (isWatched(matchId)) notBefore.set(matchId, Date.now() + CATCH_UP_AGAIN_MS); // it was the AI, not the fans
    }
  };
  onBallStored(async (b) => {
    const watching = isWatched(b.matchId);
    if (!watching) behind.add(b.matchId);
    else if (
      behind.has(b.matchId) &&
      !busy.has(b.matchId) &&
      Date.now() >= (notBefore.get(b.matchId) ?? 0) &&
      config.commentaryAi === 'all' &&
      llmEnabled()
    )
      void start(b.matchId, b.seq);
    const { text, source } = await generateCommentary(b, watching);
    await setCommentary(b.matchId, b.seq, complete(text, b), source);
  });
}
