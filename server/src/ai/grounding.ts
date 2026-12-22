import type { InningsCard } from '../cricket/scorecard.js';
import { SQUADS } from '../cricket/simulator.js';

/**
 * Checks for text an LLM wrote (commentary lines and innings summaries) against the
 * data it was given. Numbers count whether they are digits or words: "seven hundred
 * runs" is checked as 700.
 */

const UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100_000, million: 1_000_000, crore: 10_000_000 };
const NAMED: Record<string, number> = { nil: 0, duck: 0, couple: 2, pair: 2, brace: 2, twice: 2, thrice: 3, 'hat-trick': 3, hattrick: 3, dozen: 12, 'half-century': 50, century: 100, ton: 100 };
const COUNTABLE = /^(runs?|wickets?|sixes|fours|balls?|overs|boundaries|deliveries|dots?|extras|sixers?)$/;

/** Every number written in words becomes digits: "seven hundred and five" -> "705". */
export function wordsToDigits(text: string): string {
  const parts = text.replace(/(\p{L})-(?=(one|two|three|four|five|six|seven|eight|nine)\b)/giu, '$1 ').split(/(\s+|[.,;:!?()]+)/);
  const word = (i: number) => (parts[i] ?? '').toLowerCase();
  const value = (w: string) => { const u = UNITS.indexOf(w); if (u >= 0) return u; const t = TENS.indexOf(w); return t >= 0 ? (t + 2) * 10 : null; };
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = word(i);
    if (w in NAMED) { out.push(String(NAMED[w])); continue; }
    const startsScale = w in SCALE;
    if (value(w) === null && !startsScale) { out.push(parts[i]); continue; }
    let total = 0, cur = 0, j = i, end = i;
    while (j < parts.length) {
      const x = word(j), v = value(x);
      if (v !== null) { if (cur % 100 !== 0 && !(cur % 100 >= 20 && cur % 10 === 0 && v < 10)) break; cur += v; end = j; }
      else if (x in SCALE) { if (SCALE[x] === 100) cur = (cur || 1) * 100; else { total += (cur || 1) * SCALE[x]; cur = 0; } end = j; }
      else if (!(x === 'and' && cur + total > 0 && (value(word(j + 2)) !== null))) break;
      if (!/^\s+$/.test(parts[j + 1] ?? '')) break;
      j += 2;
    }
    const n = total + cur, single = end === i;
    const next = word(end + 2);
    // "one of the best", "a mighty six", "hit for four": not a count unless something countable follows.
    if (single && !startsScale && ['one', 'four', 'six'].includes(w) && !COUNTABLE.test(next)) { out.push(parts[i]); continue; }
    out.push(String(n)); i = end;
  }
  return out.join('');
}

export function numbersIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'number') out.add(String(v));
  else if (typeof v === 'string') { for (const m of wordsToDigits(v).match(/\d+(\.\d+)?/g) ?? []) { out.add(m); m.split('.').forEach((p) => out.add(p)); } }
  else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}

/** True if every number in `text`, in digits or words, is present in the facts. */
export function numbersGrounded(text: string, facts: unknown) {
  if (/[^\P{N}0-9]/u.test(text)) return false; // other scripts' digits, fractions, superscripts: can't check, so no
  const allowed = numbersIn(facts);
  const plain = wordsToDigits(text).replace(/(\d),(?=\d{2,3}\b)/g, '$1');
  if (/\d\s?(k|m|lakh|crore|thousand|hundred|million)\b/i.test(plain)) return false;
  return (plain.match(/\d+(\.\d+)?/g) ?? []).every((n) => allowed.has(n));
}

const ALL_PLAYERS = Object.values(SQUADS).flat();
/** Squad players a text mentions, by full name or any part of it. */
export function playersIn(text: string, names: string[] = ALL_PLAYERS) {
  const l = text.toLowerCase();
  return names.filter((n) => n.toLowerCase().split(' ').some((p) => p.length >= 3 && new RegExp(`\\b${p}\\b`).test(l)));
}

/**
 * An innings summary may only say true things: each "N runs / wickets / balls..." must
 * be that player's (or the team's) own figure, not just a number from somewhere in the
 * data, and nobody outside the match may be named.
 */
export function summaryGrounded(text: string, i: InningsCard, facts: unknown) {
  if (!numbersGrounded(text, facts)) return false;
  for (const sentence of wordsToDigits(text).split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
    const who = [...sentence.matchAll(/\p{Lu}[\p{L}]+(?: \p{Lu}[\p{L}]+)*/gu)].map((m) => ({ at: m.index!, name: m[0] }));
    // capitalised words mid-sentence must be a player or a team of this innings
    for (const w of who) {
      if (w.at === 0 && !w.name.includes(' ')) continue;
      const parts = w.name.split(' ').filter((p) => !/^(The|In|With|And|But|Over|Overs|While|As|A)$/.test(p));
      const people = [...i.batters, ...i.bowlers].flatMap((b) => b.name.split(' '));
      if (parts.some((p) => !people.includes(p) && !i.battingTeam.includes(p) && !JSON.stringify(facts).includes(p))) return false;
    }
    for (const m of sentence.matchAll(/(\d+(?:\.\d+)?)(?: \w+)?? (runs?|wickets?|sixes|six|fours?|balls?|overs?|deliveries)\b/g)) {
      const n = Number(m[1]), unit = m[2].replace(/s$|es$/, '').replace('deliverie', 'ball');
      const before = sentence.slice(0, m.index).toLowerCase();
      const people = [...i.batters, ...i.bowlers].map((b) => b.name);
      let subject: string | null = null, at = -1;
      for (const name of people) for (const p of name.toLowerCase().split(' ')) { const x = before.lastIndexOf(p); if (p.length >= 3 && x > at) { at = x; subject = name; } }
      if (before.lastIndexOf(i.battingTeam.split(' ')[0].toLowerCase()) > at) subject = null;
      const over = /\bovers?\b/.test(before.slice(-40)) || /\bover\b/.test(sentence.slice(m.index!, m.index! + 40));
      const bat = i.batters.find((b) => b.name === subject), bowl = i.bowlers.find((b) => b.name === subject);
      const ok: (number | undefined)[] = subject
        ? unit === 'run' ? [bat?.runs, bowl?.runs] : unit === 'wicket' ? [bowl?.wickets] : unit === 'six' || unit === 'sixe' ? [bat?.sixes] : unit === 'four' ? [bat?.fours] : unit === 'ball' ? [bat?.balls, bowl?.legalBalls] : [Number(bowl?.overs)]
        : unit === 'run' ? [i.runs] : unit === 'wicket' ? [i.wickets] : unit === 'six' || unit === 'sixe' ? [i.sixes] : unit === 'four' ? [i.fours] : unit === 'ball' ? [i.legalBalls] : [Number(i.overs)];
      if (over) ok.push(...i.overRuns.map((o) => (unit === 'run' ? o.runs : unit === 'wicket' ? o.wickets : undefined)), Number(i.overs));
      if (!ok.includes(n)) return false;
    }
  }
  return true;
}
