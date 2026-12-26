import type { InningsCard, MatchState } from '../cricket/scorecard.js';
import { wordsToDigits } from './grounding.js';

/**
 * Is what the AI says about an innings true? A summary is two sentences about a total, so it can
 * be read word by word:
 *  1. Only the words below can state the facts. Any other word is an opinion or a story ("this
 *     narrow margin could prove decisive", before a chase won by 9 wickets).
 *  2. Every number needs a meaning (a score, the target, the margin, overs, fours...), and has to
 *     be right for the team it is said of.
 *  3. So does everything said about the match: who won, who reached the target, who needs the runs.
 * What can't be understood is turned down too, and the AI writes it again.
 */
const WORDS = new Set(
  `a an the and but or so with at in on of for from to by after over overs their its it this that these those which who whose is are was were be been being has have had having
  will would now also then as while when than there both each every per all not no never any until before during into against within without out up down off way
  first second innings total totals board run runs rate wicket wickets ball balls four fours six sixes boundary boundaries target match game team side sides loss result response margin hand spare remaining standing they them
  bat bats batted batting bowled bowling make makes made making score scores scored scoring hit hits hitting strike struck striking post posts posted posting put puts putting manage managed managing compiled
  finish finishes finished finishing end ends ended ending close closes closed closing complete completes completed completing reach reaches reached reaching get gets got getting go goes went going come comes came coming
  take takes took taken taking set sets setting leave leaves left leaving give gives gave given giving help helped helping mean means meant meaning include includes included including
  average averages averaged averaging half halfway midway stage mark point before eventually final opening
  start starts started starting begin begins began beginning move moves moved moving progress progressed progressing advance advanced advancing conclude concludes concluded concluding
  need needs needed needing require requires required requiring must chase chases chased chasing pursue pursued pursuing pursuit reply replied replying respond responded responding
  win wins won winning victory beat beats beaten beating defeated defeating lose loses lost losing tie tied ties level equal equals equalled equaled equalling same matched matching
  clinch clinched clinching achieve achieves achieved achieving secure secured securing seal sealed sealing claim claimed claiming pass passed passing past meet met meeting surpass surpassed surpassing exceed exceeded exceeding enough successfully successful
  fail fails failed failing unable can could do did does fall falls fell falling short restrict restricted restricting held kept limited defend defended defending`.split(
    /\s+/,
  ),
);

/** In the text we check, the side whose innings it is becomes U and the other one O. */
type Team = 'U' | 'O';

/** Named, but what follows isn't said of them: "beat O", "against O", "level with O". */
const ASIDE =
  /(?:\b(?:against|versus|by|over|than|from|beat|beats|beating|defeat\w*|match(?:ed|ing)|equal\w*|(?:match\w*|equal\w*) the (?:total|score) of|level with|pass(?:ed|ing)?|past)|(?<!\b(?:innings|total|score|chase|reply|response|overs)) of) $/;
/** Named as what somebody else does something to: "set O 82 to win after making 81/4". */
const OBJECT = /\b(?:set|sets|setting|gives?|gave|giving|leav\w+|left|restrict\w*|held|kept|limited|for|to|with|meant|means) $/;

/** The team that the words at this place of a sentence are about, if one is named. */
function subject(x: string, at: number): Team | null {
  const named = [...x.slice(0, at).matchAll(/\b[UO]\b/g)].reverse();
  for (const m of named) {
    const lead = x.slice(0, m.index),
      between = x.slice(m.index, at);
    if (!ASIDE.test(lead) && !(OBJECT.test(lead) && /\b(?:after|having|by \w+ing)\b|, \w+ing\b/.test(between))) return m[0] as Team;
  }
  if (named.length || !/^(?:after |while |when |in )?$/.test(x.slice(0, at))) return null;
  // "Chasing 75, U made 61/7": the name follows.
  for (const m of x.matchAll(/, (?:[a-z]+ )*?([UO])\b/g)) if (!ASIDE.test(x.slice(0, m.index + m[0].length - 1))) return m[1] as Team;
  return null;
}

/** The text in small letters, with digits for number words, U and O for the teams, and no 's or n't. */
function simplify(text: string, us: string, them: string): string {
  let t = wordsToDigits(
    ` ${text.toLowerCase()} `
      .replace(/[‘’]/g, "'")
      .replace(/\bcannot\b/g, 'can not')
      .replace(/\b(could|did|do|does|was|were|has|had|is|are|would)n't\b/g, '$1 not')
      .replace(/'s\b|(?<=s)'(?= )/g, '')
      .replace(/(\w)-(?=(?:run|wicket|over|ball)s?\b)/g, '$1 ')
      .replace(/\bby a (run|wicket)\b/g, 'by 1 $1'),
  ).replace(/\s+/g, ' ');
  for (const [name, letter] of [
    [us, 'U'],
    [them, 'O'],
  ]) {
    const n = name.toLowerCase();
    t = t.replace(new RegExp(`\\b(?:the )?(?:${[n, ...n.split(' ')].join('|')})\\b`, 'g'), letter);
  }
  return t
    .replace(/\b(?:their |the )?(?:opponents?|opposition)\b|\bthe other (?:side|team)\b/g, 'O')
    .replace(/\b(?:they|them|the batting side)\b/g, 'U');
}

/** The score of an innings after so many overs. */
export function scoreAfter(i: InningsCard, overs: number) {
  const xs = i.overRuns.filter((o) => o.over < overs);
  return { runs: xs.reduce((n, o) => n + o.runs, 0), wickets: xs.reduce((n, o) => n + o.wickets, 0) };
}

const NOT = String.raw`(?:\b(not|never|fail\w* to|unable to)\b(?: \w+){0,2}? )?`;
/** After a number: it counts something else than runs. */
const OTHER = String.raw`(?! (?:overs?|balls?|wickets?|fours?|six))`;
/** A long pattern, read everywhere in a sentence. */
const all = (strings: TemplateStringsArray, ...parts: string[]) => new RegExp(String.raw(strings, ...parts), 'g');

export interface Reading {
  /** What is not true, or not in the notes. The AI is told, and tries again. */
  wrong: string | null;
  /** Does it say the total, and what that means: the target, or how the match ended? */
  total: boolean;
  outcome: boolean;
}

export function readSummary(text: string, s: MatchState, i: InningsCard): Reading {
  const out: Reading = { wrong: null, total: false, outcome: false };
  const no = (reason: string) => {
    out.wrong ??= reason;
  };
  const name: Record<Team, string> = { U: i.battingTeam, O: s.teams.find((t) => t !== i.battingTeam)! };

  // ---- 1. the words ----
  const odd = /[^\P{N}0-9]/u.exec(text); // other scripts' digits, fractions, superscripts
  if (odd) no(`"${odd[0]}" is not a plain number`);
  const plain = simplify(text, name.U, name.O);
  const own = (plain.match(/\p{L}+/gu) ?? []).find((w) => !WORDS.has(w) && !/^[UO]$/.test(w));
  if (own) no(`"${own}" is your own opinion or addition. Say only what the notes say, in plain words`);
  if (out.wrong) return out;

  // ---- the facts ----
  const early = i.innings === 1,
    result = early ? null : s.result,
    won = !!result?.startsWith(name.U),
    lost = !!result?.startsWith(name.O),
    tied = !!result && !won && !lost,
    winner: Team | null = won ? 'U' : lost ? 'O' : null;
  const margin = /by (\d+) (run|wicket)/.exec(result ?? '');
  const target = early ? i.runs + 1 : s.target!;
  const setter: Team = early ? 'U' : 'O',
    chaser: Team = early ? 'O' : 'U';
  const undecided = tied ? 'the match was tied' : 'nobody has won yet';
  /** The innings of a team, if it has batted. A sentence that names nobody is about this one. */
  const card = (t: Team | null) => (t === 'O' ? s.innings.find((x) => x.battingTeam === name.O && x.innings < i.innings) : i);

  let targetSaid = false;
  const isTarget = (n: string) => {
    targetSaid = true;
    if (Number(n) !== target) no(`the target is ${target}, not ${n}`);
    if (early) out.outcome = true;
  };
  const isMargin = (n: string, unit: string, short = false) => {
    if (short && !won && result && Number(n) === target - i.runs) return; // 13 runs off a tie are 14 off the target
    if (!margin || Number(n) !== Number(margin[1]) || unit !== margin[2])
      no(margin ? `the margin was ${margin[1]} ${margin[2]}${margin[1] === '1' ? '' : 's'}` : result ? undecided : 'the match is not over');
  };
  /** A figure of a team's innings. */
  const isFigure = (n: string, who: Team | null, of: (c: InningsCard) => number, what: string) => {
    const c = card(who);
    if (!c) no(`${name.O} have not batted yet`);
    else if (Number(n) !== of(c)) no(`"${what.replace('#', n)}" is wrong for ${c.battingTeam}: that is ${of(c)}`);
  };
  /** They got to the target, or they didn't. */
  const reached = (yes: boolean, who: Team | null) => {
    if (early) no('nobody has chased the target yet');
    else if (who === 'O') no(`${name.U} are the ones who chased the target, not ${name.O}`);
    else if (yes !== won) no(`${name.U} ${won ? 'did' : 'did not'} reach the target`);
  };
  const hasTarget = (t: Team | null) => {
    if (t && t !== chaser) no(`${name[chaser]} are the ones with a target, not ${name[t]}`);
  };

  for (const sentence of plain.split(/[.;:!?](?=\s)|\s[–—-]\s/)) {
    let x = sentence.trimStart();
    /** Checks every match of a pattern, then crosses out what has been understood, place for place. */
    const read = (
      pattern: RegExp,
      check: (m: RegExpExecArray, who: Team | null, after: string) => void,
      cross: 'digits' | 'words' | 'nothing' = 'digits',
    ) => {
      for (const m of [...x.matchAll(pattern)] as RegExpExecArray[]) {
        const end = m.index + m[0].length;
        check(m, subject(x, m.index), x.slice(end));
        if (cross !== 'nothing') x = x.slice(0, m.index) + m[0].replace(cross === 'words' ? /\S/g : /[\d.]/g, '#') + x.slice(end);
      }
    };

    // ---- 2. every number, in an order that leaves no doubt what it is ----
    const isScore = (m: RegExpExecArray, who: Team | null, after: string) => {
      const c = card((/^ (?:by|from) ([UO])\b/.exec(after)?.[1] as Team) ?? who);
      if (!c) no(`${m[0]} is the score of ${name.U}: ${name.O} have not batted yet`);
      else if (Number(m[1]) !== c.runs || Number(m[2] ?? 0) !== c.wickets)
        no(`"${m[0]}" is not the score of ${c.battingTeam} (that is ${c.runs}/${c.wickets})`);
      if (c === i) out.total = true;
    };
    // "48/2 after 5 overs", "at halfway they were 48/2"
    const isStage = (runs: string, wickets: string, overs: string | undefined, who: Team | null) => {
      const c = card(who),
        n = overs ? Number(overs) : Math.floor(s.oversPerInnings / 2);
      if (!c) return no(`${name.O} have not batted yet`);
      const at = n < Number(c.overs) ? scoreAfter(c, n) : n === Number(c.overs) ? c : null;
      if (!at) return no(`${c.battingTeam} batted for ${c.overs} overs`);
      if (Number(runs) !== at.runs || Number(wickets) !== at.wickets)
        no(`"${runs}/${wickets}" is not the score of ${c.battingTeam} after ${n} overs (that is ${at.runs}/${at.wickets})`);
      if (at === c && c === i) out.total = true;
    };
    const HALF = String.raw`(?:at|by) (?:the )?(?:half ?way|midway)(?: stage| mark| point)?`;
    read(
      all`(\d+)/(\d+)(?: on the board)?,? (?:(?:after|from|in) (?:(?:the|their) )?(?:first |opening )?(\d+)(?: overs?)?|${HALF})\b(?!\.\d)`,
      (m, who) => isStage(m[1], m[2], m[3], who),
    );
    read(
      all`(?:(?:\bafter|^in) (?:(?:the|their) )?(?:first |opening )?(\d+) overs?|\b${HALF}),?(?: ([UO]))?(?: (?!and\b|but\b|before\b|to\b)[a-z]+){0,3} (\d+)/(\d+)`,
      (m, who) => isStage(m[3], m[4], m[1], (m[2] as Team) ?? who),
    );
    read(/(\d+) ?[/–-] ?(\d+)(?![\d.])/g, isScore);
    read(/(\d+)(?: runs?)? for (?:the loss of )?(\d+)(?!\.\d| (?:runs?|balls?|overs?|fours?|six))(?: wickets?)?/g, isScore);
    read(/(\d+)(?: runs?)? (?:without|for no) loss/g, isScore, 'words');

    read(/\bby (?:a margin of )?(\d+) (run|wicket)s?\b/g, (m) => isMargin(m[1], m[2]));
    read(/\b(\d+) (run|wicket) (?=win\b|victory\b|margin\b)/g, (m) => isMargin(m[1], m[2]));
    read(/\b(\d+) (run)s? (?=short\b)/g, (m) => isMargin(m[1], m[2], true));

    read(/\b(\d+) (wicket|ball)s? (?:in hand|left|remaining|to spare|standing)\b/g, (m, who) =>
      isFigure(m[1], who, (c) => (m[2] === 'ball' ? s.oversPerInnings * 6 - c.legalBalls : 10 - c.wickets), `# ${m[2]}s left`),
    );
    read(/\b(\d+(?:\.\d+)?) (?:runs? )?(?:an|per|each|every) over\b|\brate (?:of |was |at )?(\d+(?:\.\d+)?)/g, (m, who) =>
      isFigure(m[1] ?? m[2], who, (c) => c.runRate, 'a run rate of #'),
    );
    read(/\b(\d+(?:\.\d+)?) overs?\b/g, (m, who) => {
      // "O need 82 from their 10 overs": the overs they have, not those they used
      const has =
        (early && who === 'O') ||
        /\b(?:need\w*|requir\w*|must)(?: (?:make|score))? [\d#]+(?: (?:runs?|to|win))* (?:from|in|within) (?:their |the )?$/.test(
          x.slice(0, m.index),
        );
      if (!has) isFigure(m[1], who, (c) => Number(c.overs), '# overs');
      else if (Number(m[1]) !== s.oversPerInnings) no(`${name[chaser]} have ${s.oversPerInnings} overs`);
    });
    read(/\b(\d+) balls?\b/g, (m, who) => isFigure(m[1], who, (c) => c.legalBalls, '# balls'));
    const count = (n: string) => n.replace('no', '0');
    read(/\b(\d+|no) fours?\b/g, (m, who) => isFigure(count(m[1]), who, (c) => c.fours, '# fours'), 'words');
    read(/\b(\d+|no) six(?:es)?\b/g, (m, who) => isFigure(count(m[1]), who, (c) => c.sixes, '# sixes'), 'words');
    read(/\b(\d+) boundar(?:y|ies)\b/g, (m, who) => {
      if (Number(m[1]) !== card(who)?.fours) isFigure(m[1], who, (c) => c.fours + c.sixes, '# boundaries');
    });
    read(
      /\b(los\w+ |with )?(no|\d+) (?:wickets?|down)\b/g,
      (m, who) => isFigure(count(m[2]), m[1] || m[0].endsWith('down') ? who : 'U', (c) => c.wickets, '# wickets'),
      'words',
    );

    read(
      /\b(\d+)(?: runs?)? (?:to (?:win|chase|beat [UO]|make|get|(?:secure|clinch|seal|claim) (?:the |a |their )?(?:win|victory|match|game))|for (?:the |a )?(?:win|victory))\b(?: the (?:match|game))?/g,
      (m) => isTarget(m[1]),
      'words',
    );
    read(
      all`\btarget\b(?: (?:of|was|is|to|win|chase|reach|for|a|the|now|set|at|being|by|that|needed|[UO]))* (\d+)(?: runs?)?${OTHER}`,
      (m) => isTarget(m[1]),
    );
    read(
      all`${NOT}\b(?:reach\w*|gets?|got|getting|goes|going|go|went)( to| past)?(?: the| their| a| total| target| of)* (\d+)(?: runs?)?${OTHER}`,
      (m, who) => {
        // Their total, or the target: "reached 81", "could not reach 82"
        if (!m[1] && m[2] !== ' past' && Number(m[3]) === card(who)?.runs) {
          if (card(who) === i) out.total = true;
          return;
        }
        isTarget(m[3]);
        reached(!m[1], who);
      },
      'words',
    );
    read(
      all`\b(?:needs?|needed|needing|requires?|required|requiring|must|chas\w+|(?:chase|pursuit|short) of|pursu\w+|sets?|setting|past|pass\w*|met|meet\w*|surpass\w*|exceed\w*)(?: (?:down|[UO]|the|a|their|to|make|score|get|reach|chase|win|of|target))* (\d+)(?: runs?)?${OTHER}`,
      (m) => isTarget(m[1]),
    );
    // What is left can only be a total.
    read(/\b(\d+)(?: runs?)?\b/g, (m, who) => {
      isFigure(m[1], who, (c) => c.runs, 'a total of #');
      if (card(who) === i) out.total = true;
    });

    // ---- 3. everything said about the match ----
    // "needed 75 to win", "short of victory": a win that is wanted, not one that happened
    x = x.replace(/^to win,|\b(?:needs?|needed|short) (?:of (?:a |the )?|to )?(?:win|victory)\b/g, (t) =>
      t.replace(/win|victory/, (w) => '#'.repeat(w.length)),
    );

    // Whose target is it, and who set it?
    read(/\btarget\b[^,]{0,25}? for ([UO])\b/g, (m) => hasTarget(m[1] as Team), 'nothing');
    read(
      /\b(?:sets?|setting|gives?|giving|gave|leav\w+|left) ([UO])\b(?! (?:(?:a|the|their) )?(?:#+ (?:run|wicket) )?(?:win|victory|match|game)\b)/g,
      (m) => hasTarget(m[1] as Team),
      'nothing',
    );
    read(/\b(?:have|has|had|with|gets?|got) (?:a|the) target\b/g, (_m, who) => hasTarget(who), 'nothing');
    read(/\btheir target\b/g, (_m, who) => hasTarget(who ?? 'U'), 'nothing');
    read(
      /\b(were |was |been |are |is )?(?:set|sets|setting)\b(?! by)/g,
      (m, who) => {
        const given = !!m[1] || (m.index === 0 && m[0] === 'set'); // "O have been set 118", "Set 75 to win, U..."
        if (who && who !== (given ? chaser : setter)) no(`${name[setter]} set the target`);
      },
      'nothing',
    );
    read(/\bset by ([UO])\b/g, (m) => m[1] !== setter && no(`${name[setter]} set the target`), 'nothing');

    // Wickets in words
    read(
      /\b(not (?:been )?)?(?:all out|bowled out|los\w+ all (?:their |[\d#]+ |of their )?wickets)\b/g,
      (m, who) => {
        const c = card(who);
        if (!c || c.wickets >= 10 === !!m[1]) no(c ? `${c.battingTeam} lost ${c.wickets} wickets` : `${name.O} have not batted yet`);
      },
      'words',
    );
    read(/\bwithout (?:loss|losing (?:a|any) wickets?)\b/g, (_m, who) => isFigure('0', who, (c) => c.wickets, '# wickets lost'), 'words');

    // Won, lost, tied
    read(
      all`${NOT}\b(won|wins?|winning|beats?|beating|beaten|victory|defeated|defeating)\b`,
      (m, who, after) => {
        if (!winner) return no(undecided);
        out.outcome = true;
        const passive =
          m[2] === 'beaten' ||
          (m[2] === 'defeated' && (/^ by\b/.test(after) || /\b(?:were|was|been|being|are|is|got)(?: \w+)? $/.test(x.slice(0, m.index))));
        const named = /^(?: by [\d#]+ (?:runs?|wickets?))? (?:for|to|by) ([UO])\b/.exec(after)?.[1]; // "a win for O", "beaten by O"
        const loser = passive ? (who ?? 'U') : /^(?:beat|defeat)/.test(m[2]) ? /^ ([UO])\b/.exec(after)?.[1] : undefined;
        const says = named ?? (passive ? (who === 'O' ? 'U' : 'O') : (who ?? 'U'));
        if ((says === winner) === !!m[1] || (!m[1] && loser === winner)) no(`${name[winner]} won`);
      },
      'words',
    );
    read(/\b(?:lost|loses?|losing)\b(?! (?:[\d#]|(?:all|a|any|no|their|wickets?)\b))/g, (_m, who, after) => {
      if (!winner) return no(tied ? undecided : 'nobody has lost yet');
      out.outcome = true;
      const to = /^ to ([UO])\b/.exec(after)?.[1];
      if ((who ?? 'U') === winner || (to && to !== winner)) no(`${name[winner]} won`);
    });
    read(/\b(?:tied?|ties|level|equal\w*|same|both|matched|matching)\b/g, () => {
      if (tied) out.outcome = true;
      else no(result ? 'the match was not tied' : 'the match is not over');
    });

    // The target: reached, or not
    read(/\btarget\b[^,]*? (?:was|is) (not |never )?(?:reached|met|passed)\b/g, (m) => reached(!m[1], null), 'words');
    read(
      all`${NOT}\b(?:reach\w* (?:the |their |that |this |a )?(?:target|it|this|that)|pass(?:ed|es|ing)?|past|met|meet|meeting|surpass\w*|exceed\w*|chas(?:e|ed|ing)(?: it| the target)? down|complet\w* (?:the |their )(?:chase|target)|(?:got|gets?|getting) there|achiev\w* (?:the |their )target|enough)\b`,
      (m, who) => {
        if (early && m[0].startsWith('chase ')) return; // "need to chase down 118": that is what they have to do
        reached(!m[1], who);
      },
      'words',
    );
    read(/\bfail\w* in (?:their|the) chase\b/g, (_m, who) => reached(false, who), 'words');
    read(/\bshort\b/g, (_m, who) => reached(false, who));
    read(/\bsuccessful(?:ly)?\b(?! defend)/g, (_m, who) => reached(true, who));
    read(
      all`${NOT}\bdefend\w*\b`,
      (m, who) => {
        if (early) no('nobody has defended a total yet');
        else if (who === 'U') no(`${name.O} set the target, ${name.U} chased it`);
        else if (m[1] ? !won : !lost) no(won ? `${name.U} reached the target` : undecided);
      },
      'words',
    );
    read(/\b(?:restrict\w*|held|kept|limited)\b/g, (_m, who, after) => {
      const whom = /^ ([UO])\b/.exec(after)?.[1] ?? who ?? 'U';
      if (!lost || whom !== 'U') no(lost ? `${name.U} are the ones who chased` : 'that is an opinion about the total');
    });

    // Who needs runs, who chases, who batted first
    read(/\b(?:needs?|requires?|must|needed|needing|required|requiring)\b/g, (m, who) => {
      if (!early && /^(?:needs?|requires?|must)$/.test(m[0])) no('the match is over: nobody needs runs any more');
      else if (who && who !== chaser) no(`${name[chaser]} are the ones who need the runs, not ${name[who]}`);
    });
    read(/\b(?:chas(?:e|es|ed|ing)|pursu\w+)\b/g, (m, who) => {
      if (early && m[0] === 'chased') no('nobody has chased the target yet');
      else if (who && who !== chaser && !/(?:target|runs?|#) to $/.test(x.slice(0, m.index)))
        no(`${name[chaser]} are the ones who chase, not ${name[who]}`);
    });
    read(/\b(?:repl(?:y|ied|ying)|respon\w+)\b/g, (_m, who) => (early || who === 'O') && no(`${name[setter]} batted first`));
    read(/\b(bat|bowl)\w* (first|second)\b/g, (m, who) => {
      const batsFirst = (m[1] === 'bat') === (m[2] === 'first');
      if (((who ?? 'U') === setter) !== batsFirst) no(`${name[setter]} batted first`);
    });
    read(/\b(first|second) innings\b/g, (m, who) => (m[1] === 'first') !== ((who ?? 'U') === setter) && no(`${name[setter]} batted first`));

    // "They bowled at 9.6 runs an over", of the side that batted
    read(
      /\bbowl\w*\b(?! (?:first|second)\b)/g,
      (_m, who) => (who ?? 'U') === 'U' && no(`${name.U} batted in this innings, they did not bowl`),
    );

    const unread = /\d+|\b(?:not|no|never|fail\w*|unable|without)\b/.exec(x);
    if (unread) no(`"${unread[0]}" says something that is not in the notes`);
    if (out.wrong) return out;
  }
  if (won && i.runs === target && /\b(?:surpass|exceed|past\b|pass(?:ed|es|ing)?\b)/.test(plain))
    no(`${name.U} made exactly the target, they did not pass it`);
  // "Chased 39 and made it": when they won with exactly the target, that is their total.
  if (won && i.runs === target && targetSaid && /\b(?:made|make|making|reach\w*|achiev\w*|met|got|complet\w*)\b/.test(plain))
    out.total = true;
  return out;
}
