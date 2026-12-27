import { battingOrder, SQUADS } from '../cricket/squads.js';
import { neededRate, type InningsCard } from '../cricket/scorecard.js';
import type { Ball } from '../cricket/types.js';
import {
  at,
  ballSymbol,
  batLine,
  bowlersWicket,
  bowlLine,
  CHASE_NOT_STARTED,
  count,
  COUNTED,
  counted,
  type Ctx,
  equation,
  fits,
  joinNames,
  KINDS,
  leaders,
  overName,
  oversFrom,
  plural,
  scoreAt,
  scoreLine,
  standBalls,
  topScorerLine,
  total,
  wicketsIn,
} from './ask-facts.js';

/** Answers about the match as a whole: score, chase, overs, leaders, wickets. Null means "not a question this code knows". */

/** Where the match stands, in a sentence or three. */
function summary(c: Ctx): string {
  const { s, cur } = c;
  const [i1] = s.innings,
    eq = equation(c);
  const lines = s.result
    ? [`${s.result}. ${s.innings.map(scoreLine).join('; ')}.`]
    : eq
      ? [
          `${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.overs} overs, chasing ${s.target}. ${eq.replace(cur.battingTeam, 'They')}.`,
          `${i1.battingTeam} made ${i1.runs}/${i1.wickets}.`,
        ]
      : [`First innings: ${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.overs} overs (run rate ${cur.runRate}).`];
  const bat = leaders(c.bats, (b) => b.runs)[0],
    bowl = leaders(
      leaders(c.bowls, (b) => b.wickets),
      (b) => b.runs,
      -1,
    )[0];
  if (bat?.runs) lines.push(`Most runs: ${bat.name}, ${bat.runs} off ${bat.balls}.`);
  if (bowl?.wickets) lines.push(`Best bowling: ${bowl.name}, ${plural(bowl.wickets, 'wicket')} for ${bowl.runs}.`);
  return lines.join(' ');
}

const squadLine = (team: string) => `${team} (${plural(SQUADS[team]?.length ?? 0, 'player')}): ${joinNames(SQUADS[team] ?? [])}`;

export function aboutMatch(c: Ctx): string | null {
  const { s, p, cur, inns, bats, bowls, scoped, where } = c;
  const w = p.words;
  if (p.compares && !(p.over !== null && w.has('AFTER'))) return aboutTeams(c);
  const has = (...xs: string[]) => xs.some((x) => w.has(x));
  const batTeam = cur.battingTeam,
    bowlTeam = s.teams.find((t) => t !== batTeam) ?? '';
  const scopedMatch = p.teams.length > 0 || p.innings !== null;
  const here = where || ' in this match',
    named = p.teams[0];

  // ---- a limit: "how many batters scored over 20", "overs with 10 or more runs" ----
  if (p.threshold) {
    const { min, max } = p.threshold,
      inside = (n: number) => n >= min && n <= max;
    if (has('need', 'chase') && fits(w, ['need'], ['run', 'chase', 'win', 'over', 'team', 'score', 'rate']))
      return s.requiredRunRate === null ? CHASE_NOT_STARTED : `${inside(s.requiredRunRate) ? 'Yes' : 'No'}: ${equation(c)}.`;
    if (has('over') && fits(w, ['over'], ['run', 'score', 'concede', 'bowl', 'ball'])) {
      const xs = oversFrom(scoped).filter((o) => inside(o.run));
      c.from(xs.flatMap((o) => o.balls));
      return `${plural(xs.length, 'over')}${where}${xs.length ? `: ${joinNames(xs.map((o) => `${overName(o)} (${plural(o.run, 'run')})`))}` : ''}.`;
    }
    if (p.over !== null) return null; // "more than 20 in over 5": the figures here are of whole innings
    if (has('wicket') && fits(w, ['wicket'], ['take', 'bowler', 'player'])) {
      const xs = bowls.filter((b) => inside(b.wickets));
      return `${plural(xs.length, 'bowler')}${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.name} (${b.wickets})`))}` : ''}.`;
    }
    if (fits(w, [], ['run', 'score', 'batter', 'hit', 'player', 'scorer'])) {
      const xs = bats.filter((b) => inside(b.runs));
      return `${plural(xs.length, 'batter')}${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.name} (${b.runs})`))}` : ''}.`;
    }
    return null;
  }
  if (p.position !== null) {
    if (!fits(w, [], ['batter', 'bat', 'player'])) return null;
    const lines = inns
      .map((i) => {
        const n = battingOrder(i.battingTeam)[p.position! - 1];
        const b = i.batters.find((x) => x.name === n);
        return n ? `${b ? batLine(b) : `${n}, who hasn't batted yet`} (${i.battingTeam})` : null;
      })
      .filter(Boolean);
    return lines.length ? `Number ${p.position}: ${lines.join('; ')}.` : null;
  }

  // ---- the last few balls or overs ----
  if (p.recentBalls !== null) {
    if (
      !fits(w, [], ['run', 'score', 'wicket', 'summary', 'hit', 'lose', 'take', 'team', 'bat', 'concede', 'rate', 'innings']) ||
      !scoped.length
    )
      return null;
    const inn = scoped.at(-1)!.innings,
      all = scoped.filter((b) => b.innings === inn);
    let left = p.recentBalls,
      from = all.length;
    while (from > 0 && left > 0) {
      from--;
      if (all[from].legal) left--;
    }
    const xs = all.slice(from);
    c.from(xs);
    return `In the last ${plural(xs.filter((b) => b.legal).length, 'ball')} of the ${xs[0].battingTeam} innings: ${plural(total(xs), 'run')}, ${plural(wicketsIn(xs), 'wicket')}, run rate ${Math.round((total(xs) * 600) / Math.max(1, xs.filter((b) => b.legal).length)) / 100} (${xs.map(ballSymbol).join(' ')}).`;
  }

  // ---- one over (of each innings that has it, unless one is named) ----
  if (p.over !== null) {
    if (!scoped.length) return p.over === 'last' ? 'No over has been completed yet.' : `Over ${p.over} hasn't been bowled yet${where}.`;
    const os = oversFrom(scoped),
      both = os.length > 1,
      n = os[0].over + 1;
    const each = (f: (o: (typeof os)[number]) => string) => os.map(f).join('; ');
    if (has('AFTER')) {
      if (!fits(w, ['AFTER'], ['run', 'score', 'wicket', 'summary', 'team', 'lose', 'innings', 'hit', 'take'])) return null;
      c.from(c.balls.filter((b) => os.some((o) => o.innings === b.innings && b.over <= o.over)));
      // "How many wickets fell after over 5?" may mean from there on, so say both.
      const later = (o: (typeof os)[number]) => {
        const xs = p.howMany ? c.balls.filter((b) => b.innings === o.innings && b.over > o.over) : [];
        return xs.length ? `, then ${plural(total(xs), 'run')} and ${plural(wicketsIn(xs), 'wicket')} after that` : '';
      };
      return `After over ${n}: ${each((o) => `${o.team} were ${scoreAt(o.balls.at(-1)!, c)}${o.legal < 6 && !s.result && o.innings === cur.innings ? ' (the over is still being bowled)' : later(o)}`)}.`;
    }
    if (fits(w, ['bowl'], ['bowler']) || fits(w, ['bowler'], ['bowl']) || fits(w, ['openbowl']))
      return `Over ${n} was bowled by ${joinNames(os.map((o) => `${o.bowler}${both ? ` (${o.team} innings)` : ''}`))}.`;
    if (fits(w, ['maiden'], ['over', 'bowl', 'score']))
      return `Over ${n}: ${each((o) => {
        const runs = plural(o.conceded, 'run');
        return `${o.legal === 6 && !o.conceded ? 'yes, a maiden' : `${o.legal < 6 ? 'not finished' : 'no, not a maiden'}, ${runs} conceded`} by ${o.bowler}${both ? ` (${o.team} innings)` : ''}`;
      })}.`;
    for (const k of Object.keys(COUNTED))
      if (fits(w, [k], ['ball', 'hit', 'bowl', 'score', 'run']))
        return `Over ${n}: ${each((o) => `${counted(count(o.balls, k), k)}${both ? ` in the ${o.team} innings` : ''}`)}.`;
    if (fits(w, ['out'], ['batter', 'player', 'wicket']) || (p.asksWho && fits(w, ['wicket'], ['lose', 'take']))) {
      const xs = scoped.filter((b) => b.wicket);
      return xs.length
        ? `Out in over ${n}: ${joinNames(xs.map((b) => `${b.dismissed} (${b.wicketKind}, bowler ${b.bowler})`))}.`
        : `Nobody was out in over ${n}.`;
    }
    if (
      !fits(
        w,
        [],
        ['run', 'score', 'summary', 'wicket', 'lose', 'take', 'concede', 'hit', 'ball', 'extra', 'team', 'bat', 'bowl', 'innings'],
      )
    )
      return null;
    return `Over ${n}, ${each((o) => `bowled by ${o.bowler} to ${o.team}: ${plural(o.run, 'run')}, ${plural(o.wicket, 'wicket')} (${o.balls.map(ballSymbol).join(' ')})`)}.`;
  }
  const perOver = (['wicket', 'six', 'four', 'boundary', 'dot'] as const).find((k) =>
    fits(w, ['eachover', k], ['lose', 'take', 'hit', 'ball', 'bowl', 'team', 'innings', 'over', 'score']),
  );
  if (perOver && scoped.length)
    return `${{ wicket: 'Wickets', six: 'Sixes', four: 'Fours', boundary: 'Boundaries', dot: 'Dot balls' }[perOver]} in each over. ${inns
      .map(
        (i) =>
          `${i.battingTeam}: ${oversFrom(scoped.filter((b) => b.innings === i.innings))
            .map((o) => o[perOver])
            .join(', ')}`,
      )
      .join('; ')}.`;
  if (fits(w, ['eachover'], ['run', 'score', 'over', 'summary', 'hit', 'team', 'innings']))
    return `Runs in each over. ${inns.map((i) => `${i.battingTeam}: ${i.overRuns.map((o) => `${o.runs}${o.wickets ? ` (${o.wickets}w)` : ''}`).join(', ')}`).join('; ')}.`;

  // ---- top 3 ----
  if (p.top !== null) {
    const n = p.top,
      OPT = ['MOST', 'BEST', 'batter', 'scorer', 'run', 'score', 'player', 'bowler', 'wicket', 'take', 'bowl'];
    if (!fits(w, [], OPT)) return null;
    if (has('bowler', 'wicket', 'bowl')) {
      const xs = [...bowls].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, n);
      return `Top ${xs.length} bowlers${where}: ${joinNames(xs.map((b) => `${b.name} (${b.wickets} for ${b.runs})`))}.`;
    }
    const xs = [...bats].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, n);
    return `Top ${xs.length} run scorers${where}: ${joinNames(xs.map((b) => `${b.name} ${b.runs} (${b.balls})`))}.`;
  }

  // ---- best / worst of something ----
  const high = has('MOST', 'BEST'),
    low = has('LEAST', 'WORST');
  if (high || low || has('EXPENSIVE', 'ECONOMICAL')) return leadersOf(c, high, low);

  // ---- first / last six, four, wicket, ball ----
  if (has('first', 'last')) {
    const which = has('first') ? 'first' : 'last';
    if (has('first') && has('last')) return null;
    if (fits(w, [which, 'ball'], ['summary', 'bowl', 'run', 'score', 'concede', 'result', 'hit', 'face'])) {
      const b = which === 'first' ? scoped[0] : scoped.at(-1);
      if (!b) return null;
      c.from([b]);
      return `${at(b).replace('ball', 'Ball')}: ${b.bowler} to ${b.batter}, ${b.wicket ? `wicket (${b.dismissed}, ${b.wicketKind})` : b.extraType ? `${plural(b.runsBat + b.extras, 'run')} (${ballSymbol(b)})` : b.runsBat === 6 ? 'SIX' : b.runsBat === 4 ? 'FOUR' : b.runsBat ? plural(b.runsBat, 'run') : 'no run'}.`;
    }
    if (which === 'first' && fits(w, ['first', 'stand'], ['run', 'score'])) {
      const xs = inns.filter((i) => i.partnerships.length);
      return `Opening partnership: ${xs.map((i) => `${i.partnerships[0].batters.join(' and ')}, ${plural(i.partnerships[0].runs, 'run')} (${i.battingTeam})`).join('; ')}.`;
    }
    const kind = has('six') ? 'six' : has('four', 'boundary') ? 'four' : has('wicket', 'out') ? 'wicket' : null;
    if (
      !kind ||
      !fits(
        w,
        [which],
        [
          'six',
          'four',
          'boundary',
          'wicket',
          'out',
          'hit',
          'take',
          'lose',
          'ball',
          'batter',
          'bowler',
          'player',
          'summary',
          'bowl',
          'score',
          'runout',
        ],
      ) ||
      !scoped.length
    )
      return null;
    const isIt = (b: Ball) => (kind === 'wicket' ? b.wicket : COUNTED[has('boundary') ? 'boundary' : kind][1](b));
    const xs = scoped.filter(isIt),
      b = which === 'first' ? xs[0] : xs.at(-1);
    const noun = has('boundary') ? 'boundary' : kind;
    if (!b) return `There hasn't been a ${noun} yet${here}.`;
    c.from([b]);
    if (kind === 'wicket')
      return `The ${which} wicket${where} was ${b.dismissed ?? b.batter} (${b.wicketKind}), ${b.wicketKind === 'run out' ? `off the bowling of ${b.bowler}` : `taken by ${b.bowler}`}, at ${at(b)}, with the score on ${scoreAt(b, c)}.`;
    return `The ${which} ${noun}${where} was hit by ${b.batter} off ${b.bowler}, at ${at(b)}.`;
  }

  // ---- how the match stands ----
  if (fits(w, ['matchover'])) return s.result ? `Yes. ${s.result}.` : `No, the match is still being played. ${summary(c)}`;
  if (p.innings && fits(w, ['AFTER'], ['score', 'run', 'team', 'wicket'])) return `${inns.map(scoreLine).join('; ')}.`;
  if (p.innings === 2 && fits(w, ['start'])) return `Yes, ${batTeam} are batting: ${scoreLine(cur)}.`;
  if (
    fits(w, ['ahead'], ['team', 'summary', 'play']) ||
    fits(w, ['win'], ['team']) ||
    fits(w, ['won'], ['team']) ||
    fits(w, ['result'], [])
  ) {
    if (s.result) return `${s.result}.`;
    const eq = equation(c);
    return `The match is still in progress, so there is no result yet. ${eq ? `${eq}, and are scoring at ${cur.runRate}` : `${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.overs} overs in the first innings`}.`;
  }
  if (fits(w, ['projected'], ['score', 'run', 'team', 'innings', 'rate'])) {
    if (s.result) return `The match is over: ${s.result}.`;
    if (cur.legalBalls < 6) return "It's too early to project a score: less than one over has been bowled in this innings.";
    return `I can't predict it, but at the current run rate of ${cur.runRate}, ${batTeam} would finish on about ${Math.round((cur.runs / cur.legalBalls) * s.oversPerInnings * 6)}${s.target ? ` (target ${s.target})` : ''}.`;
  }
  if (fits(w, ['bestplayer'], ['batter', 'bowler'])) {
    const bat = leaders(bats, (b) => b.runs)[0],
      bowl = leaders(
        leaders(bowls, (b) => b.wickets),
        (b) => b.runs,
        -1,
      )[0];
    return `The data has no such award. By the numbers, ${bat ? `the best with the bat is ${batLine(bat)}` : 'nobody has batted yet'}${bowl ? `; the best with the ball is ${bowlLine(bowl)}` : ''}.`;
  }

  // ---- the chase ----
  if (fits(w, ['need', 'rate'], ['run', 'team', 'chase']) || fits(w, ['need', 'eachover'], ['run', 'team', 'rate']))
    return s.requiredRunRate === null
      ? s.result
        ? `The match is over: ${s.result}.`
        : CHASE_NOT_STARTED
      : `Required run rate: ${neededRate(s.requiredRunRate)} (${equation(c)!.replace(/ \(.*/, '')}).`;
  if (has('need', 'chase') || fits(w, ['run', 'win'], ['ball', 'left', 'team'])) {
    if (!fits(w, [], ['need', 'chase', 'win', 'run', 'score', 'ball', 'team', 'left', 'bat', 'summary', 'over', 'won', 'target', 'ahead']))
      return null;
    if (s.result) return `The match is over: ${s.result}.`;
    if (s.target === null || cur.innings !== 2) return CHASE_NOT_STARTED;
    if (named && named !== batTeam) return `${named} have already batted; ${batTeam} are chasing ${s.target}.`;
    return `${equation(c)}.`;
  }
  if (fits(w, ['target'], ['run', 'score', 'chase', 'need']))
    return s.target === null ? 'There is no target yet; the first innings is in progress.' : `The target is ${s.target}.`;
  if (fits(w, ['left'], ['ball', 'over', 'wicket', 'innings', 'team', 'bat', 'chase', 'AFTER'])) {
    if (named && named !== batTeam && has('wicket')) {
      const i = s.innings.find((x) => x.battingTeam === named);
      if (i) return `${named} finished with ${plural(10 - i.wickets, 'wicket')} left: ${scoreLine(i)}.`;
    }
    if (s.result) return `The match is over: ${s.result}.`;
    if (named && named !== batTeam) {
      const i = s.innings.find((x) => x.battingTeam === named);
      return i ? `${named} have finished batting: ${scoreLine(i)}.` : `${named} haven't batted yet.`;
    }
    return has('wicket')
      ? `${batTeam} have ${plural(10 - cur.wickets, 'wicket')} left.`
      : `${plural(Math.max(0, s.oversPerInnings * 6 - cur.legalBalls), 'ball')} left in the ${batTeam} innings (${cur.overs} of ${s.oversPerInnings} overs bowled).`;
  }
  if (fits(w, ['run', 'rate'], ['team', 'bat', 'score', 'innings'])) {
    return scopedMatch
      ? `${inns.map((i) => `${i.battingTeam}: run rate ${i.runRate}`).join('; ')}.`
      : `Current run rate: ${cur.runRate} (${batTeam}).${s.requiredRunRate !== null ? ` Required run rate: ${neededRate(s.requiredRunRate)}.` : ''}`;
  }

  // ---- who is who ----
  if (fits(w, ['yettobat'], ['batter', 'player', 'team'])) {
    const i = inns.at(-1)!,
      left = battingOrder(i.battingTeam).filter((n) => !i.batters.some((b) => b.name === n));
    return left.length ? `Yet to bat for ${i.battingTeam}: ${joinNames(left)}.` : `Everyone has batted for ${i.battingTeam}.`;
  }
  if (fits(w, ['nextin'], ['batter', 'player', 'bat', 'team'])) {
    if (s.result) return `The match is over: ${s.result}.`;
    const next = battingOrder(batTeam).find((n) => !cur.batters.some((b) => b.name === n));
    return next ? `${next} is next in for ${batTeam}.` : `Everyone has batted for ${batTeam}.`;
  }
  if (fits(w, ['opener'], ['batter', 'player', 'team']))
    return `Openers: ${inns
      .map(
        (i) =>
          `${joinNames(
            battingOrder(i.battingTeam)
              .slice(0, 2)
              .map((n) => {
                const b = i.batters.find((x) => x.name === n);
                return b ? `${n} (${b.runs}${b.out ? '' : ' not out'})` : n;
              }),
          )} for ${i.battingTeam}`,
      )
      .join('; ')}.`;
  if (fits(w, ['openbowl'], ['bowler', 'player', 'team']))
    return `${inns
      .filter((i) => i.bowlers.length)
      .map((i) => `${i.bowlers[0].name} opened the bowling for ${s.teams.find((t) => t !== i.battingTeam)}`)
      .join('; ')}.`;
  if (fits(w, ['batfirst'], ['team']) || fits(w, ['batsecond'], ['team'])) {
    c.from([]);
    return s.innings.some((i) => i.legalBalls + i.runs > 0)
      ? `${s.teams[0]} batted first; ${s.teams[1]} bowled first and bat second.`
      : `${s.teams[0]} bat first, and ${s.teams[1]} second. No ball has been bowled yet.`;
  }
  if (fits(w, ['format'], ['play'])) {
    c.from([]);
    return `${s.oversPerInnings} overs a side: ${s.teams.join(' v ')}.`;
  }
  if (
    fits(w, ['squad'], ['team', 'player']) ||
    fits(w, ['playfor'], ['player', 'team']) ||
    (p.asksWho && fits(w, ['team'], ['player'])) ||
    fits(w, ['player'], ['team']) ||
    (named && p.asksWho && fits(w, ['play'], ['player', 'team']))
  ) {
    c.from([]);
    if (!named && !has('player', 'squad')) return `${s.teams.join(' and ')}.`;
    return `${(named ? [named] : s.teams).map(squadLine).join('. ')}.`;
  }
  if (!scopedMatch) {
    if (fits(w, ['nonstriker'], ['batter', 'AFTER']))
      return s.result
        ? `The match is over: ${s.result}.`
        : cur.nonStriker
          ? `${cur.nonStriker} is at the non-striker's end.`
          : 'A new batter is coming in.';
    if (fits(w, ['bat', 'team'], ['innings']) || fits(w, ['team', 'chase']))
      return s.result ? `The match is over: ${s.result}.` : `${batTeam} are batting.`;
    if (fits(w, ['bowl', 'team']) || fits(w, ['field', 'team']) || fits(w, ['field'], ['bowl']))
      return s.result ? `The match is over: ${s.result}.` : `${bowlTeam} are bowling and fielding.`;
    if (fits(w, ['team'], ['play']) || fits(w, ['play'], ['team'])) {
      c.from([]);
      return `${s.teams[0]} are playing ${s.teams[1]}, ${s.oversPerInnings} overs a side.`;
    }
    if (
      fits(w, ['bat'], ['crease', 'batter', 'player', 'strike']) ||
      fits(w, ['crease'], ['batter', 'player']) ||
      fits(w, ['strike'], ['batter', 'face']) ||
      fits(w, ['batter'], []) ||
      fits(w, ['face'], ['batter', 'ball'])
    ) {
      if (s.result) return `The match is over: ${s.result}.`;
      const line = (n: string | null) => {
        const b = cur.batters.find((x) => x.name === n);
        return b ? `${b.name} (${b.runs} off ${b.balls})` : 'a new batter';
      };
      c.from(c.balls.filter((b) => b.innings === cur.innings && [cur.striker, cur.nonStriker].includes(b.batter)));
      return cur.striker || cur.nonStriker
        ? `${cur.striker ? `${line(cur.striker)} is on strike` : 'A new batter is coming in'}, with ${line(cur.nonStriker)} at the other end.`
        : null;
    }
    if ((fits(w, ['bowl'], ['bowler', 'player']) || fits(w, ['bowler'], [])) && !p.howMany) {
      c.from(c.balls.slice(-1));
      return s.result ? `The match is over: ${s.result}.` : cur.currentBowler ? `${cur.currentBowler} is bowling for ${bowlTeam}.` : null;
    }
    if (fits(w, ['stand'], ['run', 'score', 'summary', 'batter', 'play'])) {
      const x = cur.partnerships.at(-1);
      if (x)
        c.from(
          standBalls(
            c.balls.filter((b) => b.innings === cur.innings),
            x.batters,
          ),
        );
      return x?.active
        ? `The current partnership is ${x.runs} off ${plural(x.balls, 'ball')}, between ${x.batters.join(' and ')}.`
        : 'A new partnership is about to start.';
    }
    if (fits(w, ['innings'], ['play', 'bat'])) return `Innings ${cur.innings} of 2 is being played: ${scoreLine(cur)}.`;
  }

  // "Who is batting for Mumbai?" once their innings is over
  if (named && p.asksWho && fits(w, ['bat'], ['batter', 'crease']) && (s.result || named !== batTeam)) {
    const i = s.innings.find((x) => x.battingTeam === named);
    return i
      ? `${named} have finished batting: ${scoreLine(i)}.${s.result ? '' : ` ${batTeam} are batting now.`}`
      : `${named} haven't batted yet.`;
  }
  if (named && p.asksWho && fits(w, ['bowl'], ['bowler']))
    return s.result
      ? `The match is over: ${s.result}.`
      : named === bowlTeam && cur.currentBowler
        ? `${cur.currentBowler} is bowling for ${bowlTeam}.`
        : `${bowlTeam} are bowling now, not ${named}.`;
  if (named && /^T (bat|bowl|field)$/.test(p.shape) && !s.result) {
    c.from(c.balls.slice(-1));
    return `${(named === batTeam) === has('bat') ? 'Yes' : 'No'}, ${batTeam} are batting and ${bowlTeam} are bowling.`;
  }
  // ---- lists: who hit sixes, who took wickets ----
  if (p.asksWho && !p.howMany) {
    for (const k of ['six', 'four'] as const)
      if (fits(w, [k], ['hit', 'batter', 'player', 'score'])) {
        const xs = bats
          .filter((b) => b[k === 'six' ? 'sixes' : 'fours'])
          .sort((a, b) => (k === 'six' ? b.sixes - a.sixes : b.fours - a.fours));
        c.from(scoped.filter(COUNTED[k][1]));
        return xs.length
          ? `${k === 'six' ? 'Sixes' : 'Fours'}${where}: ${joinNames(xs.map((b) => `${b.name} (${k === 'six' ? b.sixes : b.fours})`))}.`
          : `Nobody has hit a ${k} yet${here}.`;
      }
    if (fits(w, ['wicket'], ['take', 'bowler', 'player']) && has('take', 'bowler')) {
      const xs = bowls.filter((b) => b.wickets).sort((a, b) => b.wickets - a.wickets);
      c.from(scoped.filter(bowlersWicket));
      return xs.length
        ? `Wickets${where}: ${joinNames(xs.map((b) => `${b.name} (${b.wickets})`))}.`
        : `No bowler has taken a wicket yet${here}.`;
    }
  }
  if (fits(w, ['wicketless'], ['bowler', 'player', 'bowl'])) {
    const xs = bowls.filter((b) => !b.wickets);
    return xs.length ? `Without a wicket${where}: ${joinNames(xs.map((b) => b.name))}.` : `Every bowler has taken a wicket${here}.`;
  }
  if (p.howMany && fits(w, ['bowler'], ['bowl', 'used', 'player']))
    return `${inns.map((i) => `${s.teams.find((t) => t !== i.battingTeam)} have used ${plural(i.bowlers.length, 'bowler')}`).join('; ')}.`;

  // ---- counts, for the match, a team or an innings ----
  const missing = p.teams.filter((t) => !s.innings.some((i) => i.battingTeam === t));
  if (missing.length && !has('take', 'bowl', 'concede', 'field')) return `${missing[0]} haven't batted yet.`;
  const per = (f: (i: InningsCard) => string) => `${inns.map(f).join('; ')}.`;
  const of = (i: InningsCard) => scoped.filter((b) => b.innings === i.innings);
  if (fits(w, ['fow'], ['team', 'summary', 'score', 'innings']) || (fits(w, ['wicket', 'lose']) && /^wicket lose/.test(p.shape))) {
    c.from(scoped.filter((b) => b.wicket));
    return `Fall of wickets. ${per((i) => `${i.battingTeam}: ${i.fallOfWickets.length ? i.fallOfWickets.map((f) => `${f.wicketNumber}-${f.score} (${f.batter}, ${f.overLabel})`).join(', ') : 'none yet'}`)}`;
  }
  const VERB = ['hit', 'score', 'team', 'bat', 'innings', 'run', 'take'];
  if (fits(w, ['six'], VERB)) return per((i) => `${i.battingTeam}: ${plural(i.sixes, 'six')}`);
  if (fits(w, ['boundary'], VERB) && p.howMany)
    return per(
      (i) => `${i.battingTeam}: ${counted(i.fours + i.sixes, 'boundary')} (${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')})`,
    );
  if (fits(w, ['four'], VERB) || fits(w, ['boundary'], VERB) || fits(w, ['four', 'six'], VERB))
    return per((i) => `${i.battingTeam}: ${plural(i.fours, 'four')}, ${plural(i.sixes, 'six')}`);
  for (const k of ['single', 'two', 'three'])
    if (fits(w, [k], [...VERB, 'ball']) && scoped.length) return per((i) => `${i.battingTeam}: ${counted(count(of(i), k), k)}`);
  for (const k of ['wide', 'noball'])
    if (fits(w, [k], ['ball', 'bowl']) && !p.teams.length && scoped.length)
      return per((i) => `${i.battingTeam} innings: ${counted(count(of(i), k), k)}`);
  if (
    ['extra', 'wide', 'noball', 'bye', 'legbye'].some((k) =>
      fits(w, [k], ['run', 'bowl', 'concede', 'team', 'innings', 'ball', 'score', 'extra', 'wide', 'noball', 'bye', 'legbye']),
    )
  ) {
    if (p.teams.length && p.role !== 'innings') return null; // "Mumbai's extras": given away or received? don't guess
    return per(
      (i) =>
        `${i.battingTeam} innings: ${plural(i.extras.total, 'extra')} (${i.extras.wd} from wides, ${i.extras.nb} from no-balls, ${plural(i.extras.b, 'bye')}, ${plural(i.extras.lb, 'leg bye')})`,
    );
  }
  if (fits(w, ['dot'], ['ball', 'bowl', 'team', 'face', 'innings', 'play']) && scoped.length)
    return p.teams.length && has('bowl') ? null : per((i) => `${i.battingTeam} innings: ${counted(count(of(i), 'dot'), 'dot')}`);
  if (fits(w, ['maiden'], ['over', 'bowl']) && !p.teams.length && scoped.length)
    return `${plural(oversFrom(scoped).filter((o) => o.legal === 6 && o.conceded === 0).length, 'maiden over')} so far${here}.`;
  for (const [k, [kind, one, many]] of Object.entries(KINDS))
    if (
      fits(w, [k], ['out', 'take', 'batter', 'player', 'wicket', 'team', 'lose', 'fow']) &&
      scoped.length &&
      !(p.teams.length && k === 'catch')
    ) {
      const xs = scoped.filter((b) => b.wicketKind === kind);
      c.from(xs);
      return `${xs.length} ${xs.length === 1 ? one : many}${where}${xs.length ? `: ${joinNames(xs.map((b) => `${b.dismissed}${b.fielder && k !== 'lbw' ? ` (${k === 'catch' ? 'caught' : k === 'stumped' ? 'stumped' : 'thrown'} by ${b.fielder})` : ''}`))}` : ' so far'}.`;
    }
  if (
    (p.howMany ? /\b(?:batter|wicket)(?: out| lose)? bowl$/ : p.asksWho ? /\bout bowl$/ : /^$/).test(p.shape || ' ') &&
    fits(w, ['bowl'], ['batter', 'out', 'wicket', 'lose'])
  ) {
    const xs = scoped.filter((b) => b.wicketKind === 'bowled');
    c.from(xs);
    return `${plural(xs.length, 'batter')} bowled${xs.length ? `: ${joinNames(xs.map((b) => b.dismissed!))}` : ' so far'}.`;
  }
  if (fits(w, ['wicket', 'take'], ['team', 'bowl', 'bowler', 'innings']) && p.teams.length === 1) {
    const i = s.innings.find((x) => x.battingTeam !== named);
    return i ? `${named} have taken ${plural(i.wickets, 'wicket')}.` : `${named} haven't bowled yet.`;
  }
  if (fits(w, ['wicket'], ['lose', 'take', 'team', 'out', 'innings', 'batter', 'bat', 'score']))
    return per((i) => `${i.battingTeam} have lost ${plural(i.wickets, 'wicket')}`);
  if (fits(w, ['out', 'NOT'], ['batter', 'player', 'AFTER']))
    return `${(p.teams.length || p.innings ? inns : [cur]).map((i) => `Not out for ${i.battingTeam}: ${joinNames(i.batters.filter((b) => !b.out).map((b) => b.name)) || 'nobody'}`).join('; ')}.`;
  if (fits(w, ['out'], ['batter', 'player', 'team'])) {
    c.from(scoped.filter((b) => b.wicket));
    return per((i) => {
      const o = i.batters.filter((b) => b.out).map((b) => b.name);
      return `${i.battingTeam}: ${o.length ? `${o.length} out (${joinNames(o)})` : 'nobody out'}`;
    });
  }
  for (const [k, lo, hi, label] of [
    ['fifty', 50, 99, 'a fifty'],
    ['century', 100, Infinity, 'a century'],
  ] as const) {
    if (fits(w, [k], ['score', 'hit', 'batter', 'run', 'player'])) {
      const xs = bats.filter((b) => b.runs >= lo && b.runs <= hi);
      return xs.length
        ? `${joinNames(xs.map((b) => `${b.name} (${b.runs})`))} ${xs.length > 1 ? 'have' : 'has'} scored ${label}.`
        : `Nobody has scored ${label} yet${here}.`;
    }
  }
  if (fits(w, ['duck'], ['score', 'out', 'batter', 'player'])) {
    const xs = bats.filter((b) => b.out && b.runs === 0);
    return xs.length ? `Out for a duck: ${joinNames(xs.map((b) => b.name))}.` : `Nobody has been out for a duck${here}.`;
  }
  if (fits(w, ['over'], ['bowl', 'bat', 'face', 'innings', 'play', 'team']) && !p.asksWho)
    return per((i) => `${i.battingTeam} innings: ${i.overs} of ${s.oversPerInnings} overs bowled`);

  // ---- the score ----
  if (fits(w, ['summary'], ['innings', 'play', 'team']))
    return scopedMatch
      ? `${inns.map(scoreLine).join('; ')}.${bats.length ? ` Most runs: ${batLine(leaders(bats, (b) => b.runs)[0])}.` : ''}`
      : summary(c);
  if (fits(w, [], ['run', 'score', 'summary', 'innings', 'team', 'bat', 'hit', 'wicket', 'play']) && (w.size > 0 || scopedMatch)) {
    if ((has('hit') && !has('run')) || (has('play') && !has('score', 'summary')) || /^which (?!T\b|team|innings)/.test(p.shape))
      return null;
    const lines = inns.map(scoreLine);
    if (!scopedMatch) {
      if (s.result) lines.push(s.result);
      else if (s.target !== null && cur.innings === 2) lines.push(`target ${s.target}`);
    }
    return `${lines.join('; ')}.`;
  }
  return null;
}

/** "Which team has hit more sixes?" */
function aboutTeams(c: Ctx): string | null {
  const { s, p } = c,
    w = p.words,
    OPT = ['team', 'hit', 'score', 'take', 'MOST', 'play', 'bat', 'ball', 'lose'];
  if (p.players.length || p.threshold || p.numbers.length) return null;
  if (!(w.has('team') || p.teams.length === 2)) return null;
  const metric =
    (['six', 'four', 'boundary', 'dot', 'extra', 'wicket', 'run'] as const).find((k) => fits(w, [k], OPT)) ??
    (fits(w, ['score'], OPT) ? 'run' : null);
  if (!metric) return null;
  const value = (i: InningsCard) =>
    metric === 'six'
      ? i.sixes
      : metric === 'four'
        ? i.fours
        : metric === 'boundary'
          ? i.fours + i.sixes
          : metric === 'extra'
            ? i.extras.total
            : metric === 'wicket'
              ? i.wickets
              : metric === 'run'
                ? i.runs
                : count(
                    c.balls.filter((b) => b.innings === i.innings),
                    'dot',
                  );
  const what = {
    six: 'sixes',
    four: 'fours',
    boundary: 'boundaries',
    dot: 'dot balls',
    extra: 'extras in their innings',
    wicket: 'wickets lost',
    run: 'runs',
  }[metric];
  if (metric === 'wicket' && w.has('take'))
    return `Wickets taken: ${s.teams.map((t) => `${t} ${s.innings.find((i) => i.battingTeam !== t)?.wickets ?? 0}`).join(', ')}.`;
  c.from(c.balls);
  if (s.innings.length === 1)
    return `Only ${s.innings[0].battingTeam} have batted so far: ${value(s.innings[0])} ${value(s.innings[0]) === 1 ? { six: 'six', four: 'four', boundary: 'boundary', dot: 'dot ball', extra: 'extra in their innings', wicket: 'wicket lost', run: 'run' }[metric] : what}.`;
  const [a, b] = s.innings,
    [x, y] = [value(a), value(b)],
    fewer = /\b(?:fewer|less)\b/.test(p.asked);
  return x === y
    ? `Level: ${a.battingTeam} and ${b.battingTeam} both have ${x} ${what}.`
    : x > y !== fewer
      ? `${a.battingTeam} have ${fewer ? 'fewer' : 'more'} ${what}: ${x} to ${y}.`
      : `${b.battingTeam} have ${fewer ? 'fewer' : 'more'} ${what}: ${y} to ${x}.`;
}

/** The most, the best, the least and the worst of something. */
function leadersOf(c: Ctx, high: boolean, low: boolean): string | null {
  const { p, inns, bats, bowls, scoped, where } = c;
  const w = p.words,
    has = (...xs: string[]) => xs.some((x) => w.has(x));
  const Q = ['MOST', 'BEST', 'LEAST', 'WORST', 'player'];
  const each = (names: string[]) => `${joinNames(names)} ${names.length > 1 ? 'have each' : 'has'}`;
  if (has('team') && high && !has('over', 'stand')) return aboutTeams(c);
  if (p.pluralOvers && has('bowl') && !has('EXPENSIVE', 'ECONOMICAL')) {
    if (!has('MOST', 'LEAST') || !fits(w, ['over', 'bowl'], [...Q, 'bowler'])) return null;
    const top = leaders(bowls, (b) => b.legalBalls, low ? -1 : 1);
    return top.length ? `${each(top.map((b) => b.name))} bowled the ${low ? 'fewest' : 'most'}${where}: ${top[0].overs} overs.` : null;
  }
  // "the highest score in an over", "most sixes in an over", "the most expensive over"
  if (has('over', 'eachover')) {
    const overs = oversFrom(scoped);
    // "The best over for Chennai": their best with the bat, or with the ball? Two readings, so no guess.
    if (!overs.length || (p.teams.length && has('BEST', 'WORST') && !has('bowl', 'bowler', 'run', 'score'))) return null;
    const down = has('LEAST', 'ECONOMICAL');
    const metric = (['wicket', 'six', 'four', 'boundary', 'dot'] as const).find((k) => w.has(k)) ?? 'run';
    if (
      !fits(
        w,
        [],
        [
          'over',
          'eachover',
          ...Q,
          'EXPENSIVE',
          'ECONOMICAL',
          'run',
          'score',
          'concede',
          'hit',
          'bowler',
          'bowl',
          'team',
          'take',
          'lose',
          'ball',
          metric,
        ],
      )
    )
      return null;
    const pool = down ? overs.filter((o) => o.legal === 6) : overs;
    const top = leaders(pool, (o) => o[metric], down ? -1 : 1);
    if (!top.length) return 'No over has been completed yet.';
    c.from(top.flatMap((o) => o.balls));
    const n = top[0][metric];
    const what = metric === 'run' || metric === 'wicket' ? plural(n, metric) : counted(n, metric);
    const label = `The ${down ? 'fewest' : 'most'} ${{ run: 'runs', wicket: 'wickets', boundary: 'boundaries', dot: 'dot balls', six: 'sixes', four: 'fours' }[metric]} in an over so far`;
    if (n === 0 && !down) return `There hasn't been a ${metric} in any over yet${where}.`;
    if (top.length > 3) return `${label}: ${what}, in ${top.length} different overs.`;
    return `${label}: ${what}, in ${joinNames(top.map((o) => `${overName(o)} (bowled by ${o.bowler})`))}.`;
  }
  // "the best bowler's economy" is about the best bowler, not the best economy
  if (/\bBEST bowler econ\b/.test(p.shape) && fits(w, ['BEST', 'bowler', 'econ'], ['rate'])) {
    const top = leaders(
      leaders(bowls, (b) => b.wickets),
      (b) => b.runs,
      -1,
    )[0];
    if (top) c.from(scoped.filter((b) => b.bowler === top.name));
    return top ? `The best bowler${where || ' so far'} is ${bowlLine(top)}.` : `Nobody has bowled yet${where}.`;
  }
  if (has('econ', 'ECONOMICAL', 'EXPENSIVE')) {
    if (!fits(w, [], [...Q, 'econ', 'ECONOMICAL', 'EXPENSIVE', 'rate', 'bowler', 'bowl'])) return null;
    const worst = has('EXPENSIVE', 'WORST') || (has('econ') && has('MOST') && !has('ECONOMICAL'));
    const min = bowls.filter((b) => b.legalBalls >= 6);
    const top = leaders(min.length ? min : bowls, (b) => b.economy, worst ? 1 : -1);
    if (!top.length) return `Nobody has bowled yet${where}.`;
    c.from(scoped.filter((b) => top.some((t) => t.name === b.bowler)));
    return `The ${worst ? 'highest' : 'best'} economy rate${where} is ${top[0].economy}, by ${joinNames(top.map((b) => `${b.name} (${plural(b.runs, 'run')} in ${b.overs} overs)`))}${min.length ? ', among bowlers with at least 1 over' : ''}.`;
  }
  if (has('strike')) {
    if (!fits(w, ['strike'], [...Q, 'rate', 'batter', 'bat'])) return null;
    const min = bats.filter((b) => b.balls >= 5);
    const top = leaders(min.length ? min : bats.filter((b) => b.balls), (b) => b.strikeRate, low ? -1 : 1);
    if (!top.length) return `Nobody has faced a ball yet${where}.`;
    c.from(scoped.filter((b) => top.some((t) => t.name === b.batter)));
    return `The ${low ? 'lowest' : 'highest'} strike rate${where} is ${top[0].strikeRate}, by ${joinNames(top.map((b) => `${b.name} (${b.runs} off ${b.balls})`))}${min.length ? ', among batters who have faced at least 5 balls' : ''}.`;
  }
  if (has('stand')) {
    if (!high || !fits(w, ['stand'], [...Q, 'run', 'score', 'batter'])) return null;
    const top = leaders(
      inns.flatMap((i) => i.partnerships),
      (x) => x.runs,
    );
    c.from(top.flatMap((x) => standBalls(scoped, x.batters)));
    return top.length
      ? top.length > 1
        ? `The biggest partnerships${where} are ${top[0].runs} each: ${top.map((x) => `${x.batters.join(' and ')} (${plural(x.balls, 'ball')})`).join('; ')}.`
        : `The biggest partnership${where} is ${top[0].runs}, by ${top[0].batters.join(' and ')} (${plural(top[0].balls, 'ball')}).`
      : null;
  }
  if (low) return null; // "lowest score" and the like: too many readings, so no guess
  const most = (
    top: { name: string }[],
    n: number,
    verb: string,
    what: string,
    none: string,
    side: 'batter' | 'bowler',
    only?: (b: Ball) => boolean,
  ) => {
    if (!top.length || !n) return none;
    c.from(scoped.filter((b) => top.some((t) => t.name === b[side]) && (!only || only(b))));
    return `${each(top.map((b) => b.name))} ${verb} the most ${what}${where}: ${n}.`;
  };
  for (const k of ['six', 'four', 'boundary'])
    if (has(k) && has('concede')) {
      if (!fits(w, [k, 'concede'], [...Q, 'bowler', 'bowl', 'hit']) || !scoped.length) return null;
      const n = (name: string) =>
          count(
            scoped.filter((b) => b.bowler === name),
            k,
          ),
        top = leaders(bowls, (b) => n(b.name));
      return most(
        top,
        top.length ? n(top[0].name) : 0,
        'been hit for',
        { six: 'sixes', four: 'fours', boundary: 'boundaries' }[k]!,
        `No bowler has been hit for a ${k} yet${where}.`,
        'bowler',
        COUNTED[k][1],
      );
    }
  for (const [k, key] of [
    ['six', 'sixes'],
    ['four', 'fours'],
  ] as const) {
    if (!has(k)) continue;
    if (!fits(w, [k], [...Q, 'hit', 'batter', 'score'])) return null;
    const top = leaders(bats, (b) => b[key]);
    return most(top, top[0]?.[key] ?? 0, 'hit', key, `No ${key} have been hit yet${where}.`, 'batter', COUNTED[k][1]);
  }
  if (has('boundary')) {
    if (!fits(w, ['boundary'], [...Q, 'hit', 'batter', 'score'])) return null;
    const top = leaders(bats, (b) => b.fours + b.sixes);
    return most(
      top,
      top.length ? top[0].fours + top[0].sixes : 0,
      'hit',
      'boundaries',
      `No boundaries have been hit yet${where}.`,
      'batter',
      COUNTED.boundary[1],
    );
  }
  if (has('dot')) {
    if (!fits(w, ['dot'], [...Q, 'ball', 'bowl', 'bowler']) || !scoped.length) return null;
    const dots = (n: string) =>
        count(
          scoped.filter((x) => x.bowler === n),
          'dot',
        ),
      top = leaders(bowls, (b) => dots(b.name));
    return most(top, top.length ? dots(top[0].name) : 0, 'bowled', 'dot balls', `No dot balls yet${where}.`, 'bowler', COUNTED.dot[1]);
  }
  if (has('concede')) {
    if (!fits(w, ['concede'], [...Q, 'run', 'bowler', 'bowl', 'hit'])) return null;
    const top = leaders(bowls, (b) => b.runs);
    return most(top, top[0]?.runs ?? 0, 'conceded', 'runs', `Nobody has conceded a run yet${where}.`, 'bowler');
  }
  if (has('face')) {
    if (!fits(w, ['face'], [...Q, 'ball', 'batter'])) return null;
    const top = leaders(bats, (b) => b.balls);
    return most(top, top[0]?.balls ?? 0, 'faced', 'balls', `Nobody has faced a ball yet${where}.`, 'batter');
  }
  if (has('catch')) {
    if (!fits(w, ['catch'], [...Q, 'take']) || !scoped.length) return null;
    const by = new Map<string, number>();
    for (const b of scoped) if (b.wicketKind === 'caught' && b.fielder) by.set(b.fielder, (by.get(b.fielder) ?? 0) + 1);
    const top = leaders(
      [...by].map(([name, n]) => ({ name, n })),
      (x) => x.n,
    );
    c.from(scoped.filter((b) => b.wicketKind === 'caught'));
    return top.length
      ? `${each(top.map((t) => t.name))} taken the most catches${where}: ${top[0].n}.`
      : `No catches have been taken yet${where}.`;
  }
  if (/\bfielders?\b/.test(p.asked)) return null; // a fielder's wickets are catches, stumpings and run outs: ask-rarer.ts
  if (has('wicket', 'bowler', 'bowl')) {
    if (!fits(w, [], [...Q, 'wicket', 'bowler', 'bowl', 'take', 'summary'])) return null;
    const top = leaders(bowls, (b) => b.wickets);
    if (!top.length || !top[0].wickets) return `No bowler has taken a wicket yet${where}.`;
    if (has('wicket') && top.length > 1) {
      c.from(scoped.filter((b) => top.some((t) => t.name === b.bowler)));
      return `${joinNames(top.map((b) => b.name))} have taken the most wickets${where}, ${top[0].wickets} each.`;
    }
    const best = leaders(top, (b) => b.runs, -1)[0];
    c.from(scoped.filter((b) => b.bowler === best.name));
    return `The best bowler${where || ' so far'} is ${best.name}: ${plural(best.wickets, 'wicket')} for ${plural(best.runs, 'run')} in ${best.overs} overs.`;
  }
  if (fits(w, ['summary'], Q)) {
    // "best figures"
    const best = leaders(
      leaders(bowls, (b) => b.wickets),
      (b) => b.runs,
      -1,
    )[0];
    if (best) c.from(scoped.filter((b) => b.bowler === best.name));
    return best ? `The best bowling figures${where || ' so far'}: ${bowlLine(best)}.` : `Nobody has bowled yet${where}.`;
  }
  if (fits(w, [], [...Q, 'run', 'score', 'scorer', 'batter', 'bat', 'hit']) && has('run', 'score', 'scorer', 'batter', 'bat')) {
    const top = leaders(bats, (b) => b.runs);
    if (!top.length) return `Nobody has batted yet${where}.`;
    c.from(scoped.filter((b) => top.some((t) => t.name === b.batter)));
    return topScorerLine(top, where);
  }
  return null;
}
