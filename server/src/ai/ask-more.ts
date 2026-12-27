import { neededRate, type InningsCard } from '../cricket/scorecard.js';
import type { Ball } from '../cricket/types.js';
import { battingOrder } from '../cricket/squads.js';
import { ballNumber } from '../cricket/types.js';
import {
  batLine,
  bowlLine,
  bowlersWicket,
  CHASE_NOT_STARTED,
  conceded,
  count,
  COUNTED,
  counted,
  type Ctx,
  equation,
  fits,
  isDot,
  joinNames,
  leaders,
  overName,
  oversFrom,
  plural,
  scoreAt,
  standBalls,
  total,
  verdict,
  wicketsIn,
} from './ask-facts.js';

/**
 * Parts and shares of a match: a stretch of overs, the score at a wicket, how wickets
 * fell, runs in boundaries, percentages, gaps between the teams. Asked before the general
 * answers in ask-match.ts. Null means "not a question this code knows".
 */

const pct = (part: number, whole: number) => (whole ? `${Math.round((part * 100) / whole)}%` : '0%');
const nthName = (n: number) =>
  ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n] ?? `${n}th`;
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
const legal = (balls: Ball[]) => balls.filter((b) => b.legal).length;
const rate = (runs: number, balls: number) => (balls ? Math.round((runs * 600) / balls) / 100 : 0);
const WAYS: [kind: string, label: string][] = [
  ['caught', 'caught'],
  ['bowled', 'bowled'],
  ['lbw', 'lbw'],
  ['run out', 'run out'],
  ['stumped', 'stumped'],
];
/** "3 caught, 1 bowled". */
const waysOut = (wickets: Ball[]) =>
  WAYS.map(([k, label]) => [wickets.filter((b) => b.wicketKind === k).length, label] as const)
    .filter(([n]) => n)
    .sort((a, b) => b[0] - a[0])
    .map(([n, label]) => `${n} ${label}`)
    .join(', ');

/** "Have Chennai lost 3 wickets?", "Did Mumbai hit more than 5 sixes?" */
export function teamClaim(c: Ctx): string | null {
  const { p, s, cur } = c,
    w = p.words,
    i = s.innings.find((x) => x.battingTeam === p.teams[0]);
  if (p.howMany || p.asksWho || p.over !== null || p.span || p.nth !== null || p.innings !== null) return null;
  const claim: [need: string[], more: string[], value: number][] = i
    ? [
        [['six'], ['hit', 'score'], i.sixes],
        [['four'], ['hit', 'score'], i.fours],
        [['boundary'], ['hit', 'score'], i.fours + i.sixes],
        [['wicket', 'lose'], [], i.wickets],
        [[], ['run', 'score', 'hit'], i.runs],
      ]
    : [];
  const hit = claim.find(([need, more]) => fits(w, need, more) && w.size),
    over = !!i && (!!s.result || i.innings !== cur.innings),
    yes = hit && verdict(p, hit[2], over);
  if (!yes || !i) return null;
  c.from(c.balls.filter((b) => b.innings === i.innings));
  return `${yes}: ${i.battingTeam} ${over ? 'made' : 'are'} ${i.runs}/${i.wickets} in ${i.overs} overs, with ${plural(i.fours, 'four')} and ${plural(i.sixes, 'six')}.`;
}

export function moreAboutMatch(c: Ctx): string | null {
  const { s, p, cur, inns, bats, bowls, scoped, where } = c;
  const w = p.words,
    has = (...xs: string[]) => xs.some((x) => w.has(x));
  const of = (i: InningsCard, xs = scoped) => xs.filter((b) => b.innings === i.innings);
  const per = (f: (i: InningsCard) => string) => `${inns.map(f).join('; ')}.`;
  const other = (team: string) => s.teams.find((t) => t !== team) ?? '';
  const top = has('MOST', 'BEST'),
    low = has('LEAST', 'WORST');
  const TALK = ['team', 'innings', 'bat', 'score', 'run', 'hit', 'summary', 'take', 'play'];

  // ---- "did Mumbai score more than 100?": the team's total, yes or no ----
  if (
    p.threshold &&
    !p.howMany &&
    !p.asksWho &&
    p.over === null &&
    !p.span &&
    p.teams.length === 1 &&
    fits(w, [], ['score', 'run', 'team', 'innings'])
  ) {
    const i = s.innings.find((x) => x.battingTeam === p.teams[0]);
    if (!i) return `${p.teams[0]} haven't batted yet.`;
    c.from(of(i, c.balls));
    const yes = i.runs >= p.threshold.min && i.runs <= p.threshold.max;
    return `${yes ? 'Yes' : s.result || i.innings !== cur.innings ? 'No' : 'Not so far'}: ${i.battingTeam} ${s.result || i.innings !== cur.innings ? 'made' : 'are'} ${i.runs}/${i.wickets} in ${i.overs} overs.`;
  }
  // ---- one ball, by its number ----
  if (p.ballAt) {
    if (!fits(w, [], ['summary', 'run', 'score', 'hit', 'bowl', 'ball', 'result', 'out', 'bat', 'face', 'batter', 'bowler', 'wicket']))
      return null;
    const [o, n] = p.ballAt,
      xs = scoped.filter((b) => b.over === o && b.ballInOver === n && b.legal);
    if (o >= s.oversPerInnings) return `There is no ball ${o}.${n} in this match: each innings has ${s.oversPerInnings} overs.`;
    if (!xs.length) return `Ball ${o}.${n} hasn't been bowled yet${where}.`;
    c.from(xs);
    return `Ball ${o}.${n}: ${xs.map((b) => `${b.bowler} to ${b.batter}, ${b.wicket ? `wicket (${b.dismissed}, ${b.wicketKind})` : b.runsBat === 6 ? 'SIX' : b.runsBat === 4 ? 'FOUR' : b.runsBat + b.extras ? `${plural(b.runsBat + b.extras, 'run')}${b.extraType === 'b' ? ' (byes)' : b.extraType === 'lb' ? ' (leg byes)' : ''}` : 'no run'}${xs.length > 1 ? ` (${b.battingTeam} innings)` : ''}`).join('; ')}.`;
  }
  // ---- "was the last ball a wicket?", "was the first wicket caught?": yes or no ----
  const which = has('first') !== has('last') ? (has('first') ? 'first' : 'last') : null;
  if (
    which &&
    has('ball', 'wicket') &&
    /^(?:and |so |but )?(?:was|were|did|is)\b/.test(p.asked) &&
    !p.howMany &&
    !p.asksWho &&
    p.over === null &&
    p.nth === null &&
    scoped.length
  ) {
    const kinds: Record<string, string> = { catch: 'caught', lbw: 'lbw', runout: 'run out', stumped: 'stumped', bowl: 'bowled' };
    const how = has('wicket') && Object.keys(kinds).find((k) => fits(w, [which, 'wicket', k], ['take', 'out', 'batter']));
    if (how) {
      const fell = scoped.filter((b) => b.wicket),
        b = which === 'first' ? fell[0] : fell.at(-1);
      if (!b) return `No wicket has fallen yet${where}.`;
      c.from([b]);
      return `${b.wicketKind === kinds[how] ? 'Yes' : 'No'}: the ${which} wicket${where} was ${b.dismissed ?? b.batter}, ${b.wicketKind}${b.fielder && b.fielder !== b.bowler ? ` by ${b.fielder}` : ''} off ${b.bowler}, at ball ${ballNumber(b)} of the ${b.battingTeam} innings.`;
    }
    const k = ['six', 'four', 'boundary', 'dot', 'single', 'wide', 'noball', 'wicket', 'out'].find((x) =>
      fits(w, [which, 'ball', x], ['concede', 'hit', 'run', 'score', 'bowl', 'take']),
    );
    if (k) {
      const b = which === 'first' ? scoped[0] : scoped.at(-1)!,
        yes = k === 'wicket' || k === 'out' ? b.wicket : COUNTED[k][1](b);
      c.from([b]);
      return `${yes ? 'Yes' : 'No'}: ball ${ballNumber(b)} of the ${b.battingTeam} innings, ${b.bowler} to ${b.batter}, was ${b.wicket ? `a wicket (${b.dismissed}, ${b.wicketKind})` : b.extraType === 'wd' ? 'a wide' : b.extraType === 'nb' ? 'a no-ball' : b.extraType ? `${plural(b.extras, b.extraType === 'b' ? 'bye' : 'leg bye')}` : b.runsBat === 6 ? 'a six' : b.runsBat === 4 ? 'a four' : b.runsBat ? plural(b.runsBat, 'run') : 'a dot ball'}.`;
    }
  }
  // ---- sixes, fours or wickets on balls that follow each other ----
  if (has('inarow')) {
    const k = ['six', 'four', 'boundary', 'wicket'].find((x) =>
      fits(w, ['inarow', x], ['hit', 'score', 'take', 'batter', 'bowler', 'player', 'team', 'MOST', 'ball', 'lose', 'out']),
    );
    if (!k || p.over !== null || p.numbers.length || p.threshold) return null;
    const is = (b: Ball) => (k === 'wicket' ? b.wicket : COUNTED[k][1](b)),
      rows: Ball[][] = [];
    scoped.forEach((b, i) => {
      if (!is(b)) return;
      const before = scoped[i - 1];
      if (before && before.innings === b.innings && is(before)) rows.at(-1)!.push(b);
      else rows.push([b]);
    });
    const long = rows.filter((r) => r.length > 1),
      many = { six: 'sixes', four: 'fours', boundary: 'boundaries', wicket: 'wickets' }[k]!;
    c.from(long.flat());
    return long.length
      ? `${plural(long.length, 'time')}${where}: ${long.map((r) => `${r.length} ${many} in a row at balls ${ballNumber(r[0])} to ${ballNumber(r.at(-1)!)} of the ${r[0].battingTeam} innings (${joinNames([...new Set(r.map((b) => (k === 'wicket' ? (b.dismissed ?? b.batter) : b.batter)))])})`).join('; ')}.`
      : `Nobody has ${k === 'wicket' ? 'taken' : 'hit'} two ${many} in a row yet${where}.`;
  }
  // ---- wides, no-balls and extras: which team gave more ----
  if (p.compares && has('bowl', 'concede') && p.teams.length !== 1 && p.over === null && !p.span) {
    const k = ['wide', 'noball', 'extra'].find((x) => fits(w, [x], ['team', 'bowl', 'concede', 'ball', 'run', 'MOST']));
    if (k) {
      const given = s.teams
        .map((t) => ({ t, xs: c.balls.filter((b) => b.battingTeam !== t) }))
        .filter((x) => x.xs.length)
        .map(({ t, xs }) => ({ t, n: k === 'extra' ? xs.reduce((n, b) => n + b.extras, 0) : count(xs, k) }))
        .sort((a, b) => b.n - a.n);
      const say = (n: number) => (k === 'extra' ? plural(n, 'extra') : counted(n, k));
      c.from(c.balls.filter((b) => (k === 'extra' ? b.extras > 0 : COUNTED[k][1](b))));
      if (given.length < 2) return `Only ${given[0].t} have bowled so far: ${say(given[0].n)}.`;
      return given[0].n === given[1].n
        ? `Level: both teams have given ${say(given[0].n)}.`
        : `${given[0].t} have given more: ${say(given[0].n)} to ${given[1].n}.`;
    }
  }
  if (p.asksWho && has('batter', 'player') && fits(w, ['nobound'], ['batter', 'player', 'hit', 'score'])) {
    const xs = bats.filter((b) => b.balls && !b.fours && !b.sixes);
    return xs.length
      ? `Without a boundary${where}: ${joinNames(xs.map((b) => `${b.name} (${b.runs} off ${b.balls})`))}.`
      : `Everyone who has faced a ball has hit a boundary${where}.`;
  }
  // ---- the longest run of balls without a boundary, or of dot balls ----
  if (has('drystreak', 'dotstreak')) {
    if (!fits(w, [], ['drystreak', 'dotstreak', 'team', 'innings', 'bat', 'ball', 'bowl', 'face']) || p.over !== null || p.nth !== null)
      return null;
    const dots = has('dotstreak'),
      stops = dots ? (b: Ball) => (b.legal && !isDot(b)) || !b.legal : COUNTED.boundary[1];
    const runs = inns.map((i) => {
      let best: Ball[] = [],
        now: Ball[] = [];
      for (const b of of(i)) {
        now = stops(b) ? [] : [...now, b];
        if (legal(now) > legal(best)) best = now;
      }
      return { i, best };
    });
    const top = Math.max(0, ...runs.map((r) => legal(r.best))),
      most = runs.filter((r) => legal(r.best) === top);
    if (!top) return dots ? `There hasn't been a dot ball yet${where}.` : `Every ball so far has been a boundary${where}.`;
    c.from(most.flatMap((r) => r.best));
    return `${dots ? 'The most dot balls in a row' : 'The longest run without a boundary'}${where} is ${plural(top, dots ? 'ball' : 'legal ball')}, ${joinNames(most.map((r) => `from ball ${ballNumber(r.best[0])} to ${ballNumber(r.best.at(-1)!)} of the ${r.i.battingTeam} innings`))}.`;
  }
  // ---- boundaries, sixes, dots... in the last few balls or overs ----
  if (p.recentBalls !== null) {
    const k = ['six', 'four', 'boundary', 'dot', 'single', 'wide', 'noball'].find((x) =>
      fits(w, [x], ['ball', 'hit', 'bowl', 'score', 'run', 'team', 'innings']),
    );
    if (k && scoped.length) {
      const all = scoped.filter((b) => b.innings === scoped.at(-1)!.innings);
      let left = p.recentBalls,
        from = all.length;
      while (from > 0 && left > 0) {
        from--;
        if (all[from].legal) left--;
      }
      const xs = all.slice(from);
      c.from(xs);
      return `In the last ${plural(legal(xs), 'ball')} of the ${xs[0].battingTeam} innings: ${counted(count(xs, k), k)}.`;
    }
  }

  // ---- a stretch of overs: "in the powerplay", "overs 3 to 6" ----
  if (p.span) {
    const { from, to, name } = p.span,
      rest = has('AFTER') && to < s.oversPerInnings ? scoped.filter((b) => b.over + 1 > to) : [],
      xs = scoped.filter((b) => b.over + 1 >= from && b.over + 1 <= to);
    if (from > s.oversPerInnings) return `Each innings has ${s.oversPerInnings} overs in this match.`;
    const label = `${name ? `${name} (${from === to ? `over ${from}` : `overs ${from} to ${to}`})` : from === to ? `Over ${from}` : `Overs ${from} to ${to}`}`;
    if (
      top &&
      p.asksWho &&
      fits(w, [], ['MOST', 'BEST', 'run', 'score', 'scorer', 'hit', 'batter', 'player', 'wicket', 'take', 'bowler', 'bowl', 'six', 'four'])
    ) {
      const bowling = has('wicket', 'take', 'bowler', 'bowl'),
        side = bowling ? 'bowler' : 'batter';
      const value = (n: string) => {
        const mine = xs.filter((b) => b[side] === n);
        return bowling
          ? mine.filter(bowlersWicket).length
          : has('six')
            ? count(mine, 'six')
            : has('four')
              ? count(mine, 'four')
              : mine.reduce((t, b) => t + b.runsBat, 0);
      };
      const best = leaders([...new Set(xs.map((b) => b[side]))], value),
        n = best.length ? value(best[0]) : 0;
      if (!n) return `${label}: none yet.`;
      c.from(xs.filter((b) => best.includes(b[side])));
      return `${label}: ${joinNames(best)}, ${bowling ? plural(n, 'wicket') : has('six') ? plural(n, 'six') : has('four') ? plural(n, 'four') : plural(n, 'run')}${best.length > 1 ? ' each' : ''}.`;
    }
    if (
      !fits(
        w,
        [],
        [
          ...TALK,
          'wicket',
          'lose',
          'rate',
          'six',
          'four',
          'boundary',
          'dot',
          'ball',
          'concede',
          'out',
          'batter',
          'over',
          'bowl',
          'extra',
          'AFTER',
          'MOST',
          'BEST',
        ],
      )
    )
      return null;
    c.from(xs);
    const k = ['six', 'four', 'boundary', 'dot'].find((x) => has(x));
    return `${label}: ${inns
      .map((i) => {
        const mine = of(i, xs),
          last = mine.at(-1);
        if (!last) return `${i.battingTeam} haven't reached over ${from} yet`;
        const soFar = !s.result && i.innings === cur.innings && i.legalBalls < to * 6 && i.wickets < 10 ? ' so far' : '';
        if (has('wicket', 'out') && !has('run', 'score', 'summary', 'AFTER'))
          return `${i.battingTeam} lost ${plural(wicketsIn(mine), 'wicket')} for ${plural(total(mine), 'run')}${soFar}`;
        const later = of(i, rest),
          then = later.length
            ? `, then ${k ? counted(count(later, k), k) : `${plural(total(later), 'run')} and ${plural(wicketsIn(later), 'wicket')}`} after that`
            : '';
        return `${i.battingTeam} ${k ? `${counted(count(mine, k), k)}${soFar}` : `${total(mine)}/${wicketsIn(mine)}${soFar} (run rate ${rate(total(mine), legal(mine))})`}${then}`;
      })
      .join('; ')}.`;
  }

  // ---- after so many balls, and the other team at the same stage ----
  if (p.afterBalls !== null || has('samestage')) {
    if (!fits(w, [], ['samestage', ...TALK, 'wicket', 'lose', 'ahead', 'gap', 'over'])) return null;
    const n = p.afterBalls ?? cur.legalBalls,
      name = `${Math.floor(n / 6)}.${n % 6} overs`;
    if (has('samestage') && s.innings.length < 2)
      return `Only ${cur.battingTeam} have batted so far: ${cur.runs}/${cur.wickets} in ${cur.overs} overs.`;
    // The score once n legal balls had been bowled (with any wide or no-ball that followed not counted yet).
    const upTo = (i: InningsCard) => {
      let k = 0;
      const xs: Ball[] = [];
      for (const b of of(i, c.balls)) {
        if (k === n) break;
        xs.push(b);
        if (b.legal) k++;
      }
      return k === n ? xs : null;
    };
    const list = has('samestage') ? s.innings : inns,
      used: Ball[] = [];
    const lines = list.map((i) => {
      const xs = upTo(i);
      if (xs) used.push(...xs);
      return `${i.battingTeam} ${xs ? `were ${total(xs)}/${wicketsIn(xs)}` : `haven't faced ${name} yet`}`;
    });
    c.from(used);
    return `After ${name}: ${lines.join('; ')}.`;
  }

  // ---- the nth wicket or partnership, and the score at a wicket ----
  const n = p.nth ?? (has('first') && !has('last') ? 1 : null);
  if (n !== null && (has('wicket') || (has('out') && p.nth)) && !has('stand') && (p.nth !== null || has('score', 'fow'))) {
    const rest = new Set([...w].filter((x) => x !== 'first'));
    if (
      !fits(rest, [], ['wicket', 'out', 'batter', 'player', 'lose', 'take', 'score', 'fow', 'team', 'run', 'summary', 'bowler', 'innings'])
    )
      return null;
    const fell: Ball[] = [];
    const lines = inns.map((i) => {
      const b = of(i, c.balls).filter((x) => x.wicket)[n - 1];
      if (!b) return `not yet in the ${i.battingTeam} innings`;
      fell.push(b);
      return `${i.battingTeam} ${scoreAt(b, c)} (${b.dismissed ?? b.batter}, ${b.wicketKind}, ball ${ballNumber(b)}, ${b.wicketKind === 'run out' ? `${b.bowler} bowling` : `bowler ${b.bowler}`})`;
    });
    if (!fell.length) return `The ${nthName(n)} wicket hasn't fallen yet${where || ' in this match'}.`;
    c.from(fell);
    return `Score at the ${nthName(n)} wicket: ${lines.join('; ')}.`;
  }
  if (n !== null && has('stand')) {
    const rest = new Set([...w].filter((x) => x !== 'first'));
    if (!fits(rest, ['stand'], ['wicket', 'run', 'score', 'ball', 'batter', 'team', 'summary', 'play'])) return null;
    const used: Ball[] = [];
    const lines = inns.map((i) => {
      const x = i.partnerships[n - 1];
      if (!x) return `not yet in the ${i.battingTeam} innings`;
      used.push(...standBalls(of(i, c.balls), x.batters));
      return `${x.batters.join(' and ')}, ${plural(x.runs, 'run')} off ${plural(x.balls, 'ball')}${x.active && !s.result ? ', still together' : ''} (${i.battingTeam})`;
    });
    c.from(used);
    return `${cap(nthName(n))}-wicket partnership: ${lines.join('; ')}.`;
  }
  if (p.nth !== null || p.over !== null || p.recentBalls !== null || p.position !== null || p.top !== null) return null;

  // ---- when a team reached a total ----
  if (p.milestone) {
    if (!fits(w, [], ['ball', 'over', 'take', 'run', 'score', 'team', 'bat', 'face', 'fifty', 'need'])) return null;
    const used: Ball[] = [];
    const lines = inns.map((i) => {
      let n = 0,
        k = 0;
      for (const b of of(i, c.balls)) {
        n += b.runsBat + b.extras;
        k += b.legal ? 1 : 0;
        if (n >= p.milestone!) {
          used.push(b);
          return `${i.battingTeam} reached ${p.milestone} in over ${b.over + 1} (ball ${ballNumber(b)}, after ${plural(k, 'legal ball')})`;
        }
      }
      return `${i.battingTeam} ${s.result || i.innings !== cur.innings ? 'never reached' : "haven't reached"} ${p.milestone}${s.result || i.innings !== cur.innings ? '' : ' yet'} (${i.runs}/${i.wickets})`;
    });
    c.from(used);
    return `${lines.join('; ')}.`;
  }

  // ---- which overs had a wicket, a six... ----
  if (
    !p.howMany &&
    !top &&
    !low &&
    p.over === null &&
    /^(?:which|what) over (?:hit |bring |see )?(?:\d+ )?(?:wicket|six|four|boundary|wide|noball)(?: lose| fow| hit| bowl)?$/.test(p.shape)
  ) {
    const k = ['six', 'four', 'boundary', 'wide', 'noball'].find((x) => has(x)),
      is = (b: Ball) => (k ? COUNTED[k][1](b) : b.wicket);
    const need = p.threshold && { min: Math.ceil(p.threshold.min), max: p.threshold.max },
      name = k ? COUNTED[k][0] : 'wicket';
    const having = (min: number, max: number) =>
      oversFrom(scoped).filter((o) => {
        const n = o.balls.filter(is).length;
        return n >= min && n <= max;
      });
    let xs = need ? having(need.min, need.max) : having(1, Infinity);
    if (need && !xs.length) xs = having(need.min, Infinity); // none with exactly two, but one with three: that is worth saying
    c.from(xs.flatMap((o) => o.balls));
    if (need && !xs.length)
      return `No over has had ${need.max === need.min ? plural(need.min, name) : `${need.min} or more ${plural(2, name).slice(2)}`}${where}.`;
    return xs.length
      ? per((i) => {
          const mine = xs.filter((o) => o.innings === i.innings);
          return `${i.battingTeam} innings: ${
            mine.length
              ? mine
                  .map((o) => {
                    const n = o.balls.filter(is).length;
                    return `over ${o.over + 1}${n > 1 ? ` (${n})` : ''}`;
                  })
                  .join(', ')
              : 'none'
          }`;
        })
      : `No over has had a ${k ? COUNTED[k][0] : 'wicket'} yet${where}.`;
  }

  // ---- limits on partnerships and on who got out ----
  if (p.threshold) {
    const { min, max } = p.threshold,
      inside = (x: number) => x >= min && x <= max;
    if (fits(w, ['stand'], ['run', 'score', 'batter'])) {
      const xs = inns.flatMap((i) => i.partnerships).filter((x) => inside(x.runs));
      return `${plural(xs.length, 'partnership')}${where}${xs.length ? `: ${joinNames(xs.map((x) => `${x.batters.join(' and ')} (${x.runs})`))}` : ''}.`;
    }
    if (fits(w, ['econ'], ['bowler', 'bowl', 'rate', 'run', 'player'])) {
      const xs = bowls.filter((b) => b.legalBalls && inside(b.economy));
      return `${plural(xs.length, 'bowler')}${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.name} (economy ${b.economy} in ${b.overs} overs)`))}` : ''}.`;
    }
    if (fits(w, ['out'], ['batter', 'player', 'run', 'score'])) {
      const xs = bats.filter((b) => b.out && inside(b.runs));
      return `${plural(xs.length, 'batter')} out${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.name} (${b.runs})`))}` : ''}.`;
    }
    return null;
  }

  // ---- how the wickets fell ----
  if (
    (has('kinds') && fits(w, ['kinds'], ['wicket', 'out', 'take', 'lose', 'batter', 'team'])) ||
    /^how (?:batter )?(?:wicket )?(?:take|lose|out)(?: batter| wicket)?$/.test(p.shape)
  ) {
    const xs = scoped.filter((b) => b.wicket);
    c.from(xs);
    return xs.length
      ? `${per((i) => {
          const mine = of(i, xs);
          return `${i.battingTeam} lost ${plural(mine.length, 'wicket')}${mine.length ? `: ${waysOut(mine)}` : ''}`;
        })}`
      : `No wicket has fallen yet${where}.`;
  }

  // ---- runs in boundaries, and what share that is ----
  const edges = ['boundary', 'four', 'six'].filter((k) => has(k));
  if (
    edges.length &&
    !top &&
    !low &&
    (has('share') || (has('run') && p.howMany)) &&
    fits(w, [], ['boundary', 'four', 'six', 'share', 'ball', ...TALK])
  ) {
    const only = edges.length === 1 && edges[0] !== 'boundary' ? edges[0] : 'boundary',
      noun = { boundary: 'boundaries', four: 'fours', six: 'sixes' }[only]!;
    c.from(scoped.filter(COUNTED[only][1]));
    return per((i) => {
      const hit = of(i).filter(COUNTED[only][1]),
        runs = hit.reduce((t, b) => t + b.runsBat, 0);
      if (has('ball') && !has('run'))
        return `${i.battingTeam}: ${pct(hit.length, i.legalBalls)} of balls (${hit.length} of ${i.legalBalls})`;
      return `${i.battingTeam}: ${plural(runs, 'run')} in ${noun} (${only === 'boundary' ? `${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}` : counted(hit.length, only)}), ${pct(runs, i.runs)} of ${i.runs}`;
    });
  }
  // ---- dot balls as a share ----
  if (has('dot') && has('share')) {
    if (!fits(w, ['dot', 'share'], ['MOST', 'BEST', 'ball', 'bowler', 'bowl', 'batter', 'team', 'innings', 'player', 'face'])) return null;
    if (top) {
      const side = has('batter', 'face') ? 'batter' : 'bowler',
        min = 6;
      const share = (name: string) => {
        const mine = scoped.filter((b) => b[side] === name && (side === 'bowler' ? b.legal : b.extraType !== 'wd'));
        return { name, dots: mine.filter(isDot).length, balls: mine.length };
      };
      const all = [...new Set(scoped.map((b) => b[side]))].map(share).filter((x) => x.balls >= min),
        best = leaders(all, (x) => x.dots / x.balls);
      if (!best.length) return `Nobody has ${side === 'bowler' ? 'bowled' : 'faced'} ${min} balls yet${where}.`;
      c.from(scoped.filter((b) => best.some((x) => x.name === b[side])));
      return `The highest dot-ball percentage${where} is ${pct(best[0].dots, best[0].balls)}, by ${joinNames(best.map((x) => `${x.name} (${x.dots} of ${x.balls} balls)`))}, among ${side === 'bowler' ? 'bowlers who have bowled' : 'batters who have faced'} at least ${min}.`;
    }
    return per((i) => {
      const dots = count(of(i), 'dot');
      return `${i.battingTeam} innings: ${pct(dots, i.legalBalls)} dot balls (${dots} of ${i.legalBalls} legal balls)`;
    });
  }
  // "what percentage of the runs did the top scorer make?"
  if (has('share') && fits(w, ['share'], ['MOST', 'BEST', 'scorer', 'run', 'score', 'batter', 'team'])) {
    const best = leaders(bats, (b) => b.runs);
    if (!best.length || !best[0].runs) return null;
    c.from(scoped.filter((b) => best.some((x) => x.name === b.batter)));
    return `${best
      .map((b) => {
        const i = inns.find((x) => x.innings === b.innings)!;
        return `${b.name} made ${b.runs} of the ${plural(i.runs, 'run')} by ${b.team} (${pct(b.runs, i.runs)})`;
      })
      .join('; ')}.`;
  }

  // ---- the most wides, no-balls, extras, maidens; the fewest runs ----
  if (top) {
    const most = (value: (b: Ball[]) => number, what: (n: number) => string, none: string, used: (b: Ball) => boolean) => {
      const mine = (name: string) => scoped.filter((b) => b.bowler === name),
        best = leaders(bowls, (b) => value(mine(b.name))),
        n = best.length ? value(mine(best[0].name)) : 0;
      if (!n) return none;
      c.from(scoped.filter((b) => best.some((x) => x.name === b.bowler) && used(b)));
      return `${joinNames(best.map((b) => b.name))} ${best.length > 1 ? 'have each' : 'has'} bowled the most${where}: ${what(n)}.`;
    };
    const OPT = ['MOST', 'bowler', 'bowl', 'player', 'ball', 'concede', 'over', 'run'];
    for (const k of ['wide', 'noball'])
      if (fits(w, [k], OPT))
        return most(
          (xs) => count(xs, k),
          (x) => counted(x, k),
          `No ${k === 'wide' ? 'wides' : 'no-balls'} have been bowled yet${where}.`,
          COUNTED[k][1],
        );
    if (fits(w, ['extra'], OPT) && !has('over'))
      return most(
        (xs) => xs.reduce((t, b) => t + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras : 0), 0),
        (x) => `${plural(x, 'extra')} (wides and no-balls)`,
        `No bowler has given away an extra yet${where}.`,
        (b) => b.extraType === 'wd' || b.extraType === 'nb',
      );
    if (fits(w, ['maiden'], OPT))
      return most(
        (xs) => oversFrom(xs).filter((o) => o.legal === 6 && o.conceded === 0).length,
        (x) => plural(x, 'maiden over'),
        `No maiden over has been bowled yet${where}.`,
        () => true,
      );
    if (fits(w, ['dot'], ['MOST', 'ball', 'batter', 'face', 'player', 'play']) && has('batter', 'face', 'play')) {
      const mine = (name: string) =>
          count(
            scoped.filter((b) => b.batter === name),
            'dot',
          ),
        best = leaders(bats, (b) => mine(b.name)),
        x = best.length ? mine(best[0].name) : 0;
      c.from(scoped.filter((b) => isDot(b) && best.some((y) => y.name === b.batter)));
      return x
        ? `${joinNames(best.map((b) => b.name))} ${best.length > 1 ? 'have each' : 'has'} faced the most dot balls${where}: ${x}.`
        : `No dot balls yet${where}.`;
    }
    // "Who hit the most runs in an over?" is about a batter; "the most runs in an over" about the over.
    if (
      (p.asksWho || has('batter')) &&
      has('over') &&
      has('hit', 'batter', 'score') &&
      !has('concede', 'bowl', 'bowler') &&
      fits(w, ['over'], ['MOST', 'run', 'score', 'hit', 'batter', 'player', 'six', 'four'])
    ) {
      const k = has('six') ? 'six' : has('four') ? 'four' : null;
      const each = oversFrom(scoped).flatMap((o) =>
        [...new Set(o.balls.map((b) => b.batter))].map((name) => {
          const mine = o.balls.filter((b) => b.batter === name);
          return { o, name, mine, n: k ? count(mine, k) : mine.reduce((t, b) => t + b.runsBat, 0) };
        }),
      );
      const best = leaders(each, (x) => x.n);
      if (!best.length || !best[0].n || best.length > 3)
        return best.length > 3
          ? `The most by one batter in an over is ${k ? counted(best[0].n, k) : plural(best[0].n, 'run')}, done ${best.length} times.`
          : null;
      c.from(best.flatMap((x) => x.mine));
      return `The most by one batter in an over${where}: ${joinNames(best.map((x) => `${x.name}, ${k ? counted(x.n, k) : plural(x.n, 'run')} in ${overName(x.o)}`))}.`;
    }
    // "the longest over": the one with the most deliveries
    if (has('ball') && fits(w, ['MOST', 'ball', 'over'], ['bowl', 'bowler'])) {
      const best = leaders(oversFrom(scoped), (o) => o.balls.length);
      if (!best.length) return null;
      c.from(best.flatMap((o) => o.balls));
      return `The longest over${where} had ${plural(best[0].balls.length, 'delivery').replace('deliverys', 'deliveries')}${best.length > 3 ? ` (${best.length} overs did)` : `: ${joinNames(best.map((o) => `${overName(o)}, by ${o.bowler}`))}`}.`;
    }
    if (has('ball') && fits(w, ['MOST', 'ball', 'stand'], ['batter'])) {
      const best = leaders(
        inns.flatMap((i) => i.partnerships),
        (x) => x.balls,
      );
      if (!best.length) return null;
      c.from(best.flatMap((x) => standBalls(scoped, x.batters)));
      return `The longest partnership${where} lasted ${plural(best[0].balls, 'ball')}: ${joinNames(best.map((x) => `${x.batters.join(' and ')} (${plural(x.runs, 'run')})`))}.`;
    }
    // "Who bowled the best over?"
    if (has('BEST') && fits(w, ['over', 'BEST'], ['bowl', 'bowler', 'player']) && (!p.teams.length || has('bowl', 'bowler'))) {
      const done = oversFrom(scoped).filter((o) => o.legal === 6),
        best = leaders(
          leaders(done, (o) => o.wicket),
          (o) => o.conceded,
          -1,
        );
      if (!best.length) return 'No over has been completed yet.';
      c.from(best.flatMap((o) => o.balls));
      return `By wickets, then runs, the best over${where} is ${joinNames(best.slice(0, 3).map((o) => `${o.bowler}'s ${overName(o)}`))}: ${plural(best[0].wicket, 'wicket')} for ${plural(best[0].conceded, 'run')}.`;
    }
  }
  if (low && !has('over', 'eachover', 'econ', 'strike', 'stand')) {
    if (
      fits(w, [], ['LEAST', 'WORST', 'run', 'score', 'scorer', 'batter', 'player', 'hit', 'bat']) &&
      has('LEAST') &&
      has('run', 'score', 'scorer', 'batter')
    ) {
      const out = bats.filter((b) => b.out),
        xs = leaders(out.length ? out : bats, (b) => b.runs, -1);
      if (!xs.length) return `Nobody has batted yet${where}.`;
      c.from(scoped.filter((b) => xs.some((x) => x.name === b.batter)));
      return `${out.length ? 'Of the batters who are out' : 'So far'}, the fewest runs${where}: ${joinNames(xs.map((b) => `${b.name} (${b.runs} off ${b.balls})`))}.`;
    }
    if (has('concede') && fits(w, ['LEAST', 'concede'], ['run', 'bowler', 'bowl', 'player'])) {
      const full = bowls.filter((b) => b.legalBalls >= 6),
        xs = leaders(full.length ? full : bowls, (b) => b.runs, -1);
      if (!xs.length) return `Nobody has bowled yet${where}.`;
      c.from(scoped.filter((b) => xs.some((x) => x.name === b.bowler)));
      return `${full.length ? 'Of the bowlers with at least 1 over' : 'So far'}, the fewest runs conceded${where}: ${joinNames(xs.map((b) => `${b.name} (${b.runs} in ${b.overs} overs)`))}.`;
    }
  }
  if (low && fits(w, ['LEAST', 'stand'], ['run', 'score', 'batter'])) {
    const xs = leaders(
      inns.flatMap((i) => i.partnerships).filter((x) => !x.active || s.result),
      (x) => x.runs,
      -1,
    );
    if (!xs.length) return `No partnership has ended yet${where}.`;
    c.from(xs.flatMap((x) => standBalls(scoped, x.batters)));
    return `The smallest completed partnership${where} is ${xs[0].runs}, by ${joinNames(xs.map((x) => `${x.batters.join(' and ')} (${plural(x.balls, 'ball')})`))}.`;
  }
  if (top || low) return null;

  // ---- hat-tricks, batting order, both teams together, runs off the bat ----
  if (fits(w, ['hattrick'], ['take', 'bowler', 'bowl', 'player', 'team'])) {
    const found: Ball[][] = [];
    for (const name of new Set(scoped.map((b) => b.bowler))) {
      const mine = scoped.filter((b) => b.bowler === name);
      mine.forEach((_, i) => {
        const three = mine.slice(i, i + 3);
        if (three.length === 3 && three.every(bowlersWicket) && three[0].innings === three[2].innings) found.push(three);
      });
    }
    c.from(found.length ? found.flat() : scoped.filter((b) => b.wicket));
    return found.length
      ? `Hat-trick${where}: ${joinNames(found.map((x) => `${x[0].bowler} (${joinNames(x.map((b) => b.dismissed!))})`))}.`
      : `No hat-trick so far${where || ' in this match'}.`;
  }
  if (fits(w, ['maiden', 'wicket'], ['over', 'bowl', 'bowler', 'take'])) {
    const xs = oversFrom(scoped).filter((o) => o.legal === 6 && !o.conceded && o.wicket);
    c.from(xs.flatMap((o) => o.balls));
    return xs.length
      ? `${plural(xs.length, 'wicket maiden')}${where}: ${joinNames(xs.map((o) => `${o.bowler}, ${overName(o)}`))}.`
      : `No wicket maiden so far${where || ' in this match'}.`;
  }
  if (fits(w, ['order'], ['bat', 'batter', 'team', 'play'])) {
    c.from([]);
    return `Batting order${where}: ${(p.teams.length ? inns.map((i) => i.battingTeam) : s.teams).map((t) => `${t}: ${battingOrder(t).join(', ')}`).join('; ')}.`;
  }
  if (fits(w, ['aggregate'], ['team', 'score', 'run']))
    return `${plural(
      inns.reduce((n, i) => n + i.runs, 0),
      'run',
    )} in the match so far: ${joinNames(inns.map((i) => `${i.runs} by ${i.battingTeam}`))}.`;
  if (fits(w, ['offbat'], ['run', 'score', 'hit', 'team', 'bat']))
    return per((i) => {
      const bat = of(i).reduce((n, b) => n + b.runsBat, 0);
      return `${i.battingTeam}: ${plural(bat, 'run')} off the bat, ${plural(i.runs - bat, 'extra')}`;
    });
  if (fits(w, ['last', 'stand'], ['run', 'score', 'batter', 'hit']))
    return `${per((i) => {
      const x = i.partnerships.at(-1);
      return x
        ? `${x.batters.join(' and ')}, ${plural(x.runs, 'run')} off ${plural(x.balls, 'ball')}${x.active && !s.result ? ', still together' : ''} (${i.battingTeam})`
        : `no partnership yet (${i.battingTeam})`;
    })}`;
  if (has('batcard') && has('boundary', 'six', 'four') && fits(w, ['batcard'], ['boundary', 'six', 'four', 'hit', 'score', 'run'])) {
    const xs = bats.filter((b) => b.fours + b.sixes).sort((a, b) => b.fours + b.sixes - a.fours - a.sixes);
    c.from(scoped.filter(COUNTED.boundary[1]));
    return xs.length
      ? `Boundaries${where}: ${joinNames(xs.map((b) => `${b.name} (${plural(b.fours, 'four')}, ${plural(b.sixes, 'six')})`))}.`
      : `No boundary has been hit yet${where}.`;
  }

  // ---- wides, no-balls and extras, bowler by bowler ----
  if (
    (p.asksWho || has('bowlcard')) &&
    !p.howMany &&
    p.teams.length < 2 &&
    has('wide', 'noball', 'extra') &&
    fits(w, [], ['wide', 'noball', 'extra', 'bowl', 'bowler', 'bowlcard', 'concede', 'ball', 'run'])
  ) {
    const k = has('extra') ? null : has('wide') ? 'wide' : 'noball',
      mine = scoped.filter((b) => (k ? COUNTED[k][1](b) : b.extraType === 'wd' || b.extraType === 'nb'));
    c.from(mine);
    const by = bowls
      .map((b) => ({ name: b.name, n: mine.filter((x) => x.bowler === b.name).length }))
      .filter((x) => x.n)
      .sort((a, b) => b.n - a.n);
    const label = k === 'wide' ? 'Wides' : k === 'noball' ? 'No-balls' : 'Wides and no-balls';
    return by.length
      ? `${label}${where}: ${joinNames(by.map((x) => `${x.name} (${x.n})`))}.`
      : `No ${label.toLowerCase()} have been bowled yet${where}.`;
  }

  // ---- extras given away by a team ----
  if (
    p.teams.length === 1 &&
    has('extra', 'wide', 'noball') &&
    fits(w, [], ['extra', 'wide', 'noball', 'concede', 'run', 'bowl', 'ball', 'team', 'take', 'score'])
  ) {
    const given = has('concede', 'bowl'),
      i = s.innings.find((x) => (x.battingTeam === p.teams[0]) !== given);
    if (!i) return `${p.teams[0]} haven't ${given ? 'bowled' : 'batted'} yet.`;
    c.from(of(i, c.balls).filter((b) => b.extras));
    return `${p.teams[0]} have ${given ? 'conceded' : 'been given'} ${plural(i.extras.total, 'extra')}: ${plural(i.extras.wd, 'wide')}, ${plural(i.extras.nb, 'no-ball')}, ${plural(i.extras.b, 'bye')}, ${plural(i.extras.lb, 'leg bye')}.`;
  }
  if (fits(w, ['ranruns'], ['run', 'score', 'team', 'howMany']))
    return per((i) => {
      const mine = of(i).filter((b) => b.runsBat && b.runsBat < 4);
      return `${i.battingTeam}: ${plural(
        mine.reduce((t, b) => t + b.runsBat, 0),
        'run',
      )} run (${['single', 'two', 'three'].map((k) => counted(count(mine, k), k)).join(', ')})`;
    });
  if (fits(w, ['freehit'], ['ball', 'hit', 'team'])) {
    let next = false;
    const free = scoped.filter((b, i) => {
      if (i && scoped[i - 1].innings !== b.innings) next = false;
      const is = next;
      next = b.extraType === 'nb' || (is && b.extraType === 'wd');
      return is;
    });
    c.from(free);
    return `${plural(free.length, 'free hit')}${where} (the ball after a no-ball)${free.length ? `: ${joinNames(free.map((b) => `${b.batter} ${b.runsBat ? plural(b.runsBat, 'run') : 'no run'}`))}` : ''}.`;
  }
  if (fits(w, ['perwicket'], ['team', 'run', 'score']))
    return per(
      (i) =>
        `${i.battingTeam}: ${i.wickets ? `${Math.round((i.runs * 10) / i.wickets) / 10} runs per wicket (${i.runs}/${i.wickets})` : `no wicket lost yet (${i.runs}/0)`}`,
    );
  if (fits(w, ['nobound'], ['over']) || fits(w, ['over', 'NOT', 'boundary'], [])) {
    const xs = oversFrom(scoped).filter((o) => o.legal === 6 && !o.boundary);
    c.from(xs.flatMap((o) => o.balls));
    return `${plural(xs.length, 'completed over')} without a boundary${where}${xs.length && xs.length <= 6 ? `: ${joinNames(xs.map(overName))}` : ''}.`;
  }

  // ---- since the last something ----
  if (has('since')) {
    const kind = has('wicket') ? 'wicket' : ['boundary', 'six', 'four'].find((k) => has(k));
    if (!kind || !fits(w, ['since', kind], ['last', 'ball', 'over', 'run', 'score', 'team', 'bat'])) return null;
    const inn = c.balls.filter((b) => b.innings === cur.innings),
      i = inn.map((b) => (kind === 'wicket' ? b.wicket : COUNTED[kind][1](b))).lastIndexOf(true);
    if (i < 0) return `There hasn't been a ${kind} yet in the ${cur.battingTeam} innings (${plural(legal(inn), 'ball')}).`;
    const after = inn.slice(i + 1),
      b = inn[i];
    c.from(inn.slice(i));
    return `${plural(legal(after), 'ball')} and ${plural(total(after), 'run')} since the last ${kind} (${kind === 'wicket' ? (b.dismissed ?? b.batter) : b.batter}, ball ${ballNumber(b)} of the ${b.battingTeam} innings).`;
  }

  if (p.howMany && fits(w, ['stand'], ['team', 'innings']))
    return per((i) => `${i.battingTeam}: ${plural(i.partnerships.length, 'partnership')}`);
  if (p.howMany && fits(w, ['bowler', 'wicket', 'take'], ['team', 'player'])) {
    const xs = bowls.filter((b) => b.wickets);
    c.from(scoped.filter(bowlersWicket));
    return `${plural(xs.length, 'bowler')} ${xs.length === 1 ? 'has' : 'have'} taken a wicket${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.name} (${b.wickets})`))}` : ''}.`;
  }
  // "How far behind the rate are they?"
  if (has('gap') && has('rate')) {
    if (!fits(w, ['gap', 'rate'], ['need', 'run', 'team', 'ahead'])) return null;
    if (s.requiredRunRate === null) return s.result ? `The match is over: ${s.result}.` : CHASE_NOT_STARTED;
    const d = Math.round((s.requiredRunRate - cur.runRate) * 100) / 100,
      need = neededRate(s.requiredRunRate);
    return `${cur.battingTeam} are scoring at ${cur.runRate} an over and need ${need}: ${need.startsWith('>') ? 'far behind' : d > 0 ? `${d} an over behind` : d < 0 ? `${-d} an over ahead of` : 'exactly on'} the required rate.`;
  }

  // ---- one team against the other ----
  if (has('gap') || (p.howMany && fits(w, ['ahead'], ['run', 'team']))) {
    if (!fits(w, [], ['gap', 'ahead', 'run', 'score', 'team', 'summary'])) return null;
    if (s.result) return `The match is over: ${s.result}.`;
    if (s.innings.length < 2) return `Only ${cur.battingTeam} have batted so far: ${cur.runs}/${cur.wickets} in ${cur.overs} overs.`;
    const [a, b] = s.innings,
      d = a.runs - b.runs;
    return `${d > 0 ? `${b.battingTeam} are ${plural(d, 'run')} behind the ${a.runs} ${a.battingTeam} made` : `The scores are level`}: ${equation(c)}.`;
  }
  if (has('faster') || (p.compares && fits(w, ['run', 'rate'], ['team']))) {
    if (!fits(w, [], ['faster', 'team', 'run', 'rate', 'score'])) return null;
    if (s.innings.length < 2) return `Only ${cur.battingTeam} have batted so far, at ${cur.runRate} an over.`;
    const [a, b] = [...s.innings].sort((x, y) => y.runRate - x.runRate);
    return a.runRate === b.runRate
      ? `Level: both teams at ${a.runRate} an over.`
      : `${a.battingTeam} have scored faster: ${a.runRate} an over to ${b.runRate} by ${b.battingTeam}.`;
  }
  if (
    fits(w, ['margin'], ['win', 'won', 'result']) ||
    (p.howMany &&
      has('won', 'win') &&
      !has('need') &&
      fits(w, [], ['won', 'win', 'run', 'wicket', 'ball', 'left', 'team', 'margin']) &&
      (s.result || has('left') || has('won')))
  ) {
    if (!s.result)
      return `The match isn't over yet. ${equation(c) ?? `${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.overs} overs in the first innings`}.`;
    const spare = s.oversPerInnings * 6 - cur.legalBalls;
    return `${s.result}${/wicket/.test(s.result) ? `, with ${plural(spare, 'ball')} left` : ''}.`;
  }
  if (
    edges.length === 1 &&
    !p.compares &&
    has('need') &&
    fits(w, ['need'], ['six', 'four', 'boundary', 'win', 'run', 'hit', 'team', 'chase', 'target'])
  ) {
    const eq = equation(c),
      left = (s.target ?? 0) - cur.runs;
    if (!eq) return s.result ? `The match is over: ${s.result}.` : CHASE_NOT_STARTED;
    return `${eq}. In boundaries alone, that is ${has('four') ? plural(Math.ceil(left / 4), 'four') : has('six') ? plural(Math.ceil(left / 6), 'six') : `${plural(Math.ceil(left / 6), 'six')} or ${plural(Math.ceil(left / 4), 'four')}`}.`;
  }
  if (p.compares && fits(w, ['team'], ['score', 'run', 'play']))
    return `${inns.map((i) => `${i.battingTeam} ${i.runs}/${i.wickets} in ${i.overs} overs, run rate ${i.runRate}, ${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}, ${pct(count(of(i), 'dot'), i.legalBalls)} dot balls`).join('; ')}.`;

  // ---- cards, and who took part ----
  if (has('bowlcard', 'batcard')) {
    if (
      !fits(
        w,
        [],
        [
          'bowlcard',
          'batcard',
          'over',
          'bowl',
          'wicket',
          'run',
          'concede',
          'econ',
          'take',
          'summary',
          'score',
          'ball',
          'team',
          'bat',
          'hit',
          'face',
        ],
      )
    )
      return null;
    const parts: string[] = [];
    if (has('batcard'))
      parts.push(...inns.map((i) => `${i.battingTeam}: ${i.batters.map((b) => batLine(b, true)).join('; ') || 'nobody has batted yet'}`));
    if (has('bowlcard'))
      parts.push(
        ...inns.filter((i) => i.bowlers.length).map((i) => `${other(i.battingTeam)}: ${i.bowlers.map((b) => bowlLine(b)).join('; ')}`),
      );
    return `${parts.join('. ')}.`;
  }
  if (
    p.asksWho &&
    !p.howMany &&
    (fits(w, ['bowler', 'used'], ['bowl', 'team', 'player']) ||
      (p.teams.length === 1 &&
        /\b(has|have|had|all)\b/.test(p.asked) &&
        /\bbowl for T\b/.test(p.shape) &&
        fits(w, ['bowl'], ['bowler', 'player'])))
  )
    return per((i) => `${other(i.battingTeam)}: ${joinNames(i.bowlers.map((b) => `${b.name} (${b.overs} overs)`))}`);
  if (p.howMany && has('batter') && fits(w, ['batter'], ['bat', 'used', 'left', 'team', 'player'])) {
    if (!has('left')) return `${inns.map((i) => `${i.battingTeam} have used ${plural(i.batters.length, 'batter')}`).join('; ')}.`;
    if (s.result) return `The match is over: ${s.result}.`;
    return `${cur.battingTeam} have ${plural(10 - cur.wickets, 'wicket')} in hand: ${plural(cur.batters.filter((b) => !b.out).length, 'batter')} in, ${11 - cur.batters.length} still to bat.`;
  }
  if (p.howMany && fits(w, ['ball'], ['bowl', 'team', 'innings']))
    return per((i) => {
      const all = of(i);
      return `${i.battingTeam} innings: ${plural(i.legalBalls, 'legal ball')}${all.length > i.legalBalls ? ` (${all.length} with wides and no-balls)` : ''}`;
    });
  return null;
}

/** Shares and boundary runs of one player. */
export function moreAboutPlayer(name: string, c: Ctx): string | null {
  const { s, p } = c,
    w = p.words,
    has = (...xs: string[]) => xs.some((x) => w.has(x));
  if (p.over !== null || p.nth !== null || p.numbers.length || p.threshold) return null;
  const inn = s.innings.find((i) => i.batters.some((b) => b.name === name)),
    bat = inn?.batters.find((b) => b.name === name);
  const batting = c.balls.filter((b) => b.batter === name),
    bowling = c.balls.filter((b) => b.bowler === name);
  const none = `${name} hasn't batted yet in this match.`;
  // ---- "what was the score when he came in?", "who was batting when he got out?", "who replaced him?" ----
  const gone = c.balls.find((b) => b.wicket && (b.dismissed ?? b.batter) === name);
  if (has('camein') && !p.span) {
    const start = c.balls.findIndex((b) => b.batter === name || b.nonStriker === name);
    if (/\bwho camein AFTER P\b/.test(p.shape) && fits(w, ['camein', 'AFTER'])) {
      if (!inn) return none;
      if (!gone) return `${name} hasn't been out${bat ? `: ${batLine(bat)}` : ''}.`;
      const known = new Set(
        c.balls
          .slice(0, c.balls.indexOf(gone) + 1)
          .filter((b) => b.innings === gone.innings)
          .flatMap((b) => [b.batter, b.nonStriker]),
      );
      const next = inn.batters.find((b) => !known.has(b.name));
      c.from([gone]);
      return next ? `${batLine(next)}, came in after ${name}.` : `Nobody came in after ${name}.`;
    }
    if (!/\bwhen P camein\b/.test(p.shape) || !fits(w, ['camein'], ['score', 'run', 'wicket', 'team'])) return null;
    if (start < 0) return none;
    const first = c.balls[start],
      before = c.balls.filter((b) => b.innings === first.innings && b.seq < first.seq),
      last = before.at(-1);
    if (last) c.from([last]);
    return last
      ? `${first.battingTeam} were ${scoreAt(last, c)} when ${name} came in, after ball ${ballNumber(last)}.`
      : `${name} opened the batting for ${first.battingTeam}.`;
  }
  if (/\bbat(?:ter)?\b.*\bwhen P out\b/.test(p.shape) && p.asksWho && fits(w, [], ['bat', 'batter', 'out', 'crease', 'lose', 'wicket'])) {
    if (!gone) return bat ? `${name} is not out: ${batLine(bat)}.` : none;
    c.from([gone]);
    const mate = gone.batter === name ? gone.nonStriker : gone.batter;
    return `${mate} was at the other end when ${name} was out, with the score on ${scoreAt(gone, c)} (ball ${ballNumber(gone)}).`;
  }
  if (p.span) {
    const { from, to, name: label } = p.span,
      inSpan = (b: Ball) => b.over + 1 >= from && b.over + 1 <= to,
      overs = `${label ? `the ${label.toLowerCase()} (` : ''}overs ${from} to ${to}${label ? ')' : ''}`;
    if (!fits(w, [], ['run', 'score', 'hit', 'bat', 'ball', 'face', 'six', 'four', 'wicket', 'take', 'bowl', 'concede', 'summary', 'dot']))
      return null;
    if (has('dot')) {
      const xs = (has('bowl') ? bowling : batting).filter(inSpan);
      c.from(xs);
      return `${name} in ${overs}: ${counted(count(xs, 'dot'), 'dot')} ${has('bowl') ? 'bowled' : 'faced'}.`;
    }
    if (has('wicket', 'take', 'bowl', 'concede')) {
      const xs = bowling.filter(inSpan),
        k = ['six', 'four'].find((x) => has(x));
      c.from(xs);
      if (k && xs.length) return `${name} was hit for ${counted(count(xs, k), k)} in ${overs}.`;
      return xs.length
        ? `${name} in ${overs}: ${plural(xs.filter(bowlersWicket).length, 'wicket')} for ${plural(
            xs.reduce((t, b) => t + conceded(b), 0),
            'run',
          )}.`
        : `${name} hasn't bowled in ${overs}.`;
    }
    const xs = batting.filter(inSpan);
    c.from(xs);
    return xs.length
      ? `${name} in ${overs}: ${plural(
          xs.reduce((t, b) => t + b.runsBat, 0),
          'run',
        )} off ${plural(xs.filter((b) => b.extraType !== 'wd').length, 'ball')} (${counted(count(xs, 'four'), 'four')}, ${counted(count(xs, 'six'), 'six')}).`
      : bat
        ? `${name} didn't face a ball in ${overs}.`
        : none;
  }
  if (has('dot') && has('share') && fits(w, ['dot', 'share'], ['ball', 'bowl', 'face', 'bat'])) {
    const asBowler = bowling.length && !has('face', 'bat'),
      xs = asBowler ? bowling.filter((b) => b.legal) : batting.filter((b) => b.extraType !== 'wd');
    if (!xs.length) return `${name} hasn't batted or bowled yet in this match.`;
    c.from(xs);
    return `${name} has ${asBowler ? 'bowled' : 'faced'} ${pct(xs.filter(isDot).length, xs.length)} dot balls (${xs.filter(isDot).length} of ${xs.length}).`;
  }
  const edges = ['boundary', 'four', 'six'].filter((k) => has(k));
  if (
    edges.length &&
    (has('share') || has('run')) &&
    !has('concede', 'bowl') &&
    fits(w, [], ['boundary', 'four', 'six', 'share', 'run', 'score', 'hit', 'bat', 'ball'])
  ) {
    if (!bat) return none;
    if (has('ball') && has('share')) {
      const hit = batting.filter(COUNTED[edges[0]][1]);
      c.from(hit);
      return `${name} has hit ${pct(hit.length, bat.balls)} of his balls for ${edges[0] === 'boundary' ? 'boundaries' : edges[0]} (${hit.length} of ${bat.balls}).`;
    }
    const only = edges.length === 1 && edges[0] !== 'boundary' ? edges[0] : 'boundary',
      hit = batting.filter(COUNTED[only][1]),
      runs = hit.reduce((t, b) => t + b.runsBat, 0);
    c.from(hit);
    return `${name} has ${plural(runs, 'run')} in ${{ boundary: 'boundaries', four: 'fours', six: 'sixes' }[only]} (${only === 'boundary' ? `${plural(bat.fours, 'four')}, ${plural(bat.sixes, 'six')}` : counted(hit.length, only)}), ${pct(runs, bat.runs)} of ${bat.runs}.`;
  }
  if (has('share') && fits(w, ['share'], ['run', 'score', 'team', 'bat'])) {
    if (!bat || !inn) return none;
    c.from(batting);
    return `${name} has made ${bat.runs} of the ${plural(inn.runs, 'run')} by ${inn.battingTeam} (${pct(bat.runs, inn.runs)}).`;
  }
  for (const [k, goal, noun] of [
    ['fifty', 50, 'fifty'],
    ['century', 100, 'hundred'],
  ] as const)
    if (fits(w, ['need', k], ['run', 'score'])) {
      if (!bat) return none;
      c.from(batting);
      if (bat.runs >= goal) return `${name} already has ${goal === 50 ? 'his fifty' : 'his hundred'}: ${batLine(bat)}.`;
      return bat.out || s.result
        ? `${name} finished ${plural(goal - bat.runs, 'run')} short of a ${noun}: ${batLine(bat)}.`
        : `${name} needs ${plural(goal - bat.runs, 'more run')} for a ${noun}: ${batLine(bat)}.`;
    }
  // "Which bowler did he hit for six?"
  if (has('bowler') && edges.length && fits(w, ['bowler'], ['six', 'four', 'boundary', 'hit'])) {
    if (!bat) return none;
    const k = edges[0],
      mine = batting.filter(COUNTED[k][1]),
      by = [...new Set(mine.map((b) => b.bowler))];
    c.from(mine);
    return by.length
      ? `${name} has hit ${{ boundary: 'boundaries', four: 'fours', six: 'sixes' }[k]} off ${joinNames(by.map((n) => `${n} (${mine.filter((b) => b.bowler === n).length})`))}.`
      : `${name} hasn't hit a ${k} yet in this match.`;
  }
  if (fits(w, ['ball', 'take'], ['run', 'score'])) {
    if (!bat) return none;
    c.from(batting);
    return `${batLine(bat)}.`;
  }
  return null;
}
