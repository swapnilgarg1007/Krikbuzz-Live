import type { Ball } from '../cricket/types.js';
import {
  at,
  batLine,
  bowlersWicket,
  bowlLine,
  conceded,
  count,
  counted,
  type Ctx,
  dismissalLine,
  fits,
  joinNames,
  overList,
  oversFrom,
  plural,
  scoreAt,
  standBalls,
  verdict,
} from './ask-facts.js';
import { roster } from './ask-parse.js';

/** Answers about one named player, or two. Null means "not a question this code knows". */

const WICKET_WORDS = '(?:out|take|bowl(?! to\\b)|catch|stumped|runout|lbw)';
/** "who took the wicket of P", "who got P out", "who was P dismissed by": P is the batter. */
const asksWhoGotHim = (sh: string) =>
  new RegExp(
    `^(?:by )?(?:who|whom|kisne|which (?:bowler|player|fielder))(?: got)? ${WICKET_WORDS}\\b(?: wicket)?(?: for)? P\\b(?! ${WICKET_WORDS})`,
  ).test(sh) ||
  /^(?:who|which (?:bowler|player)) (?:got|take) P (?:out|wicket)\b/.test(sh) ||
  new RegExp(`\\bP ${WICKET_WORDS} (?:by|to|off)\\b|\\bP (?:kisne|who) out\\b`).test(sh);
/** "who has P dismissed", "whose wickets did P take": P is the bowler (or the fielder). */
const asksWhoHeGot = (sh: string) =>
  (new RegExp(`(?:^| )(?:who|whom|whose wicket|batter|player|kisko) P ${WICKET_WORDS}\\b(?! (?:by|to|off)\\b)`).test(sh) ||
    /\bP kisko out\b/.test(sh)) &&
  !/\bgot P\b/.test(sh);
const asksHowOut = (sh: string) => /\b(?:how|when|kaise|kab)\b/.test(sh) && /\b(?:out|lose|runout|stumped|lbw)\b/.test(sh);

export function aboutPlayer(name: string, c: Ctx): string | null {
  const { s, p } = c;
  const w = p.words;
  const team = roster(s).get(name)!;
  if (p.compares) return null;
  const bat = s.innings.flatMap((i) => i.batters).find((b) => b.name === name);
  const bowl = s.innings.flatMap((i) => i.bowlers).find((b) => b.name === name);
  const batInn = s.innings.find((i) => i.batters.some((b) => b.name === name))?.innings;
  const bowlInn = s.innings.find((i) => i.bowlers.some((b) => b.name === name))?.innings;
  const inn = p.innings === 'current' ? c.cur.innings : p.innings;
  const has = (...xs: string[]) => xs.some((x) => w.has(x));
  const batting = c.balls.filter((b) => b.batter === name),
    bowling = c.balls.filter((b) => b.bowler === name);
  const notBatted = `${name} hasn't batted yet in this match.`,
    notBowled = `${name} hasn't bowled yet in this match.`;
  const batted = (text: string) => {
    if (!bat) return notBatted;
    c.from(batting);
    return text;
  };
  const bowled = (text: string) => {
    if (!bowl) return notBowled;
    c.from(bowling);
    return text;
  };
  const OUT = [
    'out',
    'take',
    'bowl',
    'bowler',
    'catch',
    'stumped',
    'runout',
    'lbw',
    'wicket',
    'lose',
    'bat',
    'batter',
    'player',
    'summary',
  ];

  // "Was Desai caught?", "Was he out lbw?": how he was out, yes or no. (Not "how many has Desai caught".)
  const way = /^(?:P )?P?(?:out )?(catch|bowl|lbw|stumped|runout)(?: out)?$/.exec(p.shape)?.[1];
  if (
    way &&
    !p.howMany &&
    /^\W*(?:was|is|were|got|did)\b/.test(p.asked) &&
    (way !== 'bowl' || /\bbowled\b/.test(p.asked)) &&
    fits(w, [way], ['out'])
  ) {
    if (!bat) return notBatted;
    const kind = { catch: 'caught', bowl: 'bowled', lbw: 'lbw', stumped: 'stumped', runout: 'run out' }[way];
    return `${c.balls.some((b) => b.wicket && (b.dismissed ?? b.batter) === name && b.wicketKind === kind) ? 'Yes' : 'No'}: ${dismissalLine(name, c)}`;
  }

  if (/^(?:which|what) over P bowl$/.test(p.shape) && fits(w, ['over', 'bowl'])) {
    const mine = oversFrom(bowling);
    return bowled(
      mine.length
        ? `${name} bowled ${overList(mine.map((o) => o.over + 1))} of the ${mine[0].team} innings.`
        : `${name} hasn't bowled yet.`,
    );
  }

  // ---- who got him out, who did he get out, how, when ----
  if (fits(w, [], OUT) && !p.numbers.length && !p.threshold && p.over === null) {
    if (!p.howMany && asksWhoGotHim(p.shape)) return dismissalLine(name, c);
    if (asksWhoHeGot(p.shape) && c.balls.length) {
      const [mine, none]: [Ball[], string] = has('catch')
        ? [c.balls.filter((b) => b.wicketKind === 'caught' && b.fielder === name), `${name} hasn't taken a catch yet in this match.`]
        : has('stumped', 'runout')
          ? [
              c.balls.filter((b) => b.wicketKind === (has('stumped') ? 'stumped' : 'run out') && b.fielder === name),
              `${name} hasn't ${has('stumped') ? 'stumped' : 'run out'} anyone yet in this match.`,
            ]
          : [bowling.filter(bowlersWicket), bowl ? `${name} hasn't taken a wicket yet in this match.` : notBowled];
      c.from(mine);
      const names = joinNames(mine.map((b) => (has('catch', 'stumped', 'runout') ? b.dismissed! : `${b.dismissed} (${b.wicketKind})`)));
      return mine.length
        ? `${name} has ${has('catch') ? 'caught' : has('stumped') ? 'stumped' : has('runout') ? 'run out' : 'dismissed'} ${names}.`
        : none;
    }
    if (!p.howMany && asksHowOut(p.shape)) return dismissalLine(name, c);
  }
  if (/^(?:which|what) (?:over|ball) P (?:out|lose|bowl|catch)\b/.test(p.shape) && fits(w, ['out'], ['over', 'ball', 'lose', 'wicket'])) {
    return dismissalLine(name, c);
  }
  // "What was the score when Rohan Desai got out?"
  if (/\bscore\b.*\bwhen P\b|\bwhen P\b.*\bscore\b/.test(p.shape) && fits(w, ['score'], ['out', 'lose', 'wicket', 'team', 'run'])) {
    const b = c.balls.find((x) => x.wicket && (x.dismissed ?? x.batter) === name);
    if (!b) return dismissalLine(name, c);
    c.from(c.balls.filter((x) => x.innings === b.innings && x.seq <= b.seq));
    return `${b.battingTeam} were ${scoreAt(b, c)} when ${name} was out, at ball ${at(b).replace('ball ', '')}.`;
  }

  // "What was the run rate when P got out?": only what is handled above. Never the answer to half of the question.
  if (/\S .*\bwhen P\b/.test(p.shape) && !/^(?:what )?(?:score )?when P (?:hit |take )?(?:first|last)\b/.test(p.shape)) return null;

  // "Did Gokul Rajan take 2 wickets?", "Did Rao hit more than 3 sixes?", "Did Shah score 17 off 15?"
  if (
    !p.howMany &&
    p.numbers.length === 2 &&
    bat &&
    /\b\d+ (?:off|from|in) \d+\b/.test(p.asked) &&
    fits(w, [], ['run', 'score', 'hit', 'ball'])
  )
    return batted(`${bat.runs === Number(p.numbers[0]) && bat.balls === Number(p.numbers[1]) ? 'Yes' : 'No'}: ${batLine(bat)}.`);
  if (!p.howMany && (p.threshold || p.numbers.length === 1)) {
    const claim: [need: string[], more: string[], side: 'bat' | 'bowl', value: number][] = [
      [['six'], ['hit', 'score'], 'bat', bat?.sixes ?? 0],
      [['four'], ['hit', 'score'], 'bat', bat?.fours ?? 0],
      [['boundary'], ['hit', 'score'], 'bat', (bat?.fours ?? 0) + (bat?.sixes ?? 0)],
      [['ball'], ['face', 'play', 'take'], 'bat', bat?.balls ?? 0],
      [['wicket'], ['take', 'bowl', 'bowler', 'player'], 'bowl', bowl?.wickets ?? 0],
      [['concede'], ['run', 'bowl'], 'bowl', bowl?.runs ?? 0],
      [['over'], ['bowl'], 'bowl', Math.floor((bowl?.legalBalls ?? 0) / 6)],
    ];
    const hit = claim.find(([need, more]) => fits(w, need, more)),
      yes =
        hit && verdict(p, hit[3], !!s.result || (hit[2] === 'bat' ? !!bat?.out || batInn !== c.cur.innings : bowlInn !== c.cur.innings));
    if (hit && yes) return hit[2] === 'bat' ? batted(`${yes}: ${bat && batLine(bat)}.`) : bowled(`${yes}: ${bowl && bowlLine(bowl)}.`);
  }

  // "Did Kabir Shah score 50?", "...more than 40?": yes or no, with the real figure. The fan's number is never repeated.
  if (p.threshold)
    return bat && fits(w, [], ['run', 'score', 'hit'])
      ? batted(`${bat.runs >= p.threshold.min && bat.runs <= p.threshold.max ? 'Yes' : 'No'}: ${batLine(bat)}.`)
      : null;
  if (p.numbers.length) {
    if (p.numbers.length > 1 || !bat || !/^\d+$/.test(p.numbers[0]) || !fits(w, [], ['run', 'score', 'hit'])) return null;
    const n = Number(p.numbers[0]); // "did he score 20?" when he has 38: a plain no would mislead
    return batted(`${n === bat.runs ? 'Yes' : n < bat.runs ? 'More than that' : 'No'}: ${batLine(bat)}.`);
  }
  for (const [k, ok] of [
    ['fifty', (r: number) => r >= 50 && r < 100],
    ['century', (r: number) => r >= 100],
  ] as const) {
    if (fits(w, [k], ['score', 'hit', 'run'])) return batted(`${bat && ok(bat.runs) ? 'Yes' : 'No'}: ${bat && batLine(bat)}.`);
  }
  if (fits(w, ['duck'], ['score', 'out'])) return batted(`${bat?.out && bat.runs === 0 ? 'Yes' : 'No'}: ${bat && batLine(bat)}.`);
  if (fits(w, ['yettobat'], ['batter'])) return bat ? batted(`${name} has batted: ${batLine(bat)}.`) : notBatted;

  if (fits(w, ['team'], ['play', 'bat', 'bowl', 'playfor', 'squad', 'player']) || fits(w, ['playfor'], ['team'])) {
    c.from([]);
    return `${name} plays for ${team}.`;
  }
  if (w.size === 0 && /^who P$/.test(p.shape))
    return `${name} plays for ${team}. ${bat ? batted(`${batLine(bat)}.`) : bowl ? bowled(`${bowlLine(bowl)}.`) : notBatted}`;

  // ---- who he batted with ----
  if (fits(w, ['partner'], ['bat', 'stand']) || (/\bbat with P\b/.test(p.shape) && fits(w, ['bat'], ['batter', 'player']))) {
    const mine = s.innings.flatMap((i) => i.partnerships).filter((x) => x.batters.includes(name));
    if (!bat) return notBatted;
    c.from(c.balls.filter((b) => b.batter === name || b.nonStriker === name));
    return mine.length
      ? `${name} has batted with ${joinNames(mine.map((x) => `${x.batters.find((n) => n !== name)} (${plural(x.runs, 'run')}${x.active && !s.result ? ', still together' : ''})`))}.`
      : null;
  }
  // ---- who bowled to him ----
  if (/\bbowl to P\b|\bwhich bowler P face\b/.test(p.shape) && fits(w, [], ['bowl', 'bowler', 'face'])) {
    const faced = [...new Set(batting.map((b) => b.bowler))];
    return batted(
      faced.length
        ? `${name} has faced ${joinNames(faced.map((n) => `${n} (${plural(batting.filter((b) => b.bowler === n && b.extraType !== 'wd').length, 'ball')})`))}.`
        : `${name} hasn't faced a ball yet.`,
    );
  }

  // One over of a player's match.
  if (p.over !== null) {
    if (!fits(w, [], ['run', 'score', 'hit', 'concede', 'bowl', 'six', 'four', 'wicket', 'take', 'ball', 'face']) || !c.scoped.length)
      return null;
    const n = c.scoped[0].over + 1,
      inOver = (xs: Ball[]) => xs.filter((b) => c.scoped.includes(b));
    if (has('concede', 'wicket', 'take', 'bowl')) {
      const mine = inOver(bowling);
      if (!mine.length) return `${name} didn't bowl over ${n}.`;
      c.from(mine);
      for (const k of ['six', 'four']) if (has(k)) return `${name} was hit for ${counted(count(mine, k), k)} in over ${n}.`;
      return `${name} bowled over ${n}: ${plural(
        mine.reduce((t, b) => t + conceded(b), 0),
        'run',
      )} conceded, ${plural(mine.filter(bowlersWicket).length, 'wicket')}.`;
    }
    const mine = inOver(batting);
    if (!mine.length) return `${name} didn't face a ball in over ${n}.`;
    c.from(mine);
    for (const k of ['six', 'four']) if (has(k)) return `${name} hit ${counted(count(mine, k), k)} in over ${n}.`;
    return `${name} scored ${plural(
      mine.reduce((t, b) => t + b.runsBat, 0),
      'run',
    )} off ${plural(mine.filter((b) => b.extraType !== 'wd').length, 'ball')} in over ${n}.`;
  }

  // First / last six, four or wicket.
  for (const which of ['first', 'last'] as const) {
    if (!w.has(which)) continue;
    const kind = (['six', 'four', 'wicket'] as const).find((k) => w.has(k));
    if (!kind || !fits(w, [which, kind], ['hit', 'take', 'ball', 'score']) || !c.balls.length) return null;
    const xs = kind === 'wicket' ? bowling.filter(bowlersWicket) : batting.filter((b) => b.runsBat === (kind === 'six' ? 6 : 4));
    const b = which === 'first' ? xs[0] : xs.at(-1);
    if (kind === 'wicket' && !bowl) return notBowled;
    if (kind !== 'wicket' && !bat) return notBatted;
    if (!b)
      return kind === 'wicket' ? `${name} hasn't taken a wicket yet in this match.` : `${name} hasn't hit a ${kind} yet in this match.`;
    c.from([b]);
    return kind === 'wicket'
      ? `${name}'s ${which} wicket was ${b.dismissed} (${b.wicketKind}), at ${at(b)}, with the score on ${scoreAt(b, c)}.`
      : `${name}'s ${which} ${kind} came off ${b.bowler}, at ${at(b)}, taking the score to ${scoreAt(b, c)}.`;
  }

  if (fits(w, ['catch'], ['take', 'hit']) && c.balls.length) {
    const mine = c.balls.filter((b) => b.wicketKind === 'caught' && b.fielder === name);
    c.from(mine);
    return `${name} has taken ${plural(mine.length, 'catch')}${mine.length ? ` (${joinNames(mine.map((b) => b.dismissed!))})` : ''}.`;
  }
  // "Who hit Gokul Rajan for six?"
  if (/\bhit P\b/.test(p.shape) && p.asksWho && (fits(w, ['hit', 'six']) || fits(w, ['hit', 'four']))) {
    const k = has('six') ? 'six' : 'four',
      mine = bowling.filter((b) => b.runsBat === (k === 'six' ? 6 : 4));
    if (!bowl) return notBowled;
    c.from(mine);
    return mine.length
      ? `${joinNames([...new Set(mine.map((b) => b.batter))])} ${new Set(mine.map((b) => b.batter)).size > 1 ? 'have' : 'has'} hit ${name} for ${k}.`
      : `Nobody has hit ${name} for ${k} yet.`;
  }

  // ---- bowling ----
  const aboutBowling =
    has('econ', 'concede', 'maiden', 'over', 'wide', 'noball', 'bowl', 'bowler', 'EXPENSIVE', 'ECONOMICAL') ||
    (has('wicket') && !has('lose')) ||
    (has('dot') && !has('face') && !has('play') && !bat);
  if (aboutBowling) {
    if (inn && bowlInn && inn !== bowlInn) return `${name} hasn't bowled in innings ${inn}.`;
    const B = ['bowl', 'bowler', 'take', 'concede', 'hit', 'score'];
    for (const k of ['six', 'four', 'boundary'])
      if (fits(w, [k, 'concede'], B)) return bowled(`${name} has been hit for ${counted(count(bowling, k), k)}.`);
    if (
      fits(w, ['wicket'], [...B, 'summary', 'innings']) ||
      fits(w, ['econ'], ['rate', 'bowl']) ||
      fits(w, ['bowl'], ['summary', 'over', 'score', 'wicket', 'econ', 'rate', 'bowler', 'innings']) ||
      fits(w, ['concede'], ['run', 'bowl', 'bowler']) ||
      fits(w, ['over'], ['bowl']) ||
      fits(w, ['run', 'concede'], B) ||
      fits(w, ['bowler'], ['summary']) ||
      fits(w, [], ['EXPENSIVE', 'ECONOMICAL', 'bowler', 'bowl', 'BEST', 'WORST'])
    ) {
      const v = bowling.filter(bowlersWicket).map((b) => b.dismissed!);
      return bowl ? bowled(`${bowlLine(bowl)}${has('wicket') && v.length ? `. Out: ${joinNames(v)}` : ''}.`) : notBowled;
    }
    if (!c.balls.length) return null;
    if (fits(w, ['ball', 'bowl']))
      return bowled(`${name} has bowled ${plural(bowl?.legalBalls ?? 0, 'legal ball')} (${bowl?.overs} overs).`);
    if (fits(w, ['maiden'], ['over', 'bowl']))
      return bowled(`${name} has bowled ${plural(oversFrom(bowling).filter((o) => o.legal === 6 && o.conceded === 0).length, 'maiden')}.`);
    for (const k of ['wide', 'noball', 'dot'])
      if (fits(w, [k], ['ball', 'bowl', 'concede'])) return bowled(`${name} has bowled ${counted(count(bowling, k), k)}.`);
    if (fits(w, ['extra'], ['ball', 'bowl', 'concede', 'run']))
      return bowled(`${name} has bowled ${counted(count(bowling, 'wide'), 'wide')} and ${counted(count(bowling, 'noball'), 'noball')}.`);
    return null;
  }

  // ---- batting ----
  if (inn && batInn && inn !== batInn) return `${name} hasn't batted in innings ${inn}.`;
  if (
    fits(w, ['bat']) ||
    fits(w, ['out'], ['bat', 'lose', 'wicket', 'summary', 'NOT', 'runout']) ||
    fits(w, ['runout'], ['bat']) ||
    fits(w, ['lose', 'wicket'], ['bat']) ||
    fits(w, ['lose'])
  ) {
    if (has('runout') && bat?.out)
      return `${c.balls.some((b) => b.wicketKind === 'run out' && b.dismissed === name) ? 'Yes' : 'No'}: ${dismissalLine(name, c)}`;
    if (bat?.out && !has('bat')) return dismissalLine(name, c);
    return bat
      ? batted(`${name} is ${bat.out ? `out, ${bat.howOut}, after scoring` : 'not out, on'} ${bat.runs} off ${plural(bat.balls, 'ball')}.`)
      : notBatted;
  }
  for (const k of ['dot', 'single', 'two', 'three'])
    if (fits(w, [k], ['ball', 'face', 'play', 'take', 'hit', 'score', 'run']) && c.balls.length)
      return batted(`${name} has ${k === 'dot' ? 'faced' : 'taken'} ${counted(count(batting, k), k)}.`);
  if (fits(w, ['six'], ['hit', 'score'])) return batted(`${name} has hit ${plural(bat?.sixes ?? 0, 'six')}.`);
  if (fits(w, ['boundary'], ['hit', 'score', 'ball']) && p.howMany)
    return batted(
      `${name} has hit ${counted((bat?.fours ?? 0) + (bat?.sixes ?? 0), 'boundary')}: ${plural(bat?.fours ?? 0, 'four')} and ${plural(bat?.sixes ?? 0, 'six')}.`,
    );
  if (fits(w, ['four'], ['hit', 'score']) || fits(w, ['boundary'], ['hit', 'score', 'ball']) || fits(w, ['six', 'four'], ['hit', 'score']))
    return batted(`${name} has hit ${plural(bat?.fours ?? 0, 'four')} and ${plural(bat?.sixes ?? 0, 'six')}.`);
  if (fits(w, ['strike', 'rate'], ['bat', 'score']))
    return batted(`${name} is striking at ${bat?.strikeRate} (${bat?.runs} off ${bat?.balls}).`);
  if (fits(w, ['strike']) || fits(w, ['crease'], ['bat', 'batter'])) {
    const on = !s.result && c.cur.striker === name,
      there = !s.result && (on || c.cur.nonStriker === name);
    if (on) return `Yes, ${name} is on strike.`;
    if (there)
      return has('strike') ? `No, ${name} is at the non-striker's end.` : `Yes, ${name} is at the crease, at the non-striker's end.`;
    return `No, ${name} isn't at the crease.${bat?.out ? ` ${dismissalLine(name, c)}` : bat ? ` ${batted(`${batLine(bat)}.`)}` : ''}`;
  }
  if (fits(w, ['ball'], ['face', 'play', 'bat'])) return batted(`${name} has faced ${plural(bat?.balls ?? 0, 'ball')}.`);
  if (fits(w, [], ['run', 'score', 'hit', 'summary', 'bat', 'batter', 'play', 'ball', 'face', 'innings', 'player', 'scorer', 'left'])) {
    if (has('left') && !has('bat', 'play')) return null;
    if (bat) {
      c.from(bowl && has('summary') ? [...batting, ...bowling] : batting);
      return `${batLine(bat)}${bowl && has('summary') ? `. ${bowlLine(bowl)}` : ''}.`;
    }
    if (bowl) return has('run', 'score', 'hit', 'bat', 'batter') ? notBatted : bowled(`${bowlLine(bowl)}.`);
    return `${name} hasn't batted or bowled yet in this match.`;
  }
  return null;
}

/** "What was Mehta's score when Desai got out?": [Mehta, Desai], or null. */
const GONE = '(?:out|lose(?: wicket)?|catch|bowl|stumped|runout|lbw)',
  HAD = '(?: (?:run|score|hit|face|bat|bowl|play|ball|strike|rate|six|four|boundary|summary|wicket|take|concede|econ))*';
const whenOut = (shape: string, [x, y]: string[]): [string, string] | null =>
  new RegExp(`^(?:what |how many |how much )?(?:(?:run|score|ball|six|four|boundary|wicket) )*P${HAD} when P ${GONE}$`).test(shape)
    ? [x, y]
    : new RegExp(`^when P ${GONE} (?:what |how many |how much )?(?:(?:run|score|ball|six|four|boundary|wicket) )*P${HAD}$`).test(shape)
      ? [y, x]
      : null;
/** What one had done at the moment the other was out, from the balls up to that one. */
function atHisWicket(name: string, gone: string, c: Ctx): string {
  const b = c.balls.find((q) => q.wicket && (q.dismissed ?? q.batter) === gone);
  if (!b) return dismissalLine(gone, c); // still batting, or not in yet
  const before = c.balls.filter((q) => q.innings === b.innings && q.seq <= b.seq),
    then = `when ${gone} was out, at ${at(b)} (${scoreAt(b, c)})`;
  if (roster(c.s).get(name) !== b.battingTeam) {
    if (c.p.words.has('run') || c.p.words.has('score') || c.p.words.has('bat'))
      return `${name} plays for ${roster(c.s).get(name)}, who were bowling ${then}.`;
    const mine = before.filter((q) => q.bowler === name);
    if (!mine.length) return `${name} hadn't bowled yet ${then}.`;
    c.from(mine);
    const legal = mine.filter((q) => q.legal).length;
    return `${name} had ${plural(mine.filter(bowlersWicket).length, 'wicket')} for ${plural(
      mine.reduce((n, q) => n + conceded(q), 0),
      'run',
    )} in ${Math.floor(legal / 6)}.${legal % 6} overs ${then}.`;
  }
  const mine = before.filter((q) => q.batter === name),
    out = before.find((q) => q.wicket && (q.dismissed ?? q.batter) === name),
    runs = mine.reduce((n, q) => n + q.runsBat, 0),
    faced = mine.filter((q) => q.extraType !== 'wd').length;
  if (!before.some((q) => q.batter === name || q.nonStriker === name)) return `${name} hadn't come in yet ${then}.`;
  c.from([...mine.filter((q) => q !== b), b]);
  const has = `${runs} off ${plural(faced, 'ball')} (${counted(count(mine, 'four'), 'four')}, ${counted(count(mine, 'six'), 'six')})`;
  return out && out !== b ? `${name} was already out ${then}, for ${has}.` : `${name} had ${has} ${then}.`;
}

/** Two players: one against the other, together, or side by side. */
export function aboutPair([x, y]: string[], c: Ctx): string | null {
  const { s, p } = c;
  const w = p.words,
    r = roster(s),
    has = (...xs: string[]) => xs.some((k) => w.has(k));
  if (p.numbers.length || p.threshold || p.over !== null) return null;
  const moment = whenOut(p.shape, [x, y]);
  if (moment && c.balls.length) return atHisWicket(...moment, c);
  if (/\b(?:when|while|AFTER|before|until|till|since|time)\b/.test(p.shape)) return null; // one's figures and the other's would be another question
  const teammates = r.get(x) === r.get(y);
  if (!teammates && fits(w, ['stand'], ['partner', 'run', 'score', 'bat', 'play']))
    return `${x} and ${y} play for different teams, so they haven't batted together.`;
  if (teammates && /\b(?:face|score|hit|take)\b.* (?:from|off|against) P\b|\bP (?:out|bowl to|concede to) P\b/.test(p.shape))
    return `${x} and ${y} both play for ${r.get(x)}, so neither has bowled to the other.`;

  if (
    teammates &&
    fits(w, [], ['stand', 'partner', 'run', 'score', 'bat', 'play']) &&
    (has('stand', 'partner') || /\b(?:together|between)\b/.test(p.shape))
  ) {
    const both = s.innings.flatMap((i) => i.partnerships).find((q) => [x, y].every((n) => q.batters.includes(n)));
    if (!both) return `${x} and ${y} haven't batted together in this match.`;
    c.from(standBalls(c.balls, [x, y]));
    return `${both.batters.join(' and ')} ${both.active ? 'have put on' : 'put on'} ${plural(both.runs, 'run')} off ${plural(both.balls, 'ball')}.`;
  }
  // "Was Desai stumped by Babu?", "Did Babu catch Desai?": the fielder, not somebody who bowled to him
  const way = /\bP (catch|stumped|runout|bowl) by P\b/.exec(p.shape)?.[1] ?? /^P (catch|stumped|runout) P\b/.exec(p.shape)?.[1];
  if (way && !p.howMany && fits(w, [way], ['out'])) {
    const [who, by] = /\bby P\b/.test(p.shape) ? [x, y] : [y, x],
      b = c.balls.find((q) => q.wicket && (q.dismissed ?? q.batter) === who);
    const kind = { catch: 'caught', stumped: 'stumped', runout: 'run out', bowl: 'bowled' }[way];
    return `${b && b.wicketKind === kind && (way === 'bowl' ? b.bowler : (b.fielder ?? b.bowler)) === by ? 'Yes' : 'No'}: ${dismissalLine(who, c)}`;
  }
  // "runs scored by A off B", "has B dismissed A", "A against B"
  const facing = /\b(?:off|against|from|by|to|face|out|hit|bowl|concede|gets?|got|take)\b/.test(p.shape) && !/\bP P\b/.test(p.shape);
  if (!teammates && !p.compares && facing) {
    if (
      !fits(
        w,
        [],
        [
          'run',
          'score',
          'hit',
          'ball',
          'face',
          'out',
          'wicket',
          'take',
          'six',
          'four',
          'boundary',
          'dot',
          'bat',
          'bowl',
          'summary',
          'concede',
          'strike',
          'rate',
          'batter',
          'bowler',
          'play',
          'catch',
          'stumped',
          'lbw',
          'lose',
        ],
      ) ||
      !c.balls.length
    )
      return null;
    // Who is the batter? "runs A scored off B": A. "has B dismissed A": A. In "A against B" both may have bowled to the other.
    const bowlerFirst =
      /\bP (?:out|take|gets?|got|bowl|concede|catch|stumped|lbw)\b(?! (?:by|to|off|from)\b)|\bP (?:bowl|concede) to\b/.test(p.shape);
    const ways =
      /\bP against P\b/.test(p.shape) && !w.size
        ? [
            [x, y],
            [y, x],
          ]
        : [bowlerFirst ? [y, x] : [x, y]];
    const lines: string[] = [],
      met: Ball[] = [];
    for (const [a, b] of ways) {
      const mine = c.balls.filter((q) => q.batter === a && q.bowler === b);
      if (!mine.length) continue;
      met.push(...mine);
      const gone = mine.find(bowlersWicket);
      const line = `${a} has ${plural(
        mine.reduce((n, q) => n + q.runsBat, 0),
        'run',
      )} off ${plural(mine.filter((q) => q.extraType !== 'wd').length, 'ball')} from ${b} (${counted(count(mine, 'four'), 'four')}, ${counted(count(mine, 'six'), 'six')})`;
      const out = gone ? `${b} dismissed ${a} (${gone.wicketKind})` : `${b} hasn't dismissed ${a}`;
      lines.push(
        has('out', 'wicket', 'take', 'lose', 'catch', 'stumped', 'lbw') && !has('run', 'score')
          ? `${gone ? 'Yes' : 'No'}, ${out}. ${line}.`
          : `${line}; ${out}.`,
      );
    }
    c.from(met);
    return lines.length ? lines.join(' ') : `${ways[0][0]} hasn't faced ${ways[0][1]} yet in this match.`;
  }
  if (
    p.compares ||
    (has('MOST', 'BEST') &&
      fits(w, [], ['MOST', 'BEST', 'run', 'score', 'six', 'four', 'wicket', 'take', 'hit', 'batter', 'bowler', 'strike', 'rate', 'econ']))
  )
    return compare(x, y, c);
  if (has('LEAST', 'WORST', 'EXPENSIVE', 'ECONOMICAL')) return null;
  const each = [x, y].map((n) => aboutPlayer(n, c));
  if (!each.every(Boolean)) return null;
  c.from(c.balls.filter((b) => [x, y].some((n) => b.batter === n || b.bowler === n)));
  return each.join(' ');
}

function compare(x: string, y: string, c: Ctx): string | null {
  const w = c.p.words,
    bats = c.s.innings.flatMap((i) => i.batters),
    bowls = c.s.innings.flatMap((i) => i.bowlers);
  const bat = [x, y].map((n) => bats.find((b) => b.name === n)),
    bowl = [x, y].map((n) => bowls.find((b) => b.name === n));
  const OPT = ['score', 'hit', 'take', 'MOST', 'BEST', 'batter', 'bowler', 'player', 'bat', 'bowl', 'play', 'summary'];
  const bowling = w.has('wicket') || w.has('econ') || w.has('bowler') || w.has('bowl') || w.has('concede');
  // "Compare Patil and Subramanian": two bowlers, or one of each. What each of them has done, then.
  if (bat.some((b) => !b) && fits(w, [], ['MOST', 'BEST', 'player', 'play', 'summary'])) {
    c.from(c.balls.filter((b) => [x, y].some((n) => b.batter === n || b.bowler === n)));
    const both = bowl.every(Boolean);
    return `${[x, y].map((n, k) => (bowl[k] && (both || !bat[k]) ? bowlLine(bowl[k]) : bat[k] ? batLine(bat[k]) : `${n} hasn't batted or bowled yet in this match`)).join('. ')}.`;
  }
  const lines = bowling ? bowl : bat;
  const missing = lines.findIndex((l) => !l);
  if (missing >= 0) return `${[x, y][missing]} hasn't ${bowling ? 'bowled' : 'batted'} yet in this match.`;
  c.from(c.balls.filter((b) => [x, y].includes(bowling ? b.bowler : b.batter)));
  const versus = (v: number[], what: string) =>
    v[0] === v[1]
      ? `${x} and ${y} are level on ${v[0]} ${what}.`
      : v[0] > v[1]
        ? `${x} has more ${what}: ${v[0]} to ${y}'s ${v[1]}.`
        : `${y} has more ${what}: ${v[1]} to ${x}'s ${v[0]}.`;
  const B = bat as NonNullable<(typeof bat)[number]>[],
    W = bowl as NonNullable<(typeof bowl)[number]>[];
  if (fits(w, ['wicket'], OPT))
    return versus(
      W.map((b) => b.wickets),
      'wickets',
    );
  if (fits(w, ['six'], OPT))
    return versus(
      B.map((b) => b.sixes),
      'sixes',
    );
  if (fits(w, ['four'], OPT))
    return versus(
      B.map((b) => b.fours),
      'fours',
    );
  if (fits(w, ['boundary'], OPT))
    return versus(
      B.map((b) => b.fours + b.sixes),
      'boundaries',
    );
  if (fits(w, ['ball'], [...OPT, 'face']))
    return versus(
      B.map((b) => b.balls),
      'balls faced',
    );
  if (fits(w, ['strike', 'rate'], OPT)) return `Strike rates: ${x} ${B[0].strikeRate}, ${y} ${B[1].strikeRate}.`;
  if (fits(w, ['econ'], ['rate', ...OPT]) || fits(w, ['bowler'], OPT) || fits(w, ['bowl'], OPT))
    return `${bowlLine(W[0])}. ${bowlLine(W[1])}.`;
  if (fits(w, ['run'], OPT) || fits(w, ['score'], OPT))
    return versus(
      B.map((b) => b.runs),
      'runs',
    );
  return fits(w, [], OPT) ? `${batLine(B[0])}. ${batLine(B[1])}.` : null;
}
