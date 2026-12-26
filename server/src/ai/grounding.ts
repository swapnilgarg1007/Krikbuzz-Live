import type { InningsCard } from '../cricket/scorecard.js';
import { SQUADS } from '../cricket/simulator.js';

/**
 * Checks for text an LLM wrote (commentary lines and innings summaries) against the
 * data it was given. Numbers count whether they are digits or words: "seven hundred
 * runs" is checked as 700.
 */

const UNITS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100_000, million: 1_000_000, crore: 10_000_000 };
const NAMED: Record<string, number> = {
  nil: 0,
  duck: 0,
  couple: 2,
  pair: 2,
  brace: 2,
  twice: 2,
  thrice: 3,
  'hat-trick': 3,
  hattrick: 3,
  dozen: 12,
  'half-century': 50,
  century: 100,
  ton: 100,
};
const COUNTABLE = /^(runs?|wickets?|sixes|fours|balls?|overs|boundaries|deliveries|dots?|extras|sixers?)$/;

/** Every number written in words becomes digits: "seven hundred and five" -> "705". */
export function wordsToDigits(text: string): string {
  const parts = text.replace(/(\p{L})-(?=(one|two|three|four|five|six|seven|eight|nine)\b)/giu, '$1 ').split(/(\s+|[.,;:!?()]+)/);
  const word = (i: number) => (parts[i] ?? '').toLowerCase();
  const value = (w: string) => {
    const u = UNITS.indexOf(w);
    if (u >= 0) return u;
    const t = TENS.indexOf(w);
    return t >= 0 ? (t + 2) * 10 : null;
  };
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = word(i);
    if (w in NAMED) {
      out.push(String(NAMED[w]));
      continue;
    }
    const startsScale = w in SCALE;
    if (value(w) === null && !startsScale) {
      out.push(parts[i]);
      continue;
    }
    let total = 0,
      cur = 0,
      j = i,
      end = i;
    while (j < parts.length) {
      const x = word(j),
        v = value(x);
      if (v !== null) {
        if (cur % 100 !== 0 && !(cur % 100 >= 20 && cur % 10 === 0 && v < 10)) break;
        cur += v;
        end = j;
      } else if (x in SCALE) {
        if (SCALE[x] === 100) cur = (cur || 1) * 100;
        else {
          total += (cur || 1) * SCALE[x];
          cur = 0;
        }
        end = j;
      } else if (!(x === 'and' && cur + total > 0 && value(word(j + 2)) !== null)) break;
      if (!/^\s+$/.test(parts[j + 1] ?? '')) break;
      j += 2;
    }
    const n = total + cur,
      single = end === i;
    const next = word(end + 2);
    // "one of the best", "a mighty six", "hit for four": not a count unless something countable follows.
    if (single && !startsScale && ['one', 'four', 'six'].includes(w) && !COUNTABLE.test(next)) {
      out.push(parts[i]);
      continue;
    }
    out.push(String(n));
    i = end;
  }
  return out.join('');
}

export function numbersIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'number') out.add(String(v));
  else if (typeof v === 'string') {
    for (const m of wordsToDigits(v).match(/\d+(\.\d+)?/g) ?? []) {
      out.add(m);
      m.split('.').forEach((p) => out.add(p));
    }
  } else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}

/** The first number in `text`, in digits or words, that the facts don't have. */
function strayNumber(text: string, facts: unknown): string | null {
  const odd = /[^\P{N}0-9]/u.exec(text); // other scripts' digits, fractions, superscripts: can't check, so no
  if (odd) return odd[0];
  const allowed = numbersIn(facts);
  const plain = wordsToDigits(text).replace(/(\d),(?=\d{2,3}\b)/g, '$1');
  return (
    /\d+\s?(k|m|lakh|crore|thousand|hundred|million)\b/i.exec(plain)?.[0] ??
    (plain.match(/\d+(\.\d+)?/g) ?? []).find((n) => !allowed.has(n)) ??
    null
  );
}
/** True if every number in `text`, in digits or words, is present in the facts. */
export const numbersGrounded = (text: string, facts: unknown) => strayNumber(text, facts) === null;

const ALL_PLAYERS = Object.values(SQUADS).flat();
/** Squad players a text mentions, by full name or any part of it. */
export function playersIn(text: string, names: string[] = ALL_PLAYERS) {
  const l = text.toLowerCase();
  return names.filter((n) =>
    n
      .toLowerCase()
      .split(' ')
      .some((p) => p.length >= 3 && new RegExp(`\\b${p}\\b`).test(l)),
  );
}

/** The team named last in a piece of text. */
function lastTeam(text: string): string | null {
  const l = text.toLowerCase();
  const found = Object.keys(SQUADS)
    .map((t) => ({
      t,
      at: Math.max(
        ...t
          .toLowerCase()
          .split(' ')
          .map((w) => l.lastIndexOf(w)),
      ),
    }))
    .sort((a, b) => b.at - a.at)[0];
  return found && found.at >= 0 ? found.t : null;
}

/**
 * Why an innings summary can't be shown, or null if it is true: each "N runs / wickets /
 * balls..." must be that player's (or the team's) own figure, not just a number from
 * somewhere in the data, and nobody outside the match may be named.
 */
export function whySummaryRejected(text: string, i: InningsCard, facts: unknown): string | null {
  const stray = strayNumber(text, facts);
  if (stray) return `the number ${stray} is not in the facts`;
  // Who won, and by how much, is only true as the result says it.
  const result = /([\w ]+) won by (\d+) (run|wicket)/.exec(JSON.stringify(facts)),
    tied = /Match tied/.test(JSON.stringify(facts));
  for (const m of text.matchAll(
    /(?<!\bto |\bfor (?:a|the) )\b(won|win|wins|beat|beats|defeated|victorious|victory|triumphed|sealed the (match|game|win))\b/gi,
  )) {
    if (!result) return tied ? 'the match was tied' : 'nobody has won yet';
    const before = text.slice(0, m.index),
      named = Object.keys(SQUADS)
        .map((t) => ({ t, at: Math.max(...t.split(' ').map((w) => before.lastIndexOf(w))) }))
        .sort((a, b) => b.at - a.at)[0];
    if (/^(won|win|wins|beat|beats|defeated|triumphed)$/i.test(m[1]) && named.at >= 0 && !result[1].endsWith(named.t))
      return `${named.t} did not win`;
  }
  for (const sentence of wordsToDigits(text).split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
    const who = [...sentence.matchAll(/\p{Lu}[\p{L}]+(?: \p{Lu}[\p{L}]+)*/gu)].map((m) => ({ at: m.index!, name: m[0] }));
    // capitalised words mid-sentence must be a player or a team of this innings
    for (const w of who) {
      if (w.at === 0 && !w.name.includes(' ')) continue;
      const parts = w.name.split(' ').filter((p) => !/^(The|In|With|And|But|Over|Overs|While|As|A)$/.test(p));
      const people = [...i.batters, ...i.bowlers].flatMap((b) => b.name.split(' '));
      const stranger = parts.find((p) => !people.includes(p) && !i.battingTeam.includes(p) && !JSON.stringify(facts).includes(p));
      if (stranger) return `"${stranger}" is not in the facts`;
    }
    for (const m of sentence.matchAll(/(\d+(?:\.\d+)?)(?: \w+)?? (runs?|wickets?|sixes|six|fours?|balls?|overs?|deliveries)\b/g)) {
      const n = Number(m[1]),
        unit = m[2] === 'sixes' ? 'six' : m[2] === 'deliveries' ? 'ball' : m[2].replace(/s$/, '');
      const before = sentence.slice(0, m.index).toLowerCase(),
        after = sentence.slice(m.index! + m[0].length).toLowerCase();
      // "won by 8 wickets" is the margin, not anybody's figure
      if (
        /\b(won|wins?|winning|victor\w+|triumph\w*|beat\w*|defeat\w*|edged|lost|loses?|losing)\b.*\bby (just |only |a mere )?$/.test(
          before,
        ) ||
        /^ (short|adrift|away)\b/.test(after)
      ) {
        if (result && Number(result[2]) === n && result[3] === unit) continue;
        return `"by ${m[0]}" is not the margin${result ? ` (that is ${result[2]} ${result[3]}s)` : ': the match is not over'}`;
      }

      if (/ (an|per|every|each) over$/.test(m[0]) || (unit === 'run' && /^ (an|per|every|each) over\b/.test(after))) {
        if (n === i.runRate) continue;
        return `the run rate is ${i.runRate}`;
      } // "at 7.5 an over"
      // "need 76 runs to win", "a target of 76 runs": the target, not what this team made
      const target = /"target\w*":(\d+)/.exec(JSON.stringify(facts))?.[1];
      if (
        target &&
        unit === 'run' &&
        /\b(needs?|needing|requires?|target of|target is|chas(e|ed|ing)|sets?|setting)\b[^.;,\d]{0,40}$/.test(before)
      ) {
        if (n !== Number(target)) return `"${m[0]}" is not the target (that is ${target})`;
        if (i.innings === 1 && /\bneed/.test(before) && lastTeam(before) === i.battingTeam)
          return `${i.battingTeam} set the target, they do not chase it`;
        continue;
      }

      // Whose figure is it? The player, the team or the over that was mentioned last.
      let who: { at: number; name: string | null; over: number | null } = { at: -1, name: null, over: null };
      const mention = (at: number, name: string | null, over: number | null = null) => {
        if (at > who.at) who = { at, name, over };
      };
      for (const p of [...i.batters, ...i.bowlers])
        for (const part of p.name.toLowerCase().split(' ')) if (part.length >= 3) mention(before.lastIndexOf(part), p.name);
      for (const t of before.matchAll(
        new RegExp(
          `\\b(${i.battingTeam.toLowerCase().split(' ').join('|')}|(the|as a) (whole )?(team|side|batting side|innings|total)|they|their (innings|side)|in (all|total)|overall|collectively|between them)\\b`,
          'g',
        ),
      ))
        mention(t.index, null);
      for (const t of before.matchAll(/\bover (\d+)\b|\b(\d+)(?:st|nd|rd|th) over\b/g)) mention(t.index, null, Number(t[1] ?? t[2]));
      if (/^[^.;,]{0,25}\b(?:by|from|for) the (?:team|side)\b/.test(after)) who = { at: 0, name: null, over: null };

      const bat = i.batters.find((x) => x.name === who.name),
        bowl = i.bowlers.find((x) => x.name === who.name),
        over = i.overRuns.find((o) => o.over + 1 === who.over);
      const team: Record<string, number> = {
        run: i.runs,
        wicket: i.wickets,
        six: i.sixes,
        four: i.fours,
        ball: i.legalBalls,
        over: Number(i.overs),
      };
      const ok: (number | undefined)[] = who.name
        ? {
            run: [bat?.runs, bowl?.runs],
            wicket: [bowl?.wickets],
            six: [bat?.sixes],
            four: [bat?.fours],
            ball: [bat?.balls, bowl?.legalBalls],
            over: [bowl && Number(bowl.overs)],
          }[unit]!
        : who.over !== null
          ? ({ run: [over?.runs], wicket: [over?.wickets] }[unit] ?? [])
          : [team[unit]];
      // "13 runs came in over 3"
      const follows = /^[^.;,]{0,25}\b(?:over (\d+)|(\d+)(?:st|nd|rd|th) over)\b/.exec(after),
        o = follows && i.overRuns.find((x) => x.over + 1 === Number(follows[1] ?? follows[2]));
      if (o) ok.push(unit === 'run' ? o.runs : unit === 'wicket' ? o.wickets : undefined);
      const side = lastTeam(before);
      if (
        !who.name &&
        who.over === null &&
        side &&
        side !== i.battingTeam &&
        !/\b(against|bowled|conceded|by|for|from|off) (the )?[\w ]{0,30}$/.test(before)
      )
        return `"${m[0]}" is not the figure of ${side}`;
      if (!ok.includes(n)) {
        const real = ok.find((x) => x !== undefined);
        return `"${m[0]}" is not the figure of ${who.name ?? (who.over !== null ? `over ${who.over}` : `the team, ${i.battingTeam}`)}${real === undefined ? '' : ` (that is ${real})`}`;
      }
    }
  }
  return null;
}
export const summaryGrounded = (text: string, i: InningsCard, facts: unknown) => whySummaryRejected(text, i, facts) === null;
