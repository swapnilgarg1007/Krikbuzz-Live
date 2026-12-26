import type { InningsCard, MatchState } from '../cricket/scorecard.js';
import { battingOrder } from '../cricket/squads.js';
import { type Ball } from '../cricket/types.js';
import { basisOf, bowlersWicket, CHASE_NOT_STARTED, joinNames, leaders, overName, oversFrom, plural, standBalls } from './ask-facts.js';

/**
 * A second look at a question the parser didn't understand:
 *   plainer()  says it again in words the parser knows, and
 *   rarer()    answers a few questions that have no words of their own there.
 * Both only fire on wordings written down here, matched from the first word to the last, so
 * a question that is merely similar is still not understood. No AI is involved.
 */

const batsFirst = (s: MatchState) => s.innings[0]?.battingTeam ?? s.teams[0];
const batsSecond = (s: MatchState) => s.teams.find((t) => t !== batsFirst(s))!;

/** Teams named by their part in the match: "the chasing side", "the team that batted first". */
const ROLES: [RegExp, (s: MatchState) => string][] = [
  [
    /\b(?:the )?(?:(?:first|1st) (?:team|side)(?! to\b)|(?:team|side) (?:(?:that|who|which) (?:is |was |were )?)?(?:batting|batted|bats) (?:first|1st))\b/gi,
    batsFirst,
  ],
  [
    /\b(?:the )?(?:(?:second|2nd|chasing) (?:team|side)(?! to\b)|(?:team|side) (?:(?:that|who|which) (?:is |was |were )?)?(?:(?:batting|batted|bats) (?:second|2nd)|chasing))\b/gi,
    batsSecond,
  ],
  [/\b(?:the )?(?:team|side) (?:(?:that|who|which) (?:is |was |were )?)?(?:bowling|bowled|fielding|fielded) (?:first|1st)\b/gi, batsSecond],
  [/\b(?:the )?(?:team|side) (?:(?:that|who|which) (?:is |was |were )?)?(?:bowling|bowled|fielding|fielded) (?:second|2nd)\b/gi, batsFirst],
];

/** Other fair wordings, and the one the parser knows for each. */
const WORDINGS: [RegExp, string | ((all: string, word: string) => string)][] = [
  [
    /^(?:explain|describe|tell me about|talk me through|show(?: me)?|what about|break down) (?:the )?(last|latest|previous) (ball|delivery|over)\b/i,
    'what happened on the $1 $2',
  ],
  [
    /\bhow many (?:balls|deliveries) (?:were|have been|got|was) (?:hit|struck|smashed) (?:for|to) (?:a )?(four|six)(?:es|s)?\b/i,
    (_all, hit) => (/six/i.test(hit) ? 'how many sixes' : 'how many fours'),
  ],
  [/^how many times did (?:they|the batters|the batsmen) run (?:a )?(two|three)s?\b/i, 'how many $1s'],
  [
    /^(?:how many runs did|what did|how did|how many did) (?:the )?(?:number|no\.?) (\d+|three|four|five|six)(?: (?:batter|batsman|player))? (?:score|make|get|do)\b/i,
    'who batted at number $1',
  ],
  [
    /^(?:in )?how many (?:balls|overs) did (?:it take )?(.+?) (?:to reach|to get to|take to reach|take to get to|reach) (50|100|fifty|a hundred)\b/i,
    (_all, team) => `when did ${team} reach ${/hundred|100/i.test(_all) ? 100 : 50}`,
  ],
  [/^(?:aa?khri|pichh?li) (?:ball|gend) (?:par |pe |me |mein )?kya hua\b/i, 'what happened on the last ball'],
  [/^(?:match|game) kab (?:khatam|khatm|over) (?:hoga|hogi)\b/i, 'how many balls are left'],
  [/^(?:who|which team) is (?:losing|behind)\b/i, 'who is ahead'],
  [/^how far (?:behind|ahead) (?:are|is) (?:they|the chasing (?:team|side)|[\p{L}]+(?: [\p{L}]+)?)(?= *\??$)/iu, 'who is ahead'],
  [
    /^(?:who|which (?:two )?(?:batters|batsmen|players)) (?:was|were) (?:batting|at the crease|in the middle|there) (?:when|as) (?:the|their) (?:innings|match|game|chase) (?:ended|finished|closed|was over)\b/i,
    'who was not out',
  ],
  [/^(?:who|which bowler) (?:has )?bowled (?:the )?most (?:balls|deliveries)\b(?! (?:to|at|against)\b)/i, 'who has bowled the most overs'],
  [
    /^(?:tell me |give me |say )(?:something (?:interesting|fun|cool)|(?:a|an|some|one) (?:fun|interesting|cool) (?:facts?|stats?|things?))(?: about (?:the|this) (?:match|game))?\b/i,
    'give me a quick summary',
  ],
  [/\b(?:ahead|in front) of (?:the )?(?:other|opposing|opposition) ?(?:team|side)?\b/gi, 'ahead'],
  [
    /^(?:list|name|show)(?: me)? (?:all |every )?(?:of )?(?:the )?(?:batters?|batsm[ae]n|players?) (?:who|that) (?:got|are|is|was|were|have got|has got|have been) (?:out|dismissed)\b/i,
    'who got out',
  ],
  [
    /^(?:(?:list|name|show)(?: me)? (?:all |every )?(?:of )?(?:the )?bowlers?(?: (?:who|that) (?:have |has )?bowled)?|(?:which|what) bowlers (?:have |has )?(?:been )?(?:bowled|used)|who (?:all )?(?:has|have) bowled)(?: used)?(?= so far| yet| in | for |[ ?.!]*$)/i,
    'show the bowling card',
  ],
  [
    /\bhow many runs (?:were|was|did they|have they|have been) (?:add(?:ed)?|put on) for the (\w+) wicket\b/i,
    'what was the partnership for the $1 wicket',
  ],
  [
    /\b(?:which|what) wicket (?:had|has|saw|got|was|gave) the (?:biggest|highest|largest|best|longest) (?:partnership|stand)\b/i,
    'what is the biggest partnership',
  ],
  [
    /\bhow many times (?:(?:was|has|did|have) (?:the |a )?ball (?:been )?)(?:hit |go |gone |went |sail |sailed )?(?:for |over (?:the )?(?:ropes? for )?)?(?:a )?(six|four)(?:es|s)?(?: runs)?\b(?: by)?/i,
    (_all, hit) => (/six/i.test(hit) ? 'how many sixes for' : 'how many fours for'),
  ],
  [
    /\bhow many times (?:has|did|have|was) (?:the |a )?ball (?:crossed|cross|reached|reach|gone to|go to|been hit to|hit to) the (?:boundary|ropes?|fence)\b/i,
    'how many boundaries were hit',
  ],
  [
    /^(?:in )?(?:which|what) over (?:did|was|saw|had) (?:the |fall )?(first|last|second|third|fourth|fifth) wicket(?: (?:fall|fell|go down|taken|in|lost))?/i,
    'when did the $1 wicket fall',
  ],
  [/^who (?:conceded|gave away|went for|was hit for|bowled) the (first|last) (six|four)\b/i, 'who hit the $1 $2'],
  [
    /^how (?:long|much time) (?:is|are|will it be)?\s*(?:left|remaining|to go)\b(?: in (?:the|this) (?:match|game|innings))?/i,
    'how many balls are left',
  ],
  [
    /^who (?:all )?(?:has |have |is |are |was |were )?(?:remain(?:ed|s)?|stay(?:ed|s)?|still) (?:not out|unbeaten|undefeated)\b/i,
    'who is not out',
  ],
  [/^how many (?:players|people|batters|batsmen) (?:have |has )?(?:batted|come (?:in|out) to bat)\b/i, 'how many batters have been used'],
  [
    /^who (?:got|took|has|claimed) the wicket of the (?:best|top|leading|highest) (?:batter|batsman|scorer)\b/i,
    'who dismissed the top scorer',
  ],
  [/^(?:who|which bowler) (?:took|got|has) the (?:most recent|latest|newest) wicket\b/i, 'who took the last wicket'],
  [/^(what(?:'s| is| was) .+?(?:rate|economy|score|figures|average|numbers)) like(?= *\??$)/i, '$1'],
  [/^what (?:is|was)? ?(?:the )?winning margin\b/i, 'what was the margin of victory'],
  [
    /^who (?:should|would|could|deserves to) (?:be|get|win) (?:the )?(?:man|player|woman) of the match(?: award)?\b/i,
    'who is the player of the match',
  ],
  [/^(?:name|tell me|give me) (?:the )?(?:bowler|fielder|player|man|one) (?:who|that) /i, 'who '],
  [/^who caught the (?:last|latest) (?:batter|batsman|man)(?: out)?\b/i, 'how did the last batter get out'],
  [
    /^(?:what|how (?:many|much)) did ([\p{L} ]+?) (?:score|make|get) before (?:getting|he got|being|he was) (?:out|dismissed)\b/iu,
    'how many runs did $1 score',
  ],
  [/^how many (?:balls|deliveries) did ([\p{L} ]+?) (?:survive|last|bat for|play)\b/iu, 'how many balls did $1 face'],
  [/^(?:who|which bowler) (?:is|was|has been) (?:the )?worst (?:bowler|with the ball)\b/i, 'who is the most expensive bowler'],
  [
    /^(?:who|which (?:batter|batsman|player)) (?:is|was|has been|scored|batted)(?: the)? slowest(?: (?:batter|batsman|scorer))?\b/i,
    'who has the lowest strike rate',
  ],
  [
    /^how (?:was|did|is|went) (?:the )?(?:start|beginning) (?:of|to) (?:the|their) (?:chase|run chase)\b(?: go)?/i,
    'what was the powerplay score of CHASERS',
  ],
];

/** The same question in plainer words, or null if there is nothing to change. */
export function plainer(question: string, s: MatchState): string | null {
  let q = question.trim();
  for (const [re, team] of ROLES) q = q.replace(re, team(s));
  for (const [re, words] of WORDINGS) q = typeof words === 'string' ? q.replace(re, words) : q.replace(re, words);
  q = q.replace('CHASERS', batsSecond(s)).replace(/ for(?= for\b|\s*\?*$)/, '');
  return q === question.trim() ? null : q;
}

/** "What's the score and the required rate?": the two questions, or null. */
export function twoInOne(question: string): [string, string] | null {
  const m =
    /^\W*(what(?:'s| is| are| was| were)) (.{3,60}?),? (?:and|&) (?!who|what|how|which|when|is|are|did|has|have|does|do)(.{3,60})$/i.exec(
      question.trim(),
    );
  return m && [`${m[1]} ${m[2]}?`, `${m[1]} ${m[3]}`];
}

type Found = { answer: string; basis: string | null };
type Rule = [re: RegExp, answer: (m: RegExpExecArray, s: MatchState, balls: Ball[]) => [answer: string, from: Ball[]] | null];
const START = '^(?:(?:so|and|ok|okay|please|hey|tell me|can you tell me|do you know)[, ]+)*';
const END = '(?: (?:so far|now|right now|yet|today|currently|at the moment|in (?:the|this) (?:match|game)))*[\\s?!.]*$';
const whole = (re: string) => new RegExp(`${START}(?:${re})${END}`, 'i');

const OPENERS = '(?:opening (?:batters|batsmen|pair|two)|openers)';
const everyBatter = (s: MatchState) => s.innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.battingTeam })));
const everyBowler = (s: MatchState) => s.innings.flatMap((i) => i.bowlers);
const round = (n: number) => String(Math.round(n * 100) / 100);
/** "Yes: ", or "The match is over" where the question is about now. */
const chasing = (s: MatchState): InningsCard | string =>
  s.result ? `The match is over: ${s.result}.` : s.requiredRunRate === null ? CHASE_NOT_STARTED : s.innings.at(-1)!;
const overs = (b: string) => (b === '1.0' ? '1 over' : `${b.replace(/\.0$/, '')} overs`);

const RULES: Rule[] = [
  // ---- about the match itself ----
  [
    whole(
      '(?:is|are) (?:this|it|these|the) ?(?:a )?(?:match|game|teams?|players?)? ?(?:a )?(?:real|really happening|fake|simulated|simulation|made up|invented|actual)(?: (?:match|game|one|teams?|players?))?(?: or (?:real|fake|simulated|a simulation|not))?',
    ),
    () => ['This match is made by a simulator, ball by ball, and its teams and players are invented.', []],
  ],
  [
    whole(
      '(?:when|at what (?:score|point)|what was the score when) (?:did )?(PLAYER) (?:c[oa]me|walk(?:ed)?|go|went) (?:in|out)(?: to bat)?',
    ),
    (m, s, balls) => {
      const b = balls.find((x) => x.batter === m[1] || x.nonStriker === m[1]);
      if (!b) return [`${m[1]} hasn't batted yet in this match.`, []];
      const before = balls.filter((x) => x.innings === b.innings && x.seq < b.seq);
      if (!before.length) return [`${m[1]} opened the batting for ${b.battingTeam}.`, [b]];
      return [
        `${m[1]} came in at ${before.reduce((n, x) => n + x.runsBat + x.extras, 0)}/${before.filter((x) => x.wicket).length}, after ${plural(before.filter((x) => x.legal).length, 'legal ball')} of the ${b.battingTeam} innings.`,
        [b],
      ];
    },
  ],
  // ---- after a wicket, and who bowled to whom ----
  [
    whole(
      '(?:how many|what) (?:more )?(?:runs )?(?:did|have|has|were|was) (?:they|TEAM|(?:the )?(?:batting |chasing )?(?:team|side))? ?(?:add(?:ed)?|scored?|ma[dk]e|got|get|put on) (?:runs )?(?:after|since) (?:losing )?(?:the |their )?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|last)(?: wicket)?(?: (?:fell|was lost|went down))?',
    ),
    (m, s, balls) => {
      const last = /last/i.test(m[1]),
        nth = last
          ? 0
          : /^\d/.test(m[1])
            ? Number(m[1][0])
            : ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(m[1].toLowerCase()) + 1,
        named = s.teams.find((t) => m[0].includes(t)),
        inns = s.innings.filter((i) => i.legalBalls && (!named || i.battingTeam === named));
      const said = inns.flatMap((i) => {
        const w = last ? i.fallOfWickets.at(-1) : i.fallOfWickets[nth - 1];
        return w
          ? [`${i.battingTeam} were ${w.score}/${w.wicketNumber} when it fell, and ${plural(i.runs - w.score, 'run')} came after it`]
          : [];
      });
      return [
        said.length ? `${said.join('; ')}.` : "That wicket hasn't fallen yet in this match.",
        balls.filter((b) => inns.some((i) => i.innings === b.innings)),
      ];
    },
  ],
  [
    whole(
      '(?:who|which bowler) (?:has )?(?:bowled|bowls) (?:to )?(PLAYER) (?:the )?most(?: balls| deliveries| often)?|(?:who|which bowler) (?:has )?(?:bowled|bowls) (?:the )?most (?:balls|deliveries|often)? ?(?:to|at|against) (PLAYER)|(?:who|which bowlers?) (?:has |have )?bowled (?:to|at) (PLAYER)',
    ),
    (m, s, balls) => {
      const name = m[1] ?? m[2] ?? m[3],
        faced = balls.filter((b) => b.batter === name && b.extraType !== 'wd');
      if (!faced.length) return [`${name} hasn't faced a ball in this match.`, []];
      const by = [...new Set(faced.map((b) => b.bowler))].map((bowler) => ({ bowler, n: faced.filter((b) => b.bowler === bowler).length }));
      if (m[3]) return [`Bowled to ${name}: ${joinNames(by.map((x) => `${x.bowler} (${plural(x.n, 'ball')})`))}.`, faced];
      const top = leaders(by, (x) => x.n);
      return [
        `${joinNames(top.map((x) => x.bowler))} ${top.length > 1 ? 'have each' : 'has'} bowled the most balls to ${name}: ${top[0].n}.`,
        faced.filter((b) => top.some((x) => x.bowler === b.bowler)),
      ];
    },
  ],
  // ---- the rate they score at, against the rate they need ----
  [
    whole(
      '(?:is|was) (?:the |their )?(?:current )?(?:run[- ]?rate|scoring rate) (higher|better|above|over|more|lower|worse|below|under|less)(?: than)? (?:the |their )?(?:required|asking|needed|necessary)(?: run)?[- ]?rate',
    ),
    (m, s, balls) => rates(s, balls, /higher|better|above|over|more/i.test(m[1])),
  ],
  [
    whole(
      '(?:is|was) (?:the |their )?(?:required|asking|needed)(?: run)?[- ]?rate (higher|above|over|more|lower|below|under|less)(?: than)? (?:the |their )?(?:(?:current|present|actual) (?:run[- ]?rate|one|rate|scoring rate)|run[- ]?rate|scoring rate)',
    ),
    (m, s, balls) => rates(s, balls, /lower|below|under|less/i.test(m[1])),
  ],
  [
    whole(
      '(?:are|is) (?:they|(?:the )?(?:batting|chasing) (?:team|side)) (?:scoring (?:fast|quickly|quick) enough|(?:keeping )?up with the (?:required |asking )?(?:run )?rate|ahead of the (?:required|asking)(?: run)?[- ]?rate)',
    ),
    (_m, s, balls) => rates(s, balls, true),
  ],
  // ---- bowling and batting averages ----
  [
    whole('(?:which bowler (?:has|had|is with|got)|who (?:has|had|got)) (?:the )?(best|lowest|worst|highest) (?:bowling )?average'),
    (m, s, balls) => {
      const xs = everyBowler(s).filter((b) => b.wickets),
        low = /best|lowest/i.test(m[1]);
      if (!xs.length) return ['No bowler has a wicket yet, so nobody has a bowling average.', []];
      const top = leaders(xs, (b) => b.runs / b.wickets, low ? -1 : 1);
      return [
        `The ${low ? 'best' : 'highest'} bowling average is ${round(top[0].runs / top[0].wickets)} runs a wicket, by ${joinNames(top.map((b) => `${b.name} (${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')})`))}, among bowlers with a wicket.`,
        balls.filter((b) => top.some((t) => t.name === b.bowler)),
      ];
    },
  ],
  [
    whole("what(?:'s| is| was)? (?:the )?(?:bowling )?average of (PLAYER)|what(?:'s| is| was)? (PLAYER)(?:'s)? (?:bowling )?average"),
    (m, s, balls) => {
      const name = m[1] ?? m[2],
        b = everyBowler(s).find((x) => x.name === name);
      if (!b) return [`${name} hasn't bowled in this match, so has no bowling average.`, []];
      return [
        b.wickets
          ? `${b.name} has a bowling average of ${round(b.runs / b.wickets)}: ${plural(b.runs, 'run')} for ${plural(b.wickets, 'wicket')}.`
          : `${b.name} has no wicket yet, so no bowling average: ${plural(b.runs, 'run')} in ${overs(b.overs)}.`,
        balls.filter((x) => x.bowler === b.name),
      ];
    },
  ],
  [
    whole(
      '(?:which (?:batter|batsman|player) (?:has|had|is with|got) (?:the )?(?:best|highest) (?:batting )?average|who (?:has|had|got) (?:the )?(?:best|highest) batting average)',
    ),
    (_m, s, balls) => {
      const top = leaders(
        everyBatter(s).filter((b) => b.runs),
        (b) => b.runs,
      );
      return top.length
        ? [
            `A batting average needs more than one match. In this one ${joinNames(top.map((b) => b.name))} made the most runs: ${top[0].runs}.`,
            balls.filter((b) => top.some((t) => t.name === b.batter)),
          ]
        : null;
    },
  ],
  // ---- the scores of batters who are out ----
  [
    whole(
      '(?:who|which (?:batter|batsman|player)) (?:got|was|is|has been|has got) (?:out|dismissed|removed) (?:for|with|on) (?:the )?(lowest|least|smallest|fewest|highest|biggest|most)(?: (?:score|runs|number of runs|total))?|(?:what (?:is|was) )?(?:the )?(lowest|smallest|highest|biggest) score (?:by|of|among) (?:a |an |the |any )?(?:(?:batters?|batsm[ae]n|players?) (?:who (?:got|was|were|is|are) |that (?:got|was|were) )?(?:out|dismissed)|(?:out|dismissed) (?:batters?|batsm[ae]n))',
    ),
    (m, s, balls) => {
      const out = everyBatter(s).filter((b) => b.out),
        high = /highest|biggest|most/i.test(m[1] ?? m[2]);
      if (!out.length) return ['Nobody is out yet.', []];
      const xs = leaders(out, (b) => b.runs, high ? 1 : -1);
      return [
        `The ${high ? 'highest' : 'lowest'} score by a batter who is out is ${xs[0].runs}: ${joinNames(xs.map((b) => `${b.name} (${b.howOut}, off ${plural(b.balls, 'ball')})`))}.`,
        balls.filter((b) => b.wicket && xs.some((x) => x.name === (b.dismissed ?? b.batter))),
      ];
    },
  ],
  [
    whole(
      '(?:who|which (?:batters?|batsm[ae]n|players?)) (?:got|was|were|has been|have been) (?:out|dismissed) (?:cheaply|for (?:a )?(?:single figures?|(?:a )?low scores?))',
    ),
    (_m, s, balls) => {
      const xs = everyBatter(s).filter((b) => b.out && b.runs < 10);
      return [
        xs.length
          ? `Out for less than 10: ${joinNames(xs.map((b) => `${b.name} (${b.runs}, ${b.team})`))}.`
          : 'Nobody has been out for less than 10.',
        balls.filter((b) => b.wicket && xs.some((x) => x.name === (b.dismissed ?? b.batter))),
      ];
    },
  ],
  [
    whole(
      '(?:(?:did|has|have|was) )?(?:any(?:one|body|\\b)? ?(?:batters?|batsm[ae]n|players?)? ?(?:got?|gotten|get|out for|been out for|had)?|who (?:got|was out for|is out for)) (?:a )?(?:golden ducks?|first[- ]ball ducks?)(?: (?:dismissed|out))?',
    ),
    (_m, s, balls) => {
      const xs = everyBatter(s).filter((b) => b.out && !b.runs && b.balls === 1);
      return [
        xs.length
          ? `Out first ball, without a run: ${joinNames(xs.map((b) => `${b.name} (${b.howOut}, ${b.team})`))}.`
          : 'No golden duck so far: nobody has been out to the first ball they faced.',
        balls.filter((b) => b.wicket && xs.some((x) => x.name === (b.dismissed ?? b.batter))),
      ];
    },
  ],
  // ---- the openers ----
  [
    whole(
      `(?:who (?:has |have )?(?:scored|made|got) more(?: runs)?,? (?:the )?${OPENERS} or (?:the )?(?:rest|others|other batters|other batsmen|middle order|everyone else)|(?:did|have) (?:the )?${OPENERS} (?:do(?:ne)? well|score(?:d)? (?:more|most)(?: runs)?(?: than the (?:rest|others))?)|how (?:many runs )?(?:did|have|has|were|are) (?:the )?${OPENERS} (?:score|scored|make|made|get|got|do|done|doing|hit|perform)(?: together)?|how many balls (?:did|have) (?:the )?${OPENERS} (?:face|faced|play|played|last|lasted)|compare (?:the )?(?:two )?${OPENERS}|(?:which|what) opener (?:has )?(?:scored|made|got|is on) (?:more|the most)(?: runs)?|which (?:of the )?${OPENERS} (?:has )?(?:scored|made|got) (?:more|the most)(?: runs)?)(?: for (TEAM))?`,
    ),
    (m, s, balls) => {
      const inns = s.innings.filter((i) => i.batters.length && (!m[1] || i.battingTeam === m[1]));
      if (!inns.length) return [`${m[1]} haven't batted yet.`, []];
      return [
        `${inns
          .map((i) => {
            const names = battingOrder(i.battingTeam).slice(0, 2),
              pair = names.map((n) => i.batters.find((b) => b.name === n)).filter((b) => b !== undefined);
            const both = pair.reduce((n, b) => n + b.runs, 0),
              all = i.batters.reduce((n, b) => n + b.runs, 0);
            return `${i.battingTeam}: the openers ${joinNames(pair.map((b) => `${b.name} (${b.runs} off ${b.balls}${b.out ? '' : ', not out'})`))} have made ${both}, the other batters ${all - both}`;
          })
          .join('; ')}.`,
        balls.filter((b) => inns.some((i) => i.innings === b.innings)),
      ];
    },
  ],
  // ---- partnerships of fifty, and runs in boundaries ----
  [
    whole(
      '(?:how many|(?:has|have|was|were|is|are) (?:there )?(?:been )?(?:a|an|any)?|any) ?(?:fifty|50|half[- ]century)(?:[- ]run)? (?:partnerships?|stands?)(?: (?:have |has )?(?:there )?(?:been|were there|was there))?',
    ),
    (_m, s, balls) => {
      const xs = s.innings.flatMap((i) => i.partnerships).filter((x) => x.runs >= 50);
      return [
        xs.length
          ? `${plural(xs.length, 'partnership')} of fifty or more: ${joinNames(xs.map((x) => `${x.batters.join(' and ')} (${x.runs} runs off ${plural(x.balls, 'ball')})`))}.`
          : 'No partnership of fifty so far.',
        xs.flatMap((x) => standBalls(balls, x.batters)),
      ];
    },
  ],
  [
    whole(
      '(?:who|which (?:batter|batsman|player)) (?:has |have )?(?:scored|made|got|hit) (?:the )?most(?: runs)? (?:in|through|from|off|with) (?:the )?(?:boundaries|fours and sixes)',
    ),
    (_m, s, balls) => {
      const inFours = (b: { fours: number; sixes: number }) => b.fours * 4 + b.sixes * 6,
        xs = everyBatter(s).filter(inFours),
        top = leaders(xs, inFours);
      if (!top.length) return ['No boundary has been hit yet.', []];
      return [
        `${joinNames(top.map((b) => `${b.name} (${plural(b.fours, 'four')}, ${plural(b.sixes, 'six')})`))} ${top.length > 1 ? 'have each' : 'has'} the most runs in boundaries: ${inFours(top[0])}.`,
        balls.filter((b) => (b.runsBat === 4 || b.runsBat === 6) && top.some((t) => t.name === b.batter)),
      ];
    },
  ],
  [
    whole(
      '(?:how many )?(?:runs )?(?:do they need |(?:are |is )?(?:needed|required) )?(?:per|a|each|every) ball(?: (?:are |is |do they )?(?:needed|required|need))?',
    ),
    (_m, s, balls) => {
      const i = chasing(s);
      if (typeof i === 'string') return [i, []];
      const left = s.oversPerInnings * 6 - i.legalBalls,
        need = s.target! - i.runs;
      return left > 0
        ? [
            `${i.battingTeam} need ${round(need / left)} runs a ball: ${plural(need, 'run')} from ${plural(left, 'ball')}.`,
            balls.filter((b) => b.innings === i.innings),
          ]
        : null;
    },
  ],
  // ---- bowlers ----
  [
    whole(
      '(?:which|what) bowlers? (?:still )?(?:has|have|can)(?: still)? (?:(?:any )?overs? (?:left|remaining|in hand|to bowl)|bowl(?: more)?)|who can still bowl|who (?:still )?has (?:any )?overs? left',
    ),
    (_m, s) => {
      if (s.result) return [`The match is over: ${s.result}.`, []];
      const i = s.innings.at(-1)!,
        max = Math.max(1, Math.ceil(s.oversPerInnings / 5)) * 6;
      const some = i.bowlers.filter((b) => b.legalBalls < max),
        team = s.teams.find((t) => t !== i.battingTeam)!;
      const left = (balls: number) => (balls % 6 ? plural(balls, 'ball') : overs(`${balls / 6}.0`));
      return [
        `A bowler may bowl ${overs(`${max / 6}.0`)} in this match. Of those ${team} have used, ${some.length ? joinNames(some.map((b) => `${b.name} has ${left(max - b.legalBalls)} left`)) : 'nobody has any left'}.`,
        [],
      ];
    },
  ],
  [
    whole(
      '(?:did|has|have) (?:any(?:one|body| bowlers?)) (?:taken?|took|got|get|had) (?:two|2|more than one|multiple|(?:two|2) or more) wickets in (?:an|one|a single|the same) over|(?:which|who) (?:bowler )?(?:has )?(?:took|taken) (?:two|2) wickets in (?:an|one|a single|the same) over',
    ),
    (_m, _s, balls) => {
      const xs = oversFrom(balls)
        .map((o) => ({ o, n: o.balls.filter(bowlersWicket).length }))
        .filter((x) => x.n >= 2);
      return [
        xs.length
          ? `Yes: ${joinNames(xs.map(({ o, n }) => `${o.bowler} took ${n} in ${overName(o)}`))}.`
          : 'No bowler has taken two wickets in one over so far.',
        xs.flatMap((x) => x.o.balls),
      ];
    },
  ],
  [
    whole('(?:which|what|who) ?(?:team|side)? (bowled|batted) better'),
    (m, s, balls) => {
      const inns = s.innings.filter((i) => i.legalBalls),
        bowl = /bowl/i.test(m[1]);
      if (inns.length < 2)
        return [`Only ${inns[0].battingTeam} have batted so far: ${inns[0].runs}/${inns[0].wickets} in ${inns[0].overs} overs.`, balls];
      const said = inns.map((i) =>
        bowl
          ? `${s.teams.find((t) => t !== i.battingTeam)} have given ${i.runRate} runs an over and taken ${plural(i.wickets, 'wicket')}`
          : `${i.battingTeam} have scored ${i.runRate} runs an over and lost ${plural(i.wickets, 'wicket')}`,
      );
      return [`By the numbers: ${(bowl ? said.reverse() : said).join('; ')}.`, balls];
    },
  ],
  // ---- landmarks and strike rates ----
  [
    whole(
      '(?:is|are) (?:any(?:one|body| batters?| batsm[ae]n| players?)|there any(?:one|body)|someone) (?:close to|near|nearing|approaching) (?:a |an |his |their )?(?:fifty|50|half[- ]?century)',
    ),
    (_m, s, balls) => {
      if (s.result) return [`The match is over: ${s.result}.`, []];
      const i = s.innings.at(-1)!,
        xs = i.batters.filter((b) => !b.out && b.runs < 50),
        top = leaders(xs, (b) => b.runs);
      return xs.length
        ? [
            `${joinNames(top.map((b) => b.name))} ${top.length > 1 ? 'are' : 'is'} the closest of those batting: ${top[0].runs} not out, ${50 - top[0].runs} short of fifty.`,
            balls.filter((b) => b.innings === i.innings && top.some((t) => t.name === b.batter)),
          ]
        : ['Nobody who is batting now is on the way to a fifty.', []];
    },
  ],
  [
    whole(
      '(?:who|which (?:batters?|batsm[ae]n|players?)) (?:has|have|is|are|was|were)? ?(?:scored|scoring|batted|batting|got|with)? ?(?:at |with )?(?:a )?strike[- ]?rates? (above|over|of more than|more than|higher than|below|under|less than|of less than|lower than) (\\d{2,3})',
    ),
    (m, s, balls) => {
      const n = Number(m[2]),
        high = /above|over|more|higher/i.test(m[1]),
        xs = everyBatter(s).filter((b) => b.balls >= 5 && (high ? b.strikeRate > n : b.strikeRate < n));
      return [
        `${xs.length ? joinNames(xs.map((b) => `${b.name} (${b.strikeRate})`)) : 'Nobody'}, among batters who have faced at least 5 balls.`,
        balls.filter((b) => xs.some((x) => x.name === b.batter)),
      ];
    },
  ],
];

function rates(s: MatchState, balls: Ball[], wantsHigher: boolean): [string, Ball[]] {
  const i = chasing(s);
  if (typeof i === 'string') return [i, []];
  const need = s.requiredRunRate!,
    higher = i.runRate > need;
  return [
    `${i.runRate !== need && higher === wantsHigher ? 'Yes' : 'No'}: ${i.battingTeam} are scoring at ${i.runRate} an over and need ${need}.`,
    balls.filter((b) => b.innings === i.innings),
  ];
}

/** Answers from the data what no word of the parser stands for. `players`: those the question names. */
export function rarer(question: string, s: MatchState, balls: Ball[], players: string[]): Found | null {
  if (!s.innings.some((i) => i.legalBalls || i.runs)) return null;
  let q = question.replace(/\s+/g, ' ').trim();
  // "Pawar's average": the rules know him as PLAYER, and teams as TEAM.
  const names: [RegExp, string][] = [];
  if (players.length === 1)
    names.push([new RegExp(`\\b(?:${players[0].split(' ').join('|')})(?: (?:${players[0].split(' ').join('|')}))?\\b`, 'i'), players[0]]);
  for (const t of s.teams) names.push([new RegExp(`\\b(?:the )?(?:${t}|${t.split(' ').join('|')})\\b`, 'i'), t]);
  for (const [re, name] of names) q = q.replace(re, name);
  const either = (xs: readonly string[]) => (xs.length ? xs.join('|') : '(?!)');
  for (const [re, answer] of RULES) {
    const m = new RegExp(re.source.replaceAll('PLAYER', either(players)).replaceAll('TEAM', either(s.teams)), 'i').exec(q);
    const found = m && answer(m, s, balls);
    if (found) return { answer: found[0], basis: basisOf(found[1]) };
  }
  return null;
}
