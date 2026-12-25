import type { Ball } from '../cricket/types.js';
import { HEARD } from './commentary-heard.js';
import { VOICE } from './commentary-voice.js';

/**
 * Does a line sound like commentary? commentary-check.ts turns down what somebody thought of
 * in advance, and a small model keeps finding new nonsense in ordinary words: "Harish Babu's
 * brilliant stumps grab the wicket!". So a line is also compared with several hundred that
 * were read and approved. Read three words at a time, how many groups occur in none of them?
 *
 * Words that do the same job count as the same word (every shot, every way of running, every
 * place on the off side), so what is compared is how the line is put together.
 *
 * Measured on lines it had never seen. Of 232 written before this was used (live-lines-3.txt), at
 * most one unknown group was found in 54% of the good ones, in 2 of the 22 clumsy ones and in none
 * of the 11 wrong ones. Of 277 it had let through on the live site (live-lines-5.txt), 96 in 100 of
 * those without an unknown group were good, 84 of those with one and 78 of those with two.
 */
const forms = (v: string) => /[^aeiou]y$/.test(v) ? [v, `${v.slice(0, -1)}ies`, `${v.slice(0, -1)}ied`, `${v}ing`]
  : v.endsWith('e') ? [v, `${v}s`, `${v}d`, `${v.slice(0, -1)}ing`]
  : /(sh|ch|s|x)$/.test(v) ? [v, `${v}es`, `${v}ed`, `${v}ing`]
  : [v, `${v}s`, `${v}ed`, `${v}ing`, `${v + v.at(-1)}ed`, `${v + v.at(-1)}ing`];

const JOBS = new Map<string, string>();
const job = (name: string, words: string, inflect = false) => { for (const w of words.split(' ')) for (const f of inflect ? forms(w) : [w]) if (!JOBS.has(f)) JOBS.set(f, name); };
job('RUN', 'run jog trot race dash scamper hurry scurry sprint hustle stroll scoot steal sneak shuffle charge glide', true);
job('SHOT', 'drive cut pull flick push punch slash slice tap nudge steer guide place work play loft launch hit smash hammer crack clip tuck glance sweep swing heave hoist lift lash slog carve chip dab roll send crunch whack thump blast pound power slam slap swat turn poke knock flash stroke squeeze scoop pat defend block', true);
job('SHOT', 'sent');
job('OFF', 'point cover covers third-man gully slip slips cover-point off-side');
job('LEG', 'mid-wicket square-leg fine-leg leg-side long-leg on-side square');
job('STRAIGHT', 'mid-on mid-off long-on long-off');
job('ONE', 'single one');
job('SOME', 'two three couple');
job('HOW', 'hard firmly softly gently powerfully crisply cleanly beautifully smartly quickly swiftly calmly easily safely smoothly neatly nicely sweetly well comfortably carefully confidently elegantly superbly perfectly brilliantly simply just straight');
job('GOOD', 'quick sharp superb brilliant lovely great mighty massive huge big thunderous ferocious beautiful swift soft gentle firm crisp smart good perfect precise tight solid excellent terrific magnificent majestic stunning sensational powerful clever easy cautious simple towering monster gorgeous elegant fine glorious giant');

/** The words of a line by the job they do, without commas and adverbs: "B SHOT it past OFF and they RUN for a ONE ." */
export function skeleton(line: string, who: { batter: string; bowler: string; fielder?: string | null }): string[] {
  const names = new Map<string, string>();
  for (const [mark, name] of [['F', who.fielder], ['W', who.bowler], ['B', who.batter]] as const) for (const part of (name ?? '').toLowerCase().split(' ')) if (part) names.set(part, mark);
  const l = line.toLowerCase().replace(/[‘’]/g, "'").replace(/\boffside\b/g, 'off side').replace(/\bmid ?wicket\b/g, 'mid-wicket').replace(/\bthird man\b/g, 'third-man').replace(/\b(?:(?:deep|backward|short) )*(square|fine) leg\b/g, '$1-leg')
    .replace(/\b(deep|backward|extra|short|fine|square)[ -](point|covers?|leg|mid-wicket|square)\b/g, (_, how: string, place: string) => (place === 'leg' && /fine|square/.test(how) ? `${how}-leg` : place))
    .replace(/\b(leg|off|on)[ -]side\b/g, '$1-side').replace(/\b(long|mid) (on|off)\b/g, '$1-$2');
  const out = ['<'];
  for (const w of l.match(/[a-z]+(?:-[a-z]+)*|'[a-z]+|[.!?]/g) ?? []) {
    const word = w === '!' ? '.' : names.get(w) ?? JOBS.get(w) ?? w;
    if (word === 'HOW' || (names.has(w) && out.at(-1) === word)) continue; // "Kabir Shah" is one batter
    out.push(word);
  }
  return [...out, '>'];
}

/**
 * The sentences of a line, each by how it is put together: "What a shot!" and "He drives it for four." are two.
 * One place on the field is as good as another here; whether the shot can go there is a matter for commentary-check.ts.
 */
const sentences = (words: string[]) => words.filter((w) => w !== '<' && w !== '>').join(' ').replace(/\b(the )?(OFF|LEG|STRAIGHT)\b/g, 'PLACE').split(/ ?\. ?/).filter(Boolean);
const WRITTEN = Object.values(VOICE).flat().map((l) => skeleton(l.replace(/\{(\w)\}/g, 'name$1'), { batter: 'nameb', bowler: 'namew', fielder: 'namef' }));
const PROVEN = new Set([...HEARD.flatMap((l) => sentences(l.split(' '))), ...WRITTEN.flatMap(sentences)]);

const threes = (words: string[]) => words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`);
const KNOWN = new Set([
  ...HEARD.flatMap((l) => threes(`< ${l} >`.split(' '))),
  ...WRITTEN.flatMap(threes),
]);

type Who = Pick<Ball, 'batter' | 'bowler' | 'dismissed' | 'fielder'>;
const wordsOf = (line: string, b: Who) => skeleton(line, { batter: b.dismissed ?? b.batter, bowler: b.bowler, fielder: b.fielder });
/**
 * Is every sentence of it put together like one that was read and approved? Of 539 lines on the live
 * site of which that was true (by what had been approved before them), none was wrong and 7 were clumsy;
 * of the 1,334 others, 123 were one or the other.
 */
export const proven = (line: string, b: Who) => sentences(wordsOf(line, b)).every((s) => PROVEN.has(s));
/** The sentences nobody has approved yet. */
export const unproven = (line: string, b: Who) => sentences(wordsOf(line, b)).filter((s) => !PROVEN.has(s));
/** A line as groups of three words. */
export const shape = (line: string, b: Who) => threes(wordsOf(line, b));
/** How many of them occur in no approved line. 0 or 1 is how a good line looks. */
export const unfamiliar = (line: string, b: Who) => shape(line, b).filter((t) => !KNOWN.has(t)).length;
/** Which part of them the last lines had too: 0 for a line put together in a new way, 1 for one just like them. */
export function echoes(line: string, b: Who, last: string[][]): number {
  const mine = shape(line, b), heard = new Set(last.flat());
  return mine.filter((t) => heard.has(t)).length / Math.max(1, mine.length);
}
