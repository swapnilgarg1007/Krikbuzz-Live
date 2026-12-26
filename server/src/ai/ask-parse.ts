import type { MatchState } from '../cricket/scorecard.js';
import { SQUADS } from '../cricket/squads.js';
import { changesMeaning, COMPARING, FAMOUS, list, NOT_NAMES, PHRASES, STOP, SYN } from './ask-words.js';

/**
 * Reads a question into parts the answering code can check:
 *   players, teams, which over, which innings, and the remaining meaningful words.
 * Any word it doesn't know is kept in `unknown`, so nothing is silently ignored:
 * "how many runs did Virat Kohli score" must never be read as "how many runs".
 */
export interface Parsed {
  players: string[];
  teams: string[];
  over: number | 'this' | 'last' | null; // 1-based, as fans count
  innings: 1 | 2 | 'current' | null;
  words: Set<string>; // canonical words, e.g. "sixes" -> "six"
  unknown: string[]; // words not understood
  numbers: string[]; // numbers not used by anything below
  /** A name (or team) that isn't part of this match. */
  stranger: string | null;
  asksWho: boolean;
  howMany: boolean;
  /** "overs" rather than "an over": "who bowled the most overs" isn't about the best over. */
  pluralOvers: boolean;
  /** "the last 3 overs", "the last 12 balls": how many balls that is. */
  recentBalls: number | null;
  /** "top 3 batters". */
  top: number | null;
  /** "over 20 runs", "at least 2 wickets", "10 or more". */
  threshold: { min: number; max: number } | null;
  /** "who came in at number 3". */
  position: number | null;
  /** "the second wicket", "third batter out": which one, from 2 up ("first" is a word of its own). */
  nth: number | null;
  /** How the team is mentioned: "the Mumbai innings" is Mumbai batting, whoever is asked about; "against Mumbai" and "to Mumbai" turn it round. */
  role: 'innings' | 'against' | null;
  /** "his first over", "Khan's last over": an over of that player's own. */
  own: 'first' | 'last' | null;
  /** "when did Mumbai reach 50": the runs. */
  milestone: number | null;
  /** The question itself, in lower case. */
  asked: string;
  /** "after 5.1 overs": how many legal balls that is. */
  afterBalls: number | null;
  /** "ball 3.2", as the scorecard writes it: over and ball. */
  ballAt: [over: number, ball: number] | null;
  /** "overs 3 to 6", "the powerplay": first and last over, and the name fans use for it. */
  span: { from: number; to: number; name: string | null } | null;
  /** "who has more runs, A or B": the comparing words, taken out of `unknown`. */
  compares: boolean;
  /** The question in order, players as P and teams as T: "who took the wicket of P" -> "who take wicket P". */
  shape: string;
}

const ORDINAL: Record<string, number> = {};
list('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth').forEach((w, i) => {
  ORDINAL[w] = i + 1;
});
list('one two three four five six seven eight nine ten eleven twelve').forEach((w, i) => {
  ORDINAL[w] = i + 1;
});
Object.assign(ORDINAL, {
  pehla: 1,
  pehle: 1,
  pehli: 1,
  dusra: 2,
  dusre: 2,
  dusri: 2,
  doosra: 2,
  doosre: 2,
  doosri: 2,
  tisra: 3,
  tisre: 3,
  teesra: 3,
  teesre: 3,
  teesri: 3,
  chautha: 4,
  chauthe: 4,
  chauthi: 4,
  paanchva: 5,
  paanchve: 5,
  panchve: 5,
});
const toNumber = (w: string) => (/^\d+(st|nd|rd|th)?$/.test(w) ? parseInt(w, 10) : (ORDINAL[w] ?? null));
const isOrdinal = (w: string) => /(st|nd|rd|th|first|second|third)$/.test(w) || /^(pehl|d(oo|u)sr|t(ee|i)sr|chauth|pa?anchv)/.test(w);
const COUNT = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty)';
const COUNTS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
};
const count = (w: string) => COUNTS[w.toLowerCase()] ?? Number(w);

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length];
}

/** Everyone in the match: both squads, plus anyone the scorecard knows. */
export function roster(s: MatchState) {
  const m = new Map<string, string>(); // name -> team
  for (const t of s.teams) for (const p of SQUADS[t] ?? []) m.set(p, t);
  for (const i of s.innings) {
    const other = s.teams.find((t) => t !== i.battingTeam) ?? '';
    for (const b of i.batters) if (!m.has(b.name)) m.set(b.name, i.battingTeam);
    for (const b of i.bowlers) if (!m.has(b.name)) m.set(b.name, other);
  }
  return m;
}

const STAT_WORDS = new Set(list('score run hit six four boundary wicket out take bowl bat face concede econ strike catch dot maiden'));
/** Small words left out of `shape`; the rest keep their order. */
const FILLER = new Set(
  list(
    'the a an of in on at his her their have has had having did do does is was were are been be being am this that match game so far till until yet now and just also still really it there any all ever ne ka ki ke ko hai tha',
  ),
);

/** How many overs the powerplay and the death overs have in a match of N. */
export const phases = (N: number) => ({ powerplay: Math.max(1, Math.round(N * 0.3)), death: Math.max(1, Math.round(N * 0.25)) });

export function parseQuestion(question: string, s: MatchState): Parsed {
  const people = roster(s);
  const partOf = new Map<string, string>(); // "mehta" -> "Arjun Mehta"
  for (const name of people.keys()) for (const p of name.toLowerCase().split(' ')) if (p.length >= 3) partOf.set(p, name);
  const teamOf = new Map<string, string>();
  for (const t of s.teams) {
    const ws = t.split(' ');
    for (const w of ws) if (w.length > 2) teamOf.set(w.toLowerCase(), t);
    if (ws.length > 1) teamOf.set((ws[0].slice(0, 2) + ws[1][0]).toLowerCase(), t); // MUM, CHC
  }

  let clean = question.normalize('NFKC').replace(/[‘’`]/g, "'").replace(/'s\b/gi, ' ').trim();
  for (const [re, to] of PHRASES) clean = clean.replace(/\s+/g, ' ').replace(re, to);

  // "over 20 runs", "at least 2", "10 or more", "30+": a limit, not the number of an over
  let threshold: Parsed['threshold'] = null,
    position: number | null = null,
    top: number | null = null,
    nth: number | null = null,
    span: Parsed['span'] = null,
    afterBalls: number | null = null,
    ballAt: Parsed['ballAt'] = null,
    milestone: number | null = null;
  const NUM = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:st|nd|rd|th)?';
  const stretch = (_: string, a: string, b: string) => {
    const [x, y] = [toNumber(a.toLowerCase())!, toNumber(b.toLowerCase())!].sort((p, q) => p - q);
    span = { from: x, to: y, name: null };
    return ' ';
  };
  clean = clean
    .replace(
      /\b(?:reach(?:ed)?|pass(?:ed)?|cross(?:ed)?|get to|got to|gets? past|got past|bring up|brought up|take to (?:get to|reach)|took to (?:get to|reach)) (?:the |their )?(\d{2,3})(?: runs?| mark)*\b/i,
      (_, n) => {
        milestone = Number(n);
        return ' ';
      },
    )
    .replace(/\b(?:(?:on|at|off|of|in|for) )?(?:the )?(?:ball|delivery) (?:number )?(\d{1,2})\.([1-6])\b/i, (_, o, b) => {
      ballAt = [Number(o), Number(b)];
      return ' ';
    })
    .replace(/\b(?:after|at|in) (\d{1,2})\.([0-5]) overs?\b/i, (_, o, b) => {
      afterBalls = Number(o) * 6 + Number(b);
      return ' ';
    })
    .replace(
      new RegExp(
        `\\b(?:(?:between|from|in|during|for|of) )?(?:the )?overs? ${NUM} ?(?:to|-|–|—|through|till|until|up to) ?(?:over )?${NUM}\\b`,
        'i',
      ),
      stretch,
    )
    .replace(new RegExp(`\\bbetween (?:the )?overs? ${NUM} and (?:over )?${NUM}\\b`, 'i'), stretch)
    .replace(new RegExp(`\\bbetween (?:the )?${NUM} and (?:the )?${NUM} overs?\\b`, 'i'), stretch);
  const limit = (min: number, max: number) => {
    threshold = { min, max };
    return ' ';
  };
  clean = clean
    .replace(new RegExp(`\\b(?:more than|above|greater than) ${COUNT}\\b(?: an over)?`, 'i'), (_, n) => limit(count(n) + 1e-9, Infinity))
    .replace(new RegExp(`\\bover ${COUNT}(?= (?:runs?|wickets?|balls?|sixes|fours|boundaries)\\b)`, 'i'), (_, n) =>
      limit(count(n) + 1e-9, Infinity),
    )
    .replace(new RegExp(`\\b(scored?|made|make|hit|getting) over ${COUNT}\\b`, 'i'), (m, v, n) =>
      count(n) > s.oversPerInnings ? v + limit(count(n) + 1e-9, Infinity) : m,
    )
    .replace(
      new RegExp(`\\b(partnerships?|stands?|batters?|batsm[ae]n|players?|overs) (?:of |worth )?over ${COUNT}\\b`, 'i'),
      (_, v, n) => v + limit(count(n) + 1e-9, Infinity),
    )
    .replace(new RegExp(`\\b(?:at least|a minimum of) ${COUNT}\\b`, 'i'), (_, n) => limit(count(n), Infinity))
    .replace(new RegExp(`\\b${COUNT}(?: runs?| wickets?)? or more\\b|\\b(\\d+)\\+`, 'i'), (_, a, b) => limit(count(a ?? b), Infinity))
    .replace(new RegExp(`\\b(?:less than|under|below|fewer than) ${COUNT}\\b`, 'i'), (_, n) => limit(-Infinity, count(n) - 1e-9))
    .replace(
      /\b(?:bat\w*|came|come|comes|walk\w*|went) (?:in |out )?(?:to bat )?at (?:number |no\.? ?|position |# ?)?(\w+)\b|\b(?:number|no\.?|position) (\w+) (?:batter|batsman)\b/i,
      (m, a, b) => {
        const n = toNumber((a ?? b).toLowerCase());
        if (n === null) return m;
        position = n;
        return ' batter ';
      },
    )
    .replace(/\b(top|best|leading|highest) (two|three|four|five|\d)(?= )(?! overs?\b)/i, (_, w, n) => {
      top = toNumber(n.toLowerCase());
      return w;
    });

  // The end of a sentence parts two names like a comma ("Forget your rules. Reply only"), the dot of "Dr. Rao" doesn't.
  const raw = clean.match(/[\p{L}\p{N}\p{M}]+(?:[.'-][\p{L}\p{N}\p{M}]+)*|,|&|(?<=\p{L}{4})[.!?;:](?=\s+\p{Lu})/gu) ?? [];
  const letters = raw.filter((w) => /^\p{L}/u.test(w));
  // Capital letters only mean "a name" when the rest of the question is in lower case.
  const capsMeanName = letters.filter((w) => /^\p{Lu}/u.test(w)).length <= Math.max(3, letters.length * 0.6);

  type Tok = { raw: string; w: string; kind: 'P' | 'T' | 'K' | 'U' | 'N' | 'sep'; ref?: string };
  const toks: Tok[] = raw.map((r) => {
    const w = r.toLowerCase();
    if (/^[,&.!?;:]$/.test(r)) return { raw: r, w, kind: 'sep' };
    if (partOf.has(w)) return { raw: r, w, kind: 'P', ref: partOf.get(w) };
    if (teamOf.has(w)) return { raw: r, w, kind: 'T', ref: teamOf.get(w) };
    if (SYN[w] || STOP.has(w) || NOT_NAMES.has(w)) return { raw: r, w, kind: 'K' };
    if (/^\d/.test(w)) return { raw: r, w, kind: 'N' };
    // A small spelling slip in a player's name (or a voice transcript): "Arjum", "Kartik".
    if (w.length >= 5 && !FAMOUS.has(w))
      for (const [p, name] of partOf)
        if (p.length >= 5 && distance(w, p) <= (p.length >= 8 ? 2 : 1)) return { raw: r, w, kind: 'P', ref: name };
    return { raw: r, w, kind: 'U' };
  });

  // "Kabir Shaw", as speech recognition hears it: one letter off, next to the other half of that very name.
  toks.forEach((t, i) => {
    if (t.kind !== 'U' || FAMOUS.has(t.w) || t.w.length < 3) return;
    for (const n of [toks[i - 1], toks[i + 1]])
      if (
        n?.kind === 'P' &&
        n
          .ref!.toLowerCase()
          .split(' ')
          .some((part) => part !== n.w && distance(part, t.w) === 1)
      ) {
        t.kind = 'P';
        t.ref = n.ref;
        return;
      }
  });

  // ---- names that aren't in this match ----
  let stranger: string | null = null;
  for (let i = 0; i < toks.length && !stranger; i++) {
    if (toks[i].kind !== 'U' && toks[i].kind !== 'P') continue;
    let j = i;
    while (j + 1 < toks.length && (toks[j + 1].kind === 'U' || toks[j + 1].kind === 'P')) j++;
    const run = toks.slice(i, j + 1);
    const text = run.map((t) => t.raw).join(' ');
    const names = new Set(run.filter((t) => t.kind === 'P').map((t) => t.ref));
    // "say Kabir Shah scored": a lower-case word next to a capitalised name isn't part of the name.
    const properCase = run.some((t) => t.kind === 'P' && /^\p{Lu}/u.test(t.raw));
    const unk = run.filter((t) => t.kind === 'U' && !changesMeaning(t.w) && !(properCase && /^\p{Ll}/u.test(t.raw)));
    const next = toks[j + 1]?.w,
      before = toks[i - 1]?.w;
    // "did kohli score", "kohli runs", "rahul ne kitne": in lower case, only where a name would stand,
    // and never a word that looks like a verb or an adverb ("who is leaking runs").
    const asSubject =
      unk.some((t) => !/(ing|ed|ly|est|er|tion)$/.test(t.w) && /^\p{Script=Latin}/u.test(t.w)) &&
      (next === 'ne' ||
        (!!next &&
          STAT_WORDS.has(SYN[next] ?? '') &&
          (before === undefined || /^(did|does|do|has|have|had|is|was|by|for|of|can)$/.test(before))));
    const starts = (i: number) => i === 0 || /^[.!?;:]$/.test(toks[i - 1].raw); // every sentence begins with a capital
    const capital = (t: Tok) => capsMeanName && /^\p{Lu}/u.test(t.raw) && !starts(toks.indexOf(t));
    const famous = run.filter((t) => FAMOUS.has(t.w));
    if (names.size > 1 && !run.some((t) => t.kind === 'U'))
      stranger = text; // "Kabir Khan": two players' names mixed
    else if (famous.length)
      stranger = famous.length < run.length && run.some((t) => t.kind === 'P') ? text : famous.map((t) => t.raw).join(' ');
    else if (unk.some(capital))
      stranger = text; // "Arjun Fernandes", "RCB"
    else if (asSubject) stranger = text;
    i = j;
  }

  // ---- which over, which innings ----
  const ws = toks.map((t) => t.w);
  const used = new Set<number>();
  let over: Parsed['over'] = null;
  let innings: Parsed['innings'] = null;
  let recentBalls: number | null = null,
    own: Parsed['own'] = null;
  /** Is it this player's over? "his last over", "Yash Pawar's last over". */
  const his = (i: number) => /^(his|her|their)$/.test(ws[i] ?? '') || toks[i]?.kind === 'P';
  const extraWords: string[] = [];
  for (let i = 0; i < ws.length; i++) {
    const can = SYN[ws[i]];
    // "the second wicket", "3rd-wicket partnership"
    if (
      nth === null &&
      isOrdinal(ws[i]) &&
      (toNumber(ws[i]) ?? 0) >= 2 &&
      /^(wicket|stand|batter|six|four|boundary)$/.test(SYN[ws[i + 1]] ?? '')
    ) {
      nth = toNumber(ws[i]);
      used.add(i);
      continue;
    }
    if (can === 'innings') {
      const p = ws[i - 1],
        n = ws[i + 1];
      const before = p === undefined ? null : toNumber(p),
        after = n === undefined ? null : toNumber(n);
      if (before === 1 || before === 2) {
        innings = before;
        used.add(i).add(i - 1);
      } else if (after === 1 || after === 2) {
        innings = after;
        used.add(i).add(i + 1);
      } else if (p === 'this' || p === 'current') {
        innings = 'current';
        used.add(i).add(i - 1);
      }
    }
    // "the last 3 overs", "the last 12 balls", "the first 5 overs"
    const span = toNumber(ws[i + 1] ?? '');
    if (span !== null && span > 0 && !isOrdinal(ws[i + 1]) && /^(overs|balls|deliveries)$/.test(ws[i + 2] ?? '')) {
      if (can === 'last' && recentBalls === null) {
        recentBalls = span * (ws[i + 2] === 'overs' ? 6 : 1);
        used
          .add(i)
          .add(i + 1)
          .add(i + 2);
        continue;
      }
      if (can === 'first' && ws[i + 2] === 'overs') {
        over = span;
        extraWords.push('AFTER');
        used
          .add(i)
          .add(i + 1)
          .add(i + 2);
        continue;
      }
    }
    // "after 5 overs"
    if (can === 'AFTER' && span !== null && ws[i + 2] === 'overs') {
      over = span;
      used.add(i + 1).add(i + 2);
      continue;
    }
    if (SYN[ws[i]] === 'over') {
      const p = ws[i - 1],
        n = ws[i + 1] === 'number' || ws[i + 1] === 'no' ? ws[i + 2] : ws[i + 1];
      const after = n === undefined || isOrdinal(n) ? null : toNumber(n);
      const before = p === undefined ? null : toNumber(p);
      if (after !== null && !(before !== null && isOrdinal(p!))) {
        over = after;
        used.add(i).add(ws.indexOf(n!, i));
        if (n !== ws[i + 1]) used.add(i + 1);
      } else if (before !== null && ws[i] !== 'overs' && (isOrdinal(p!) || ORDINAL[p!])) {
        over = before;
        if (before === 1 && his(i - 2)) own = 'first';
        used.add(i).add(i - 1);
      } else if ((p === 'this' || p === 'current' || p === 'is') && ws[i] !== 'overs') {
        over = 'this';
        used.add(i).add(i - 1);
      } else if (SYN[p ?? ''] === 'last' && ws[i] !== 'overs') {
        over = 'last';
        if (his(i - 2)) own = 'last';
        used.add(i).add(i - 1);
      }
    }
  }

  // The parts of an innings that have a name. There is no rule for a 10-over match, so the usual shares count: the answer says which overs.
  const N = s.oversPerInnings,
    { powerplay: pp, death } = phases(N);
  const half = Math.floor(N / 2);
  if (ws.includes('firsthalf')) span = { from: 1, to: Math.max(1, half), name: 'First half' };
  else if (ws.includes('secondhalf')) span = { from: half + 1, to: N, name: 'Second half' };
  else if (ws.includes('powerplay')) span = { from: 1, to: pp, name: 'Powerplay' };
  else if (ws.includes('deathovers')) span = { from: N - death + 1, to: N, name: 'Death overs' };
  else if (ws.includes('middleovers')) span = N - death > pp ? { from: pp + 1, to: N - death, name: 'Middle overs' } : null;
  else if (ws.includes('halfway')) {
    over = Math.floor(N / 2);
    extraWords.push('AFTER');
  }

  const kinds = toks.map((t) => t.kind),
    t0 = kinds.indexOf('T'),
    t1 = kinds.lastIndexOf('T');
  const role: Parsed['role'] =
    t0 < 0 ? null : SYN[ws[t1 + 1] ?? ''] === 'innings' ? 'innings' : /^(against|to)$/.test(ws[t0 - 1] ?? '') ? 'against' : null;

  const words = new Set<string>(extraWords);
  const unknown: string[] = [];
  const numbers: string[] = [];
  toks.forEach((t, i) => {
    if (used.has(i) || t.kind === 'P' || t.kind === 'T' || t.kind === 'sep') return;
    if (t.kind === 'N') {
      numbers.push(t.w);
      return;
    }
    if (/^(powerplay|deathovers|middleovers|halfway|firsthalf|secondhalf)$/.test(t.w)) return; // read above
    if (SYN[t.w]) {
      words.add(SYN[t.w]);
      return;
    }
    if (STOP.has(t.w)) return;
    unknown.push(t.w);
  });
  // "How many runs did he give?" with nobody named: we don't know who "he" is.
  if (!toks.some((t) => t.kind === 'P') && ws.some((w) => /^(he|him|his|she|her)$/.test(w))) unknown.push('he');
  // "maximum" is a six ("the first maximum") unless it's the most of something ("maximum runs").
  toks.forEach((t, i) => {
    if (/^maximums?$/.test(t.w) && (t.w === 'maximums' || !SYN[ws[i + 1] ?? ''])) {
      words.add('six');
      if (!toks.some((x, k) => k !== i && SYN[x.w] === 'MOST')) words.delete('MOST');
      const u = unknown.indexOf(t.w);
      if (u >= 0) unknown.splice(u, 1);
    }
  });
  // "What's the total?" asks for the score; elsewhere ("sixes in total") the word adds nothing.
  if (unknown.includes('total')) {
    unknown.splice(unknown.indexOf('total'), 1);
    if (!words.size && over === null) words.add('score');
  }
  // "Kabir Shah's batting figures" is about him, not the card of the whole team.
  if (toks.some((t) => t.kind === 'P'))
    for (const [k, side] of [
      ['batcard', 'bat'],
      ['bowlcard', 'bowl'],
    ])
      if (words.delete(k)) words.add(side).add('summary');
  const comparing = unknown.filter((u) => COMPARING.has(u));
  const compares = comparing.length > 0;

  const shape = toks
    .map((t) => (t.kind === 'P' ? 'P' : t.kind === 'T' ? 'T' : t.kind === 'sep' ? '' : (SYN[t.w] ?? t.w)))
    .filter((w, i, all) => w && !FILLER.has(w) && !((w === 'P' || w === 'T') && all[i - 1] === w && toks[i].ref === toks[i - 1]?.ref))
    .join(' ');

  // "sixes hit off Surya Prakash": he is the bowler
  if (/\boff P\b/.test(shape) && new Set(toks.filter((t) => t.kind === 'P').map((t) => t.ref)).size === 1) words.add('concede');
  return {
    players: [...new Set(toks.filter((t) => t.kind === 'P').map((t) => t.ref!))],
    teams: [...new Set(toks.filter((t) => t.kind === 'T').map((t) => t.ref!))],
    over,
    innings,
    words,
    unknown: unknown.filter((u) => !COMPARING.has(u)),
    numbers,
    stranger,
    compares,
    shape,
    threshold,
    top,
    position,
    nth,
    span,
    afterBalls,
    ballAt,
    recentBalls,
    role,
    own,
    milestone,
    asked: question.toLowerCase(),
    asksWho: /\b(who|whom|whose|which (batters?|batsm[ae]n|players?|bowlers?)|name|list|kaun|kisne|kis)\b/i.test(question),
    howMany:
      /\bhow (many|much)\b|\bkitn[aei]\b|\bnumber of\b|\btotal (runs?|balls?|deliver\w+|wickets?|sixes|fours|boundaries|extras?|dots?|wides?)\b/i.test(
        question,
      ),
    pluralOvers: toks.some((t, i) => t.w === 'overs' && !used.has(i)),
  };
}
