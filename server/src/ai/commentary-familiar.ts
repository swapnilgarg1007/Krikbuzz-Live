import type { Ball } from '../cricket/types.js';
import { HEARD } from './commentary-heard.js';
import { kindOf, VOICE, type Kind } from './commentary-voice.js';

/**
 * Is a line put together like commentary? The rules in commentary-check.ts turn down what somebody
 * thought of in advance, and a small model keeps finding new nonsense in ordinary words ("Harish
 * Babu's brilliant stumps grab the wicket!"). So a line is also taken apart ("Menon works it past
 * cover" / "and they trot across for one"), and each part has to be one that a person has read and
 * approved, in a line about the same kind of ball.
 *
 * Words that do the same job count as the same word: every shot, every way of running, every place
 * on the field. Whether this shot can go to that place is a matter for commentary-check.ts.
 */
const forms = (v: string) => /[^aeiou]y$/.test(v) ? [v, `${v.slice(0, -1)}ies`, `${v.slice(0, -1)}ied`, `${v}ing`]
  : v.endsWith('e') ? [v, `${v}s`, `${v}d`, `${v.slice(0, -1)}ing`]
  : /(sh|ch|s|x)$/.test(v) ? [v, `${v}es`, `${v}ed`, `${v}ing`]
  : [v, `${v}s`, `${v}ed`, `${v}ing`, `${v + v.at(-1)}ed`, `${v + v.at(-1)}ing`];

const JOBS = new Map<string, string>();
const job = (name: string, words: string, inflect = false) => { for (const w of words.split(' ')) for (const f of inflect ? forms(w) : [w]) if (!JOBS.has(f)) JOBS.set(f, name); };
job('RUN', 'run jog trot race dash scamper hurry scurry sprint hustle stroll scoot steal sneak shuffle charge amble saunter', true);
job('SHOT', 'drive cut pull flick push punch slash slice tap nudge steer guide place work play loft launch hit smash hammer crack clip tuck glance sweep swing heave hoist lift lash slog carve chip dab roll send crunch whack thump blast pound power slam slap swat turn poke knock flash stroke squeeze scoop pat defend block hook whip belt slide glide', true);
job('SHOT', 'sent eases eased slid');
job('PLACE', 'point cover covers third-man gully slip slips cover-point off-side mid-wicket square-leg fine-leg leg-side long-leg on-side square mid-on mid-off long-on long-off');
job('ONE', 'single one');
job('SOME', 'two three couple');
job('HOW', 'hard firmly softly gently powerfully crisply cleanly beautifully smartly quickly swiftly calmly easily safely smoothly neatly nicely sweetly well comfortably carefully confidently elegantly superbly perfectly brilliantly simply just straight');
job('GOOD', 'quick sharp superb brilliant lovely great mighty massive huge big thunderous ferocious beautiful swift soft gentle firm crisp smart good perfect precise tight solid excellent terrific magnificent majestic stunning sensational powerful clever easy cautious simple towering monster gorgeous elegant fine glorious giant small light delicate neat clean careful marvelous marvellous strong fierce sweet nice deft');
job('ROPE', 'rope ropes fence boundary');
job('MAN', 'man fielder sweeper');
job('GLAD', 'happy content pleased satisfied');
job('FLY', 'sail fly soar', true);

/** The words of a line by the job they do, without commas and adverbs: "B SHOT it past PLACE and they RUN for a ONE ." */
export function skeleton(line: string, who: { batter: string; bowler: string; fielder?: string | null }): string[] {
  const names = new Map<string, string>();
  for (const [mark, name] of [['F', who.fielder], ['W', who.bowler], ['B', who.batter]] as const) for (const part of (name ?? '').toLowerCase().split(' ')) if (part) names.set(part, mark);
  const l = line.toLowerCase().replace(/[‘’]/g, "'").replace(/\boffside\b/g, 'off side').replace(/\bmid ?wicket\b/g, 'mid-wicket').replace(/\bthird man\b/g, 'third-man').replace(/\b(?:(?:deep|backward|short) )*(square|fine) leg\b/g, '$1-leg')
    .replace(/\b(deep|backward|extra|short|fine|square)[ -](point|covers?|leg|mid-wicket|square)\b/g, (_, how: string, place: string) => (place === 'leg' && /fine|square/.test(how) ? `${how}-leg` : place))
    .replace(/\b(leg|off|on)[ -]side\b/g, '$1-side').replace(/\b(long|mid) (on|off)\b/g, '$1-$2');
  const out: string[] = [];
  for (const w of l.match(/[a-z]+(?:-[a-z]+)*|'[a-z]+|[.!?]/g) ?? []) {
    const word = w === '!' ? '.' : names.get(w) ?? JOBS.get(w) ?? w;
    if (word === 'HOW' || (names.has(w) && out.at(-1) === word)) continue; // "Kabir Shah" is one batter
    out.push(word);
  }
  return out.join(' ').replace(/\bthe PLACE\b/g, 'PLACE').replace(/\btowards\b/g, 'to').replace(/\bdot ball\b/g, 'dot').replace(/\b(that|it|there|he|what|here|who) 's\b/g, '$1 is').replace(/\bit is\b/g, 'that is').replace(/\b(of|in|off) his ground\b/g, '$1 his crease').split(' ');
}

/** "What a shot!" is one part, and "He drives it past cover, and that is four." are two. */
export const partsOf = (words: string[]) => words.join(' ').split(/ ?\. ?| (?=(?:and|but) )/).filter(Boolean);
const APPROVED = Object.fromEntries((Object.keys(VOICE) as Kind[]).map((kind) => [kind, new Set([
  ...(HEARD[kind] ?? '').split('\n'),
  ...VOICE[kind].flatMap((l) => partsOf(skeleton(l.replace(/\{(\w)\}/g, 'name$1'), { batter: 'nameb', bowler: 'namew', fielder: 'namef' }))),
])])) as Record<Kind, Set<string>>;

const wordsOf = (line: string, b: Ball) => skeleton(line, { batter: b.dismissed ?? b.batter, bowler: b.bowler, fielder: b.fielder });
/** The parts of a line that nobody has approved for this kind of ball. */
export const unproven = (line: string, b: Ball) => partsOf(wordsOf(line, b)).filter((part) => !APPROVED[kindOf(b)]?.has(part));
export const proven = (line: string, b: Ball) => unproven(line, b).length === 0;

/** A line as groups of three words, to compare it with others. */
export const shape = (line: string, b: Ball) => { const words = ['<', ...wordsOf(line, b), '>']; return words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`); };
/** Which part of them the last lines had too: 0 for a line put together in a new way, 1 for one just like them. */
export function echoes(line: string, b: Ball, last: string[][]): number {
  const mine = shape(line, b), heard = new Set(last.flat());
  return mine.filter((t) => heard.has(t)).length / Math.max(1, mine.length);
}
