import type { MatchState } from '../cricket/scorecard.js';
import { SQUADS } from '../cricket/simulator.js';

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
  words: Set<string>;      // canonical words, e.g. "sixes" -> "six"
  unknown: string[];       // words not understood
  numbers: string[];       // numbers not used by the over / innings
  /** A name (or team) that isn't part of this match. */
  stranger: string | null;
  asksWho: boolean;
  /** "who has X dismissed" (X as the bowler) rather than "who dismissed X". */
  playerDismisses: boolean;
  /** "overs" rather than "an over": "who bowled the most overs" isn't about the best over. */
  pluralOvers: boolean;
  /** "the last 3 overs", "the last 12 balls": how many balls that is. */
  recentBalls: number | null;
}

const list = (s: string) => s.trim().split(/\s+/);

/** Words that carry no meaning for picking an answer. */
const STOP = new Set(list(`
  what whats which who whos whom whose how many much is are was were be been being do does did has have had having can could would
  you u please tell me us give show let know about the a an of in on at to for from by with and or so far till until yet now right
  currently current present presently moment today this that these those there theres here it its he him she his her they their them all any anyone anybody get gets got getting just
  also still already s ve re d ll i we our match game total overall number count amount individual ever some up ok hey hi hello krikbuzz
  far off came come during within inside among off as when where why yes spell
  ne ka ki ke ko hai hain tha thi the kitne kitna kitni kisne kaun kya kaunsa abhi tak mein me aur se sabse`));

const SYN: Record<string, string> = {};
const syn = (to: string, words: string) => { for (const w of list(words)) SYN[w] = to; };
syn('batter', 'batter batters batsman batsmen batswoman');
syn('bowler', 'bowler bowlers');
syn('player', 'player players');
syn('team', 'team teams side sides');
syn('wicket', 'wicket wickets wkt wkts');
syn('run', 'run runs');
syn('score', 'score scored scores scoring tally made make makes scorecard banaye banaya');
syn('scorer', 'scorer scorers scorrer');
syn('hit', 'hit hits hitting smashed struck smash maare maara');
syn('six', 'six sixes 6s sixers sixer');
syn('four', 'four fours 4s');
syn('boundary', 'boundary boundaries');
syn('over', 'over overs');
syn('ball', 'ball balls delivery deliveries');
syn('dot', 'dot dots');
syn('maiden', 'maiden maidens');
syn('MOST', 'most highest max maximum biggest largest top leading greatest zyada');
syn('BEST', 'best finest');
syn('LEAST', 'least lowest fewest minimum min smallest cheapest tightest kam');
syn('WORST', 'worst poorest');
syn('EXPENSIVE', 'expensive costliest priciest');
syn('ECONOMICAL', 'economical miserly');
syn('econ', 'economy econ economies');
syn('rate', 'rate rates');
syn('strike', 'strike striker');
syn('nonstriker', 'nonstriker');
syn('take', 'taker takers take takes taken took taking picked claimed liye');
syn('lose', 'lose lost loses losing fallen fell fall down');
syn('concede', 'concede conceded conceding gave given leaked leak');
syn('bowl', 'bowl bowled bowling bowls');
syn('bat', 'bat batted batting bats');
syn('field', 'field fielding fields');
syn('out', 'out dismissed dismiss dismisses dismissal dismissals');
syn('face', 'face faced facing');
syn('need', 'need needs needed require required requires');
syn('chase', 'chase chasing chased');
syn('win', 'win');
syn('won', 'won winner winners winning wins');
syn('NOT', 'not no never without');
syn('AFTER', 'after end');
syn('yettobat', 'yettobat');
syn('target', 'target');
syn('result', 'result outcome');
syn('left', 'left remaining remain remains');
syn('extra', 'extra extras');
syn('wide', 'wide wides');
syn('noball', 'noball noballs');
syn('bye', 'bye byes');
syn('legbye', 'legbye legbyes');
syn('stand', 'partnership partnerships stand');
syn('catch', 'catch catches caught');
syn('summary', 'summary summarise summarize update doing performing perform performed performance figures stats statistics status happening happened happen situation going overview card details');
syn('first', 'first 1st opening');
syn('last', 'last latest recent previous final');
syn('play', 'play plays playing played contesting');
syn('innings', 'innings inning');
syn('crease', 'crease middle');
syn('fifty', 'fifty fifties half-century 50s');
syn('century', 'century centuries hundred ton 100s');
syn('duck', 'duck ducks');

/** Cricket and everyday words that are clearly not people, so a capital letter doesn't make them a name. */
const NOT_NAMES = new Set(list(`
  powerplay drs review umpire keeper wicketkeeper captain fielder fielders slip gully cover point edge pitch crowd stadium toss weather t20 odi test
  super death middle early late good bad better more less than average percentage half full whole each every per both other another same different
  before since next if between percent worse
  second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th one two three five seven eight nine ten
  monday tuesday wednesday thursday friday saturday sunday january december ai question answer explain describe compare list name think`));

/** Words that change the question into one the code can't answer: refused, never rephrased away. */
const CHANGERS = new Set(list('average percentage percent half more less than every each other both another different same better worse compare before since next if between powerplay death middle early late second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th'));
export const changesMeaning = (w: string) => CHANGERS.has(w) || /n't$/.test(w);

const ORDINAL: Record<string, number> = {};
list('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth').forEach((w, i) => { ORDINAL[w] = i + 1; });
list('one two three four five six seven eight nine ten eleven twelve').forEach((w, i) => { ORDINAL[w] = i + 1; });
const toNumber = (w: string) => (/^\d+(st|nd|rd|th)?$/.test(w) ? parseInt(w, 10) : ORDINAL[w] ?? null);

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]; row[0] = i;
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

const STAT_WORDS = new Set(list('score run hit six four boundary wicket out take bowl bat face concede econ strike summary catch dot maiden lose play'));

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

  const clean = question.normalize('NFKC').replace(/[‘’`]/g, "'").replace(/'s\b/gi, ' ')
    .replace(/\bno[- ]balls?\b/gi, ' noball ').replace(/\bleg[- ]byes?\b/gi, ' legbye ').replace(/\bnon[- ]striker\b/gi, ' nonstriker ')
    .replace(/\bhalf[- ]centur(y|ies)\b/gi, ' fifty ').replace(/\bright now\b/gi, ' now ').replace(/\b(yet|still|left) to bat\b/gi, ' yettobat ').replace(/\b(?:v|vs|versus)\b\.?/gi, ' , ').replace(/\bas of now\b/gi, ' now ');
  const raw = clean.match(/[\p{L}\p{N}]+(?:[.'-][\p{L}\p{N}]+)*|,|&/gu) ?? [];
  const letters = raw.filter((w) => /^\p{L}/u.test(w));
  // Capital letters only mean "a name" when the rest of the question is in lower case.
  const capsMeanName = letters.filter((w) => /^\p{Lu}/u.test(w)).length <= Math.max(3, letters.length * 0.6);

  type Tok = { raw: string; w: string; kind: 'P' | 'T' | 'K' | 'U' | 'N' | 'sep'; ref?: string };
  const toks: Tok[] = raw.map((r) => {
    const w = r.toLowerCase();
    if (r === ',' || r === '&') return { raw: r, w, kind: 'sep' };
    if (partOf.has(w)) return { raw: r, w, kind: 'P', ref: partOf.get(w) };
    if (teamOf.has(w)) return { raw: r, w, kind: 'T', ref: teamOf.get(w) };
    if (SYN[w] || STOP.has(w) || NOT_NAMES.has(w)) return { raw: r, w, kind: 'K' };
    if (/^\d/.test(w)) return { raw: r, w, kind: 'N' };
    // A small spelling slip in a player's name (or a voice transcript): "Arjum", "Kartik".
    if (w.length >= 5) for (const [p, name] of partOf) if (p.length >= 5 && distance(w, p) <= (p.length >= 8 ? 2 : 1)) return { raw: r, w, kind: 'P', ref: name };
    return { raw: r, w, kind: 'U' };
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
    const next = toks[j + 1] ? SYN[toks[j + 1].w] : undefined;
    const beforeStat = !!next && STAT_WORDS.has(next);
    const capital = (t: Tok) => capsMeanName && /^\p{Lu}/u.test(t.raw) && toks.indexOf(t) > 0;
    if (names.size > 1) stranger = text;                                   // "Kabir Khan": two players' names mixed
    else if (unk.some(capital)) stranger = text;                           // "Virat Kohli", "Arjun Tendulkar", "RCB"
    else if (unk.length && beforeStat) stranger = text;                    // "did kohli score", "kohli runs"
    i = j;
  }

  // ---- which over, which innings ----
  const ws = toks.map((t) => t.w);
  const used = new Set<number>();
  let over: Parsed['over'] = null;
  let innings: Parsed['innings'] = null;
  let recentBalls: number | null = null;
  const extraWords: string[] = [];
  for (let i = 0; i < ws.length; i++) {
    const can = SYN[ws[i]];
    if (can === 'innings') {
      const p = ws[i - 1], n = ws[i + 1];
      const before = p === undefined ? null : toNumber(p), after = n === undefined ? null : toNumber(n);
      if (before === 1 || before === 2) { innings = before; used.add(i).add(i - 1); }
      else if (after === 1 || after === 2) { innings = after; used.add(i).add(i + 1); }
      else if (p === 'this' || p === 'current') { innings = 'current'; used.add(i).add(i - 1); }
    }
    // "the last 3 overs", "the last 12 balls", "the first 5 overs"
    const span = toNumber(ws[i + 1] ?? '');
    if (span !== null && span > 0 && !/(st|nd|rd|th)$/.test(ws[i + 1]) && /^(overs|balls|deliveries)$/.test(ws[i + 2] ?? '')) {
      if (can === 'last' && recentBalls === null) { recentBalls = span * (ws[i + 2] === 'overs' ? 6 : 1); used.add(i).add(i + 1).add(i + 2); continue; }
      if (can === 'first' && ws[i + 2] === 'overs') { over = span; extraWords.push('AFTER'); used.add(i).add(i + 1).add(i + 2); continue; }
    }
    // "after 5 overs"
    if (can === 'AFTER' && span !== null && ws[i + 2] === 'overs') { over = span; used.add(i + 1).add(i + 2); continue; }
    if (ws[i] === 'over') {
      const p = ws[i - 1], n = ws[i + 1] === 'number' || ws[i + 1] === 'no' ? ws[i + 2] : ws[i + 1];
      const after = n === undefined || /(st|nd|rd|th)$/.test(n) ? null : toNumber(n);
      const before = p === undefined ? null : toNumber(p);
      // "scored over 20 runs" means more than 20, not over number 20.
      if (after !== null && ['run', 'ball', 'wicket', 'six', 'four', 'boundary'].includes(SYN[ws[i + 2] ?? ''] ?? '')) { used.add(i); continue; }
      if (after !== null && !(before !== null && /(st|nd|rd|th|first|second|third)$/.test(p!))) { over = after; used.add(i).add(ws.indexOf(n!, i)); if (n !== ws[i + 1]) used.add(i + 1); }
      else if (before !== null && (/(st|nd|rd|th)$/.test(p!) || ORDINAL[p!])) { over = before; used.add(i).add(i - 1); }
      else if (p === 'this' || p === 'current') { over = 'this'; used.add(i).add(i - 1); }
      else if (SYN[p ?? ''] === 'last') { over = 'last'; used.add(i).add(i - 1); }
    }
  }

  const words = new Set<string>(extraWords);
  const unknown: string[] = [];
  const numbers: string[] = [];
  toks.forEach((t, i) => {
    if (used.has(i) || t.kind === 'P' || t.kind === 'T' || t.kind === 'sep') return;
    if (t.kind === 'N') { numbers.push(t.w); return; }
    if (SYN[t.w]) { words.add(SYN[t.w]); return; }
    if (STOP.has(t.w)) return;
    unknown.push(t.w);
  });

  const players = [...new Set(toks.filter((t) => t.kind === 'P').map((t) => t.ref!))];
  const firstP = toks.findIndex((t) => t.kind === 'P');
  let lastP = firstP; while (lastP >= 0 && toks[lastP + 1]?.kind === 'P') lastP++;
  return {
    players,
    teams: [...new Set(toks.filter((t) => t.kind === 'T').map((t) => t.ref!))],
    over, innings, words, unknown, numbers, stranger,
    asksWho: /\b(who|whom|which (batters?|batsm[ae]n|players?))\b/i.test(question),
    pluralOvers: toks.some((t, i) => t.w === 'overs' && !used.has(i)), recentBalls,
    playerDismisses: firstP > 0 && SYN[ws[lastP + 1] ?? ''] === 'out' && /^(who|whom|which)$/.test(ws.find((w) => w !== 'and') ?? ''),
  };
}
