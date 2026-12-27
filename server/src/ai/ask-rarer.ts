import { neededRate, oversString, type InningsCard, type MatchState } from '../cricket/scorecard.js';
import { battingOrder } from '../cricket/squads.js';
import { phases, roster } from './ask-parse.js';
import { ballNumber, type Ball } from '../cricket/types.js';
import {
  at,
  basisOf,
  bowlersWicket,
  conceded,
  isDot,
  CHASE_NOT_STARTED,
  joinNames,
  leaders,
  overName,
  oversFrom,
  plural,
  standBalls,
} from './ask-facts.js';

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
const WORDINGS: [RegExp, string | ((all: string, ...words: string[]) => string)][] = [
  [
    /^(?:(?:can|could|will|would) you )?(?:please )?(?:explain|describe|recap|narrate|outline|walk me through|take me through|run me through|break down|fill me in(?: on)?|brief me(?: on)?|catch me up(?: on)?|bring me up to (?:speed|date)(?: (?:on|with))?)(?: (?:to )?me)?(?: (?:what(?:'s| is| has)(?: been)? (?:happening|happened|going on)|(?:the |this )?(?:whole |entire |current |live |ongoing )?(?:cricket )?(?:match|game|situation|state of (?:play|the (?:match|game)))))?(?: (?:so far|until now|till now|to me|briefly|quickly|please|in (?:this |the )?(?:match|game)|in (?:short|brief|simple (?:words|terms)|a few words|one line)))*(?=[\s?!.]*$)/i,
    'give me a summary',
  ],
  [
    /^(?:what(?:'s| is) )?(?:the )?(?:bowling )?econom(?:y|y rate)(?: (?:right )?now)?(?=[\s?!.]*$)/i,
    "what is the current bowler's economy",
  ],
  [
    /^(?:what(?:'s| is| was) )?(?:the )?(?:predicted|expected|estimated|likely|probable) (?:final )?(?:score|total)(?: (?:for|of) (?:this|the) (?:match|innings))?(?=[\s?!.]*$)/i,
    'what is the projected score',
  ],
  [/^(?:which|what) over (?:was|is) (?:the )?best for /i, 'which over had the most runs for '],
  [
    /^(?:who|which (?:player|one)) (?:is|has been|was) (?:performing|playing|doing) (?:the )?(?:well|best|better)(?=[\s?!.]*$)|^who (?:is|has been|was) (?:in (?:good |great )?form|the star(?: player| performer)?)(?=[\s?!.]*$)/i,
    'who is the best player',
  ],
  [
    /^(who(?:'s| is| has been| was)|which (?:bowler|batter|batsman|player) (?:is|has been|was)) (?:the )?most (?:successful|dangerous|effective|impressive|lethal|threatening|valuable|important|in[- ]form) (bowler|batter|batsman|player)\b/i,
    'who is the best $2',
  ],
  [/^(?:who has )?(?:the )?worst (?:bowling )?figures(?=[\s?!.]*$)/i, 'which bowler has conceded the most runs'],
  [/^how many (?:people|players|men|batters|batsmen) (?:were|was|have been|got|are) caught(?: out)?\b/i, 'how many wickets were caught'],
  [
    /^(?:which|what) (?:team|side) (?:is|has been|was) (?:doing|playing|performing) (?:better|best|well)\b|^(?:who|which (?:team|side)) (?:has|holds|got) the (?:advantage|upper hand|edge)\b|^(?:who|which (?:team|side)) is (?:on top|in (?:control|command|charge|front)|dominating)\b/i,
    'who is winning',
  ],
  [/^(?:who (?:was|is) )?(?:the )?previous bowler(?=[\s?!.]*$)/i, 'who bowled the last over'],
  [
    /^(?:explain|describe|tell me about|talk me through) (?:the )?(last|latest|first) (wicket|six|four|boundary)(?=[\s?!.]*$)/i,
    'what was the $1 $2',
  ],
  [
    /^(?:explain|describe|what(?:'s| is)) (?:the )?(?:run[- ]?)?(?:chase|equation)(?: (?:like|now|looking like|to me))?(?=[\s?!.]*$)/i,
    'how many runs are needed to win',
  ],
  [
    /^(?:how long has (?:the|this) (?:match|game|innings) been (?:going on|going|on|running|played)|when did (?:the|this) (?:match|game) (?:start|begin))\b/i,
    'how many overs have been bowled',
  ],
  [/^how many runs (?:per|an|a) over (?:is|are) (.+?) (?:scoring|making|getting|going at)\b/i, 'what is the run rate of $1'],
  [/^bowler (?:ki|ka) (econom(?:y|y rate)|figures?)\b.*$/i, "what is the current bowler's $1"],
  [/^(?:which|what) ball (?:is (?:it|this)|are we on|is being bowled)\b/i, 'how many overs have been bowled'],
  [
    /^(?:give me|tell me|show me) (?:a|an|some|any) (?:random |good |interesting )?(?:stats?|facts?|statistics?)\b/i,
    'tell me something interesting',
  ],
  [/^what did the last (ball|delivery) (?:bring|yield|give|result in|cost)\b/i, 'what happened on the last $1'],
  [
    /^(?:how (?:much|many)(?: runs)? did the last over (?:cost|go for|yield|bring|give|concede)|(?:was|how was) the last over(?: (?:good|bad|expensive|costly|tight|any good))?)(?=[\s?!.]*$)/i,
    'what happened in the last over',
  ],
  [
    /^(?:which|what) (?:batters?|batsm[ae]n|players?|wickets?) (?:was|were|got|has been|have been|is|are) (?:dismissed|removed|taken|sent back|got out|out|claimed) by (.+?)(?=[\s?!.]*$)/i,
    'who has $1 dismissed',
  ],
  [
    /^(?:what(?:'s| is| are) |tell me |show me )?(?:the )?(?:current )?(?:run[- ]?rate|crr) (?:and|&) (?:the )?(?:required|needed|asking)(?: run)?(?:[- ]?rate)?|^(?:what(?:'s| is| are) )?(?:the )?(?:required|needed|asking) (?:and|&) (?:the )?(?:current )?run[- ]?rates?/i,
    'what is the current run rate',
  ],
  [
    /^(?:who|which) (?:are|is|were) (?:the )?(?:(?:two|2|current) )*(?:batters|batsmen|players|men) (?:(?:currently|now|right now) )?(?:at the crease|in the middle|out there|on the field|batting)\b/i,
    'who is batting',
  ],
  [/^(?:show(?: me)?|give me|list|read) (?:the )?over (\d+) (?:ball[- ]by[- ]ball|in detail)\b/i, 'what happened in over $1'],
  [
    /^(?:who|which (?:two )?(?:batters|batsmen|players)) (?:was|were|is|are) (?:involved )?in (?:the )?(biggest|highest|largest|best|longest) (?:stand|partnership)\b/i,
    'what is the biggest partnership',
  ],
  [
    /^(?:which|what) bowlers (?:did|have|has) (?:the )?([\p{L}]+(?: [\p{L}]+)?) (?:use|used|tried|try|bowl|bowled|given the ball to)\b/iu,
    'show the bowling card for $1',
  ],
  [
    /^(?:what|which) (?:would|will|could) (?:the |their )?(?:final )?(?:score|total) be if (?:they|\S+(?: \S+)?) (?:continue|keep going|carry on|go on|bat on|score)s? (?:at |like )(?:this|the current|the same)(?: (?:run )?rate| pace)?/i,
    'what is the projected score',
  ],
  [
    /^(?:what|how much|how many balls) (?:did|was) (?:the )?(?:opening|first) (?:partnership|stand|pair)(?: (?:last|face|worth|play|bat for))?\b/i,
    'what was the opening partnership',
  ],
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
  [
    /^(?:aa?khri|pichh?li|last|latest) (?:ball|gend) (?:par |pe |me |mein )?(?:kya hua|(?:me|mein|par|pe) kya (?:hua|tha))\b/i,
    'what happened on the last ball',
  ],
  [/^(?:match|game) kab (?:khatam|khatm|over) (?:hoga|hogi)\b/i, 'how many balls are left'],
  [/^(?:who|which team) is (?:losing|behind)\b/i, 'who is ahead'],
  // "Compare the top scorers of both teams", "How many runs did Mehta and Desai score together?"
  [
    /^(?:please )?compare (?:the )?(?:top|best|highest|leading|main) (scorers|batters|batsmen|bowlers|wicket[- ]?takers)(?: (?:of|from|for|in|on) (?:both|each|either|the two)(?: of the)?(?: the)? (?:teams?|sides?))?(?= *[?.!]*$)/i,
    (_all, who) => `who is the ${/bowl|wicket/i.test(who) ? 'best bowler' : 'top scorer'} of each team`,
  ],
  [
    /^(?:how many|what|how much)(?: (?:runs|balls))? (?:did|have|has) ([\p{L} ]+? and [\p{L} ]+?) (?:scored?|ma[dk]e|got|get|add(?:ed)?|put on|faced?|last(?:ed)?|bat(?:ted)?)(?: up)?(?: runs| balls)?(?: for)? (?:together|as a (?:pair|partnership)|in their (?:partnership|stand))\b/iu,
    'what was the partnership of $1',
  ],
  [/^(how many runs (?:did|have) [\p{L} ]+? and [\p{L} ]+? scored?) (?:combined|altogether|in all)\b/iu, '$1 in total'],
  [
    /^([\p{L} ]+?) aur ([\p{L} ]+?) ne (?:milke|mil ?kar(?:ke)?|saath (?:me|mein|milkar)) kitne runs? (?:bana[ey]+|kiye|jod[ey]+)\b/iu,
    'what was the partnership of $1 and $2',
  ],
  [
    /^(?:(?:give|show|tell|list)(?: me| us)? )?(?:the )?(?:(?:top|best|main|key) )?(?:\d|two|three|four|five) (?:(?:top|best|main|key) )?(?:highlights|moments) (?:of|from|in) ((?:the )?[\p{L}' ]+ innings)\b/iu,
    'highlights of $1',
  ],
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
    /^(?:who|which (?:batter|batsman|player)) (?:is|was|has|has been|did)?(?: ?(?:batted|bat|batting|played|batter|batsman))?(?: the)? ?(?:quickest|fastest|most (?:aggressive|attacking))(?: (?:batter|batsman|innings|knock))?(?: (?:today|so far|in (?:this|the) match|in (?:this|the) innings))?[ ?.!]*$/i,
    'who has the highest strike rate',
  ],
  [
    /^(?:what (?:is|was) |which (?:is|was) )?(?:the )?(?:quickest|fastest) (?:innings|knock)(?: (?:today|so far))?[ ?.!]*$/i,
    'who has the highest strike rate',
  ],
  [
    /^(?:(?:who|which (?:batter|batsman|player)) (?:has|had|played)|(?:what|which) (?:is|was)) the slowest (?:innings|knock)(?: (?:today|so far))?[ ?.!]*$/i,
    'who has the lowest strike rate',
  ],
  [/^what are (?!the chances|his |her |my |our )([\p{L} ]+?)(?:'s|s'|’s)? chances(?: of winning)?[ ?.!]*$/iu, 'can $1 win'],
  [
    /^how long have (?:these|those|the) (?:two|batters|batsmen) been (?:batting|in|together|at the crease)(?: together)?[ ?.!]*$/i,
    'current partnership',
  ],
  [
    /^how many (?:runs )?did [\p{L} ]+? (?:need|have to (?:get|make|score)) (?:at the start|from the start|when they started)[ ?.!]*$/iu,
    'what is the target',
  ],
  [
    /^(?:who|which (?:batter|batsman|player)) (?:is|was|has been|scored|batted)(?: the)? slowest(?: (?:batter|batsman|scorer))?\b/i,
    'who has the lowest strike rate',
  ],
  [
    /^how (?:was|did|is|went) (?:the )?(?:start|beginning) (?:of|to) (?:the|their) (?:chase|run chase)\b(?: go)?/i,
    'what was the powerplay score of CHASERS',
  ],
  [
    /\b(?:partnership|stand) (?:between|of|for|by) (?:the )?(?:(?:current|two|present|not out) )*(?:batters|batsmen|pair)(?: (?:at the crease|out there|batting now))?/i,
    'current partnership',
  ],
  [
    /^(?:which|who|what) ?(?:batters?|batsm[ae]n|players?)? (?:got|was|were|is|are|has been|have been) (?:out|dismissed) (?:for (?:zero|0|nothing|nil)|without scoring)\b/i,
    'who is out for a duck',
  ],
  [
    /^how many (?:(?:players|batters|batsmen|people) (?:have been|has been|got|were|are) bowled(?: out)?|bowled (?:dismissals|wickets))\b/i,
    'how many batters were bowled',
  ],
  [
    /^how many times (?:did|have|has) (?:the |they|both )?(?:batters |batsmen |they )?(?:run|ran|take|taken) (?:a )?(two|three)s?\b/i,
    'how many $1s',
  ],
  [/^(?:what|how) (?:was|is) (the last|this|the current) over(?: been)? like\b/i, 'what happened in $1 over'],
  [/^(which|what) innings (had|has|saw|got) more\b/i, 'which team has more'],
  [/\bsince (?:a|the) (wicket|boundary|six|four)(?: (?:fell|was hit|was taken|came))?\b/i, 'since the last $1'],
  [/^(is|are) (.+?) on (?:track|course)(?: (?:to win|for (?:a |the )?(?:win|victory)))?(?= *\??$)/i, '$1 $2 winning'],
  [
    /^how many (?:balls|deliveries) (?:did|has|was) the (longest|biggest|highest) (partnership|stand) (?:last(?:ed)?|take|taken|face|faced)?/i,
    'what is the $1 $2',
  ],
  [
    /^who (?:comes|will come|is coming|bats|goes) (?:in )?next(?: (?:if|when|after) (?:a|the next|another) wicket falls| if (?:he|someone|anyone) (?:is|gets) out)/i,
    'who bats next',
  ],
  [/^who (?:effected|made|did|completed|was behind) the run[- ]?out of\b/i, 'how out was'],
  [/^who (?:has )?(?:scored|made|got|hit) the second[- ](?:most|highest)(?: number of)? runs\b/i, 'who is the second highest scorer'],
  [
    /^who (?:bowled|delivered) the (?:ball|delivery) that (?:got|dismissed|removed|took out) ([\p{L} ]+?)(?: out)?(?= *\??$)/iu,
    'who dismissed $1',
  ],
  [
    /^how many runs (?:did ([\p{L} ]+?) (?:add|score|make|put on)|were (?:added|scored|made)) between the (first|second|third|fourth) and (?:the )?(second|third|fourth|fifth) wickets?\b/iu,
    (all, team, from, to) =>
      ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(to.toLowerCase()) ===
      ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(from.toLowerCase()) + 1
        ? `what was the partnership for the ${to} wicket${team ? ` for ${team}` : ''}`
        : all,
  ],
  [
    /^(?:how many (?:runs )?|what )(?:would|will|can) ([\p{L} ]+?) (?:have|get|score|make|reach|finish (?:on|with)|end up with) (?:if they (?:keep|carry on|continue|go on)(?: (?:at|with|scoring at))?|at) (?:this|the (?:current|same)) (?:run[- ]?)?rate\b/iu,
    'what is the projected score',
  ],
  [/^is ([\p{L} ]+?) (?:batting|playing|bowling|doing) well\b/iu, 'how is $1 doing'],
  // ---- Hinglish ----
  [/ (?:ab|abhi) tak(?= *\??$)/i, ''],
  [
    /^(?:abhi |ab )?(?:kaun ?si|konsi|kaun|kon) team (?:abhi |ab )?(batting|bowling|fielding)(?: (?:kar rahi|kar raha|pe|par|me|mein))?(?: hai| h)?(?= *\??$)/i,
    'which team is $1',
  ],
  [/^(?:kaun ?si|konsi|kaun|kon) team ne pehle (batting|bowling|fielding)(?: (?:ki|kari))?(?: hai| thi)?(?= *\??$)/i, 'who batted first'],
  [
    /^[\p{L}]+(?: [\p{L}]+)? ne pehle (?:batting|bowling|fielding) (?:ki|kari)(?: (?:thi|hai))?(?: (?:ya|or) (?:baad|bad) (?:me|mein))?(?= *\??$)/iu,
    'who batted first',
  ],
  [
    /^is over (?:me|mein) (?:(?:ab|abhi) tak )?(?:kitne|kitna) runs? (?:bane?|aaye?|gaye?|hue)?(?: hain?)?(?= *\??$)/i,
    'how many runs in this over',
  ],
  [
    /^(?:kis|kaun ?se|konse) (?:bowler|gendbaa?z) ne sabse (?:zyada|jyada|jada) runs? (?:diye|diya|lutaye|khaye|khaaye)(?: hain?)?(?= *\??$)/i,
    'which bowler has conceded the most runs',
  ],
  [
    /^sabse (?:kifayati|kanjoos|economical|kam run dene wala|kam run dene wale) (?:bowler|gendbaa?z)(?: (?:kaun|kon))?(?: hai| h)?(?= *\??$)/i,
    'who is the most economical bowler',
  ],
  [
    /^sabse (?:badi|bari|lambi|biggest) (?:partnership|saa?jh?edari)(?: (?:kitne ki|kitni|kiski|kinki|kaun ?si))?(?: hai| thi| h)?(?= *\??$)/i,
    'what is the biggest partnership',
  ],
  [
    /^(?:abhi |ab )?(?:crease|pitch|maidan) (?:par|pe|per|me|mein) (?:abhi )?(?:kaun|kon)(?: (?:kaun|kon))?(?: hain?| h)?(?= *\??$)/i,
    'who is batting',
  ],
  [
    /^(?:kitne|kitni) dot (balls?|gend)?(?: (?:hue|hui|huye|huyi|dale|daale|khele|kheli|gaye|gayi|padi))?(?: hain?)?(?= *\??$)/i,
    'how many dot balls',
  ],
  // ---- the same in other words ----
  [/^(?:wats|wat's|wat is|wots|whts)\b/i, "what's"],
  [
    /^(?:(?:what(?:'s| is) |show(?: me)? |give me )?(?:the )?)(?:live|latest) (?:cricket )?(?:score|scores|scorecard)(?: (?:please|update))?(?= *\??$)|^score updates?(?= *\??$)/i,
    'what is the score',
  ],
  [/^how many overs (?:are|is|have|has)(?: been)? (?:gone|done|over|finished|completed)\b/i, 'how many overs have been bowled'],
  [/^(?:which|what) over (?:is|are) (?:going on|in progress|being bowled|running|now|on)\b/i, 'what over is it'],
  [/\bbest over for (?=[A-Z])/i, 'biggest over for '],
  [/^(?:who|which team|which side) (?:had|got|made|has had) (?:the |a )?better start\b/i, 'which team had the better powerplay'],
  [
    /^how did (?!they\b)([\p{L}]+(?: [\p{L}]+)?) (?:start|begin)(?: (?:their|the) (?:run )?(?:chase|innings))?(?= *\??$)/iu,
    'what was the powerplay score of $1',
  ],
  [/^who (?:has |have )?(?:scored|hit|got|made) more (boundaries|fours|sixes)(?= *\??$)/i, 'who has hit the most $1'],
  [
    /^how many (?:runs )?(?:were|was) (?:scored|made|added|put on) by (?:the )?(?:opening|first) (?:pair|partnership|stand|two)\b/i,
    'what was the opening partnership',
  ],
  [/^who (?:has |have )?(?:taken|took|got|has|picked up)? ?more wickets(?= *\??$)/i, 'who has taken the most wickets'],
  [/^how many (?:people|men|batters|batsmen|players) (?:are|got|have been|were) (?:out|dismissed)\b/i, 'how many wickets have fallen'],
  [/^(is|are) (.+?) losing(?: (?:the|this) (?:match|game))?(?= *\??$)/i, '$1 $2 winning'],
  [/^(?:show(?: me)? |list |give me )?(?:a |the )?(?:compare|comparison of) (?:all )?(?:the )?bowlers(?= *\??$)/i, 'show the bowling card'],
  [
    /^(?:who|which bowler) (?:got|was|has been|is being|is getting|gets) (?:hit|smashed|hammered|punished|taken apart) (?:for )?(?:the )?most(?: runs)?(?= *\??$)/i,
    'which bowler has conceded the most runs',
  ],
  [/^(any|how many|were there any|are there any) hundreds\b/i, '$1 centuries'],
  [
    /^(?:which|what) (?:pair|partners|two) (?:has |have )?(?:scored|made|added|put on|got) (?:the )?most(?: runs)?(?: together)?(?= *\??$)/i,
    'what is the biggest partnership',
  ],
  [
    /^(?:how (?:much|many)(?: runs?)?|what) (?:is|are|do they|will be) (?:need|needed|required|to get)(?: runs?)? (?:off|from|in) the (?:last|final|remaining) overs?\b/i,
    'how many runs are needed to win',
  ],
  [
    /^(?:when|what time) (?:does|will|is|do) (?:the|this) (?:match|game|innings) (?:going to )?(?:end|finish|be over|ending|be finished)\b/i,
    'how many balls are left',
  ],
  [/^(?:show(?: me)?|list|give me|tell me)(?: about)? (?:all )?(?:of )?(?:the )?wickets\b/i, 'fall of wickets'],
  [
    /^(?:(?:can you |please )?compare|(?:a |the )?comparison (?:of|between)|how do) (?:the )?(?:two |both )?innings(?: compare)?(?= *\??$)/i,
    'compare the teams',
  ],
  [
    /^(?:how (?:long|many balls) (?:has|have) |what(?:'s| is) )(?:the |this )?(?:current |present )?(partnership|stand)(?: (?:lasted|been going|been going on|batted|faced|worth|gone on))?(?: for)?(?= *\??$)/i,
    'current $1',
  ],
  [
    /^when (?:was|were|did) the (50|100|fifty|hundred) (?:up|come up|raised) for (?:the )?(.+?)(?= *\??$)/i,
    (_all, n, team) => `when did ${team} reach ${/100|hundred/i.test(n) ? 100 : 50}`,
  ],
  [
    /\bafter (\d{1,3}) (?:balls|deliveries)\b/i,
    (_all, n) => (Number(n) % 6 ? `after ${Math.floor(Number(n) / 6)}.${Number(n) % 6} overs` : `after ${Number(n) / 6} overs`),
  ],
];

/** The same question in plainer words, or null if there is nothing to change. */
export function plainer(question: string, s: MatchState): string | null {
  let q = question.trim();
  const team = `(?:the )?(?:${s.teams.flatMap((t) => [t, ...t.split(' ')]).join('|')})(?: innings)?`;
  q = q.replace(
    new RegExp(
      `^(?:(?:can you |please )?compare|(?:a |the )?comparison (?:of|between)|how do) ${team} (?:and|with|to|vs\\.?|versus|against) ${team}(?: compare)?(?= *\\??$)`,
      'i',
    ),
    'compare the teams',
  );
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
/** The brackets matter: without them only the first and the last of several wordings are held to the whole question. */
const whole = (re: string) => new RegExp(`${START}(?:${re})${END}`, 'i');

const OPENERS = '(?:opening (?:batters|batsmen|pair|two)|openers)';
const everyBatter = (s: MatchState) => s.innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.battingTeam })));
const everyBowler = (s: MatchState) => s.innings.flatMap((i) => i.bowlers);
const round = (n: number) => String(Math.round(n * 100) / 100);
/** "Yes: ", or "The match is over" where the question is about now. */
const chasing = (s: MatchState): InningsCard | string =>
  s.result ? `The match is over: ${s.result}.` : s.requiredRunRate === null ? CHASE_NOT_STARTED : s.innings.at(-1)!;
const overs = (b: string) => (b === '1.0' ? '1 over' : `${b.replace(/\.0$/, '')} overs`);

/** What can be counted over some overs, and how it is said. */
interface Figure {
  noun: string;
  many: string;
  did: string;
  of: (b: Ball, whose: 'team' | 'bowler' | 'batter') => number;
}
const figure = (noun: string, did: string, of: Figure['of'], many = `${noun}s`): Figure => ({ noun, many, did, of });
const SIX = figure('six', 'hit', (b) => +(b.runsBat === 6), 'sixes'),
  FOUR = figure('four', 'hit', (b) => +(b.runsBat === 4)),
  BOUNDARY = figure('boundary', 'hit', (b) => +(b.runsBat === 4 || b.runsBat === 6), 'boundaries'),
  DOT = figure('dot ball', 'faced', (b) => +isDot(b)),
  WICKET = figure('wicket', 'took', (b, whose) => +(whose === 'team' ? b.wicket : bowlersWicket(b)));
const FIGURE: Record<string, Figure> = {
  runs: figure('run', 'scored', (b, whose) => (whose === 'team' ? b.runsBat + b.extras : whose === 'bowler' ? conceded(b) : b.runsBat)),
  sixes: SIX,
  sixers: SIX,
  fours: FOUR,
  boundaries: BOUNDARY,
  singles: figure('single', 'took', (b) => +(b.runsBat === 1)),
  twos: figure('two', 'ran', (b) => +(b.runsBat === 2)),
  threes: figure('three', 'ran', (b) => +(b.runsBat === 3)),
  'dot balls': DOT,
  dots: DOT,
  balls: figure('ball', 'faced', (b, whose) => +(whose === 'batter' ? b.extraType !== 'wd' : b.legal)),
  deliveries: figure('ball', 'faced', (b, whose) => +(whose === 'batter' ? b.extraType !== 'wd' : b.legal)),
  wides: figure('wide', 'bowled', (b) => +(b.extraType === 'wd')),
  'no[- ]?balls': figure('no-ball', 'bowled', (b) => +(b.extraType === 'nb')),
  wickets: WICKET,
};
const N = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)';
const STRETCH = `(?:(?:in|during|over) (?:the )?(?:(?:first|opening) ${N} overs|overs? ${N}(?: ?(?:to|-|and) ?${N})?|(first) over|(power ?play|middle overs|death overs))|(after|before) (?:the )?over ${N}|(after|before) ${N} overs)`;
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** First and last over of what STRETCH found. */
function stretch([firstN, from, to, one, named, side, edge, side2, edge2]: string[], overs: number): [number, number] {
  const n = (x: string) => (/^\d/.test(x) ? Number(x) : NUMBERS.indexOf(x.toLowerCase()) + 1);
  if (firstN) return [1, n(firstN)];
  if (from) return [n(from), n(to ?? from)];
  if (one) return [1, 1];
  if (named) {
    const { powerplay, death } = phases(overs);
    return /^p/i.test(named) ? [1, powerplay] : /^m/i.test(named) ? [powerplay + 1, overs - death] : [overs - death + 1, overs];
  }
  const k = n(edge ?? edge2);
  // "before over 5" is overs 1 to 4, "before 5 overs" is no way to ask; "after over 5" and "after 5 overs" are overs 6 on.
  return /after/i.test(side ?? side2) ? [k + 1, overs] : side ? [1, k - 1] : [0, 0];
}

const RULES: Rule[] = [
  // ---- one figure of a player or a team, over any stretch of overs ----
  [
    whole(
      `how (?:many|much) (${Object.keys(FIGURE).join('|')}) (?:did|has|have) (PLAYER|TEAM) (score|make|made|get|got|hit|smash|take|taken?|run|play|face|faced?|bowl|bowled|concede|conceded|give|given|lose|lost)(?: (?:up|away))? ${STRETCH}`,
    ),
    (m, s, balls) => {
      const [, what, name, verb] = m,
        [first, last] = stretch(m.slice(4), s.oversPerInnings);
      if (!first || first > last || last > s.oversPerInnings) return null;
      const f = FIGURE[Object.keys(FIGURE).find((k) => new RegExp(`^${k}$`, 'i').test(what))!],
        team = s.teams.includes(name),
        bowls =
          /^(?:bowl|conce|giv)/i.test(verb) || f.noun === 'wide' || f.noun === 'no-ball' || (f.noun === 'wicket' && !/^los/i.test(verb));
      if (f.noun === 'wicket' && !team && !bowls) return null;
      const all = balls.filter((b) => (team ? (b.battingTeam === name) !== bowls : (bowls ? b.bowler : b.batter) === name)),
        xs = all.filter((b) => b.over + 1 >= first && b.over + 1 <= last);
      const where = first === last ? `in over ${first}` : `in overs ${first} to ${last}`;
      if (!all.length) return [`${name} ${team ? "haven't" : "hasn't"} ${bowls ? 'bowled' : 'batted'} yet in this match.`, []];
      if (!xs.length) return [`${name} didn't ${bowls ? 'bowl' : 'face a ball'} ${where}.`, []];
      const i = s.innings.at(-1)!,
        going = !s.result && xs[0].innings === i.innings && i.legalBalls < last * 6;
      const n = xs.reduce((sum, b) => sum + f.of(b, team ? 'team' : bowls ? 'bowler' : 'batter'), 0),
        did =
          f.noun === 'wicket' ? (bowls ? 'took' : 'lost') : bowls ? (/run|six|four|boundary/.test(f.noun) ? 'conceded' : 'bowled') : f.did;
      return [`${name} ${did} ${n} ${n === 1 ? f.noun : f.many} ${where}${going ? ' so far' : ''}.`, xs];
    },
  ],
  // ---- this over, and overs without a run ----
  [
    whole(
      'how many (?:more )?(?:balls|deliveries) (?:are |is )?(?:left|remaining|remain|to go|still to come) (?:in|of) (?:this|the|the current) over',
    ),
    (_m, s, balls) => {
      if (s.result) return [`The match is over: ${s.result}.`, []];
      const i = s.innings.at(-1)!,
        done = i.legalBalls % 6;
      return [
        done
          ? `${plural(6 - done, 'legal ball')} left in over ${Math.floor(i.legalBalls / 6) + 1} of the ${i.battingTeam} innings.`
          : `The next over, over ${i.legalBalls / 6 + 1} of the ${i.battingTeam} innings, hasn't started: all 6 balls are to come.`,
        balls.filter((b) => b.innings === i.innings && b.over === Math.floor(i.legalBalls / 6)),
      ];
    },
  ],
  [
    whole(
      '(?:which|what|how many|was there any|were there any|any) overs? (?:had|has|have|went|was|were|with|without) ?(?:no|zero|0|any|a|for)? ?(?:runs?|scoreless)',
    ),
    (_m, _s, balls) => {
      const xs = oversFrom(balls).filter((o) => o.legal === 6 && !o.balls.some((b) => b.runsBat + b.extras));
      return [
        xs.length
          ? `Without a run: ${joinNames(xs.map((o) => `${overName(o)} (bowled by ${o.bowler})`))}.`
          : 'Every completed over so far had at least one run.',
        xs.flatMap((o) => o.balls),
      ];
    },
  ],
  [
    whole('how many overs (?:did|has|have) (?:the )?(first|second|1st|2nd) innings (?:last|lasted|go|gone|take|taken)'),
    (m, s, balls) => {
      const i = s.innings[/^(?:f|1)/i.test(m[1]) ? 0 : 1];
      if (!i) return ["The second innings hasn't started yet.", []];
      return [
        `The ${i.battingTeam} innings ${s.result || i !== s.innings.at(-1) ? 'lasted' : 'has had'} ${i.overs} overs${s.result || i !== s.innings.at(-1) ? '' : ' so far'}.`,
        balls.filter((b) => b.innings === i.innings),
      ];
    },
  ],
  [
    whole(
      '(?:who|which (?:batter|batsman|player)) (?:scored|made|got|reached|hit|brought up) (?:the |a )?(?:first|1st) (?:fifty|50|half[- ]?century)(?: (?:of|in) the (?:match|innings|game))?',
    ),
    (_m, _s, balls) => {
      const runs = new Map<string, number>();
      for (const b of balls) {
        const n = (runs.get(b.batter) ?? 0) + b.runsBat;
        runs.set(b.batter, n);
        if (n >= 50)
          return [
            `${b.batter} reached the first fifty of the match, off ${b.bowler} at ${at(b)}.`,
            balls.filter((x) => x.batter === b.batter && x.seq <= b.seq),
          ];
      }
      return ['Nobody has scored a fifty yet.', []];
    },
  ],
  [
    whole('(?:what|which|who hit|who scored|how|when) (?:was |were |came )?(?:the )?winning (?:shot|runs?|hit)(?: (?:hit|scored|come))?'),
    (_m, s, balls) => {
      if (!s.result) return ['The match is still in progress, so there is no result yet.', []];
      const b = balls.at(-1)!;
      return [
        s.target !== null && s.innings.at(-1)!.runs >= s.target
          ? `The winning runs came off ball ${ballNumber(b)}: ${b.bowler} to ${b.batter}, ${b.runsBat === 6 ? 'a six' : b.runsBat === 4 ? 'a four' : plural(b.runsBat + b.extras, 'run')}. ${s.result}.`
          : `There was none: ${s.result}, defending ${s.target! - 1}.`,
        [b],
      ];
    },
  ],
  [
    whole(
      '(?:who|which (?:batter|batsman|player)) (?:scored|made|got|hit) the (?:first|opening) runs?(?: (?:of|in) the (?:match|innings|game))?',
    ),
    (_m, _s, balls) => {
      const b = balls.find((x) => x.runsBat);
      return b
        ? [
            `The first run off the bat came from ${b.batter}, off ${b.bowler}, at ${at(b)}: ${b.runsBat === 6 ? 'a six' : b.runsBat === 4 ? 'a four' : plural(b.runsBat, 'run')}.`,
            [b],
          ]
        : ['No run off the bat yet.', []];
    },
  ],
  [
    whole("how did (?:(?:the )?(TEAM)(?:'s)?|the (first|second)) innings (?:end|finish|close|go)"),
    (m, s, balls) => {
      const i = m[1] ? s.innings.find((x) => x.battingTeam === m[1]) : s.innings[/first/i.test(m[2]) ? 0 : 1];
      if (!i) return [`${m[1] ?? 'That side'} hasn't batted yet.`.replace("s hasn't", "s haven't"), []];
      const mine = balls.filter((b) => b.innings === i.innings),
        over = s.result || i !== s.innings.at(-1);
      return [
        over
          ? `The ${i.battingTeam} innings ended on ${i.runs}/${i.wickets} after ${i.overs} overs, with ${i.wickets === 10 ? 'everybody out' : s.target !== null && i.innings === 2 && i.runs >= s.target ? 'the target reached' : 'all its overs bowled'}.`
          : `The ${i.battingTeam} innings is still being played: ${i.runs}/${i.wickets} after ${i.overs} overs.`,
        mine,
      ];
    },
  ],
  [
    whole(
      "when (?:did|was) (PLAYER)(?:'s)? (?:(?:hit|score|get|smash) )?(?:his |their |the )?(first|last) (four|six|boundary)(?: (?:hit|scored))?",
    ),
    (m, _s, balls) => {
      const kind = m[3].toLowerCase(),
        mine = balls.filter(
          (x) => x.batter === m[1] && (kind === 'boundary' ? x.runsBat === 4 || x.runsBat === 6 : x.runsBat === (kind === 'six' ? 6 : 4)),
        ),
        b = /first/i.test(m[2]) ? mine[0] : mine.at(-1);
      return b
        ? [`${m[1]} hit his ${m[2].toLowerCase()} ${kind} off ${b.bowler}, at ${at(b)}.`, [b]]
        : [`${m[1]} hasn't hit a ${kind} in this match.`, []];
    },
  ],
  [
    whole(
      '(?:is|was) (PLAYER) (?:still )?(?:the |our |their )?(?:(top|highest|leading|best) (?:run[- ]?)?(?:scorer|batter|batsman)|(?:top|leading|best|highest) (?:bowler|wicket[- ]?taker))',
    ),
    (m, s, balls) => {
      const bats = everyBatter(s).filter((b) => b.runs),
        bowls = everyBowler(s).filter((b) => b.wickets),
        top = m[2]
          ? leaders(bats, (b) => b.runs)
          : leaders(
              leaders(bowls, (b) => b.wickets),
              (b) => b.runs,
              -1,
            );
      if (!top.length) return [m[2] ? 'Nobody has scored a run yet.' : 'No bowler has taken a wicket yet.', []];
      const line = (name: string) => {
          const bat = everyBatter(s).find((b) => b.name === name),
            bowl = everyBowler(s).find((b) => b.name === name);
          return m[2]
            ? `${name} has ${bat ? `${bat.runs} off ${plural(bat.balls, 'ball')}` : 'not batted'}`
            : `${name} has ${bowl ? `${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')}` : 'not bowled'}`;
        },
        side = m[2] ? 'batter' : 'bowler',
        yes = top.some((b) => b.name === m[1]);
      return [
        yes
          ? `Yes${top.length > 1 ? `, level with ${joinNames(top.filter((b) => b.name !== m[1]).map((b) => b.name))}` : ''}: ${line(m[1])}.`
          : `No, that is ${joinNames(top.map((b) => b.name))}: ${line(top[0].name)}. ${line(m[1])}.`,
        balls.filter((b) => b[side] === m[1] || top.some((t) => t.name === b[side])),
      ];
    },
  ],
  [
    whole("(?:what(?:'s| is| was) )?(PLAYER)(?:'s)? (?:highest|best|top|career[- ]best) (?:ever )?(?:score|innings|knock)"),
    (m, s, balls) => {
      const b = everyBatter(s).find((x) => x.name === m[1]);
      return [
        b
          ? `Only this match is in the data: ${b.name} has ${b.runs} off ${plural(b.balls, 'ball')} in it.`
          : `${m[1]} hasn't batted yet in this match.`,
        balls.filter((x) => x.batter === m[1]),
      ];
    },
  ],
  // ---- when a batter came in ----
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
      const bat = everyBatter(s).find((x) => x.name === name);
      if (!b && bat && !/bowling/i.test(m[0]))
        return [
          `A batting average needs more than one match. In this one ${name} has ${bat.runs} off ${plural(bat.balls, 'ball')}.`,
          balls.filter((x) => x.batter === name),
        ];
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
      "how many (?:more )?overs (?:(?:can|could|may|will|does|do|has|have|is) (PLAYER)|(?:are|is) (?:still )?(?:left|remaining) for (PLAYER)|(?:are|is) (PLAYER))(?: (?:still|yet|got|have|bowl|more|allowed|left|remaining|to bowl|to go|over|in hand))*|(?:how many )?overs (?:left|remaining) for (PLAYER)|(PLAYER)'s remaining overs",
    ),
    (m, s, balls) => {
      const name = m.slice(1).find(Boolean)!,
        max = Math.max(1, Math.ceil(s.oversPerInnings / 5)),
        bowled = everyBowler(s).find((b) => b.name === name)?.legalBalls ?? 0,
        i = s.innings.at(-1)!,
        done = s.result ? `the match is over: ${s.result}` : i.battingTeam === roster(s).get(name) ? 'his team is batting now' : null,
        left = max * 6 - bowled;
      return [
        `${name} has bowled ${bowled ? overs(oversString(bowled)) : 'no over'} of the ${max} a bowler may bowl in this match${
          done
            ? `; ${done}`
            : left
              ? `, so he has ${left % 6 ? plural(left, 'ball') : overs(`${left / 6}.0`)} left`
              : ', so he has none left'
        }.`,
        balls.filter((b) => b.bowler === name),
      ];
    },
  ],
  [
    whole(
      "which bowler (?:has|had|is with|got) (?:the )?(best|lowest|worst|highest) strike[- ]?rate|(?:who|which bowler) (?:has|had|got) (?:the )?(best|lowest|worst|highest) (?:(?:bowling|bowler'?s?'?) strike[- ]?rate|strike[- ]?rate (?:as a bowler|among(?:st)? (?:the )?bowlers|with the ball|of (?:the |all )?bowlers))|(?:what(?:'s| is) )?(?:the )?(best|lowest|worst|highest) bowling strike[- ]?rate",
    ),
    (m, s, balls) => {
      const best = /best|lowest/i.test(m.slice(1).find(Boolean)!),
        top = leaders(
          everyBowler(s).filter((b) => b.wickets),
          (b) => b.legalBalls / b.wickets,
          best ? -1 : 1,
        );
      if (!top.length) return ['No bowler has a wicket yet, so nobody has a bowling strike rate.', []];
      return [
        `The ${best ? 'best' : 'highest'} bowling strike rate is ${round(top[0].legalBalls / top[0].wickets)} balls a wicket, by ${joinNames(top.map((b) => `${b.name} (${plural(b.wickets, 'wicket')} in ${plural(b.legalBalls, 'ball')})`))}.`,
        balls.filter((b) => top.some((t) => t.name === b.bowler)),
      ];
    },
  ],
  [
    whole("(?:what(?:'s| is| was) )?(PLAYER)(?:'s)? bowling strike[- ]?rate"),
    (m, s, balls) => {
      const b = everyBowler(s).find((x) => x.name === m[1]);
      if (!b) return [`${m[1]} hasn't bowled yet in this match.`, []];
      return [
        b.wickets
          ? `${b.name} takes a wicket every ${round(b.legalBalls / b.wickets)} balls: ${plural(b.wickets, 'wicket')} in ${plural(b.legalBalls, 'ball')}.`
          : `${b.name} has no wicket yet, so no bowling strike rate: ${plural(b.runs, 'run')} in ${overs(b.overs)}.`,
        balls.filter((x) => x.bowler === b.name),
      ];
    },
  ],
  [
    whole("(?:what|which) (?:was|is) (PLAYER)(?:'s)? (?:(best)|worst|most expensive) over|(PLAYER)'s (?:(best)|worst|most expensive) over"),
    (m, _s, balls) => {
      const name = m[1] ?? m[3],
        best = m[2] ?? m[4],
        mine = oversFrom(balls.filter((b) => b.bowler === name));
      if (!mine.length) return [`${name} hasn't bowled yet in this match.`, []];
      const wickets = (o: { balls: Ball[] }) => o.balls.filter(bowlersWicket).length,
        o = [...mine].sort((a, b) => (best ? wickets(b) - wickets(a) || a.conceded - b.conceded : b.conceded - a.conceded))[0];
      return [
        `${name}'s ${best ? 'best' : 'most expensive'} over was ${overName(o)}: ${plural(wickets(o), 'wicket')} for ${plural(o.conceded, 'run')}.`,
        o.balls,
      ];
    },
  ],
  [
    whole(
      '(?:who|which bowler) (?:(?:will|is going to|gets to) )?(?:bowls?|(?:is )?bowling|has) (?:the )?next(?: over| one)?|who(?: is|.s) (?:the )?next (?:bowler|to bowl)|(?:who(?: is|.s) )?(?:the )?next bowler',
    ),
    (_m, s) => {
      const i = s.innings.at(-1)!;
      return [
        s.result
          ? `The match is over: ${s.result}.`
          : `Nobody knows yet: the bowler is chosen when the over starts.${i.currentBowler ? ` The last ball was bowled by ${i.currentBowler}.` : ''}`,
        [],
      ];
    },
  ],
  [
    whole(
      "(?:which|what) bowlers? (?:has|have|is|are) (?:finished|completed|done with|used up|bowled out)(?: all)?(?: (?:their|his|the))?(?: (?:overs|quota|spell))?|(?:who|which (?:bowlers?|players?)) (?:has not|hasn't|have not|haven't|is yet to|are yet to|did not|didn't) (?:bowled?)(?: yet)?",
    ),
    (m, s, balls) => {
      const i = s.innings.at(-1)!,
        team = s.teams.find((t) => t !== i.battingTeam)!,
        max = Math.max(1, Math.ceil(s.oversPerInnings / 5)),
        mine = balls.filter((b) => b.innings === i.innings);
      if (/finished|completed|done|used|bowled out/i.test(m[0])) {
        const xs = i.bowlers.filter((b) => b.legalBalls >= max * 6);
        return [
          xs.length
            ? `${joinNames(xs.map((b) => b.name))} ${xs.length > 1 ? 'have' : 'has'} bowled all ${overs(`${max}.0`)} a bowler may bowl for ${team}.`
            : `No ${team} bowler has bowled all ${overs(`${max}.0`)} he may.`,
          mine,
        ];
      }
      const rest = battingOrder(team).filter((n) => !i.bowlers.some((b) => b.name === n));
      return [`Of ${team}, these haven't bowled in this innings: ${joinNames(rest)}.`, mine];
    },
  ],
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
  // ---- who was hit for a six, and who hasn't hit one ----
  [
    whole(
      '(?:which|what) bowlers? (?:has |have )?(?:conceded|been hit for|went for|gave(?: away)?|given(?: away)?|was hit for|were hit for|got hit for) (?:a |any |the )?(six|four)(?:es|s)?|who (?:has |have )?(?:conceded|been hit for|was hit for|got hit for|gave away) (?:a |any |the )?(six|four)(?:es|s)?',
    ),
    (m, _s, balls) => {
      const runs = /six/i.test(m[1] ?? m[2]) ? 6 : 4,
        what = runs === 6 ? 'six' : 'four',
        hit = balls.filter((b) => b.runsBat === runs),
        by = new Map<string, number>();
      for (const b of hit) by.set(b.bowler, (by.get(b.bowler) ?? 0) + 1);
      return [
        by.size
          ? `Hit for ${what === 'six' ? 'sixes' : 'fours'}: ${joinNames([...by].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n} (${k})`))}.`
          : `No bowler has been hit for a ${what} yet.`,
        hit,
      ];
    },
  ],
  [
    whole(
      "(?:who|which (?:batters?|batsm[ae]n|players?)) (?:has|have|did|had)(?:n't| not) (?:yet )?(?:hit|score|scored) (?:a |any )?(six|four)(?:es|s)?",
    ),
    (m, s, balls) => {
      const six = /six/i.test(m[1]),
        xs = everyBatter(s).filter((b) => b.balls && !(six ? b.sixes : b.fours));
      return [
        xs.length
          ? `Batted without a ${six ? 'six' : 'four'}: ${joinNames(xs.map((b) => `${b.name} (${b.runs} off ${b.balls})`))}.`
          : `Every batter so far has hit a ${six ? 'six' : 'four'}.`,
        balls,
      ];
    },
  ],
  // ---- fielders ----
  [
    whole(
      '(?:who|which (?:fielder|player)) (?:has |have |had |is |was )?(?:been )?(?:involved in |made |got |taken |taken part in |with )?(?:the )?most (run[- ]?outs?|dismissals?|stumpings?|wickets? in the field)',
    ),
    (m, s, balls) => {
      const kind = /run/i.test(m[1]) ? 'run out' : /stump/i.test(m[1]) ? 'stumped' : null,
        what = kind === 'run out' ? 'run out' : kind ? 'stumping' : 'catch, stumping or run out',
        xs = balls.filter(
          (b) => b.wicket && b.fielder && (kind ? b.wicketKind === kind : /caught|stumped|run out/.test(b.wicketKind ?? '')),
        ),
        by = new Map<string, number>();
      for (const b of xs) by.set(b.fielder!, (by.get(b.fielder!) ?? 0) + 1);
      const top = leaders([...by], (x) => x[1]);
      if (!top.length || !s.teams.length) return [`No ${what} so far.`, []];
      const n = top[0][1],
        many = kind === 'run out' ? plural(n, 'run out') : kind ? plural(n, 'stumping') : `${plural(n, 'dismissal')} in the field`;
      return [
        `${joinNames(top.map((x) => x[0]))} ${top.length > 1 ? 'have' : 'has'} the most: ${many}${top.length > 1 ? ' each' : ''}.`,
        xs.filter((b) => top.some((x) => x[0] === b.fielder)),
      ];
    },
  ],
  // ---- what a team gave away, how long it batted, where somebody bats ----
  [
    whole('how many (runs|sixes|fours) (?:did|have|has) (TEAM) (?:conceded?|give(?:n)?(?: away)?|gave(?: away)?|leak(?:ed)?)'),
    (m, s, balls) => {
      const team = s.teams.find((t) => t.toLowerCase() === m[2].toLowerCase())!,
        i = s.innings.find((x) => x.battingTeam !== team);
      if (!i) return [`${team} haven't bowled yet.`, []];
      const from = balls.filter((b) => b.innings === i.innings);
      return [
        /runs/i.test(m[1])
          ? `${team} have conceded ${plural(i.runs, 'run')} in ${overs(i.overs)}: ${i.battingTeam} ${i.runs}/${i.wickets}.`
          : `${team} have been hit for ${/six/i.test(m[1]) ? plural(i.sixes, 'six') : plural(i.fours, 'four')}.`,
        from,
      ];
    },
  ],
  [
    whole('how many (?:balls|deliveries) (?:did|have|has) (TEAM) (?:bat|batted|face|faced|play|played|bat for|last)'),
    (m, s, balls) => {
      const i = s.innings.find((x) => x.battingTeam.toLowerCase() === m[1].toLowerCase());
      return i
        ? [
            `${i.battingTeam} have batted for ${plural(i.legalBalls, 'legal ball')} (${overs(i.overs)}).`,
            balls.filter((b) => b.innings === i.innings),
          ]
        : [`${m[1]} haven't batted yet.`, []];
    },
  ],
  [
    whole(
      '(?:what|which) (?:batting )?(?:position|number|place) (?:does|did|is|was) (PLAYER) (?:bat(?:s|ted|ting)?|come in)(?: (?:at|in))?|where (?:does|did) (PLAYER) bat',
    ),
    (m, s) => {
      const name = m[1] ?? m[2],
        team = s.teams.find((t) => battingOrder(t).includes(name));
      return team ? [`${name} is number ${battingOrder(team).indexOf(name) + 1} in the batting order of ${team}.`, []] : null;
    },
  ],
  // ---- how fast ----
  [
    whole(
      '(?:how many (?:balls|deliveries)|how long) (?:did|has) (PLAYER) (?:take|taken|need|needed) (?:to |for )(?:get to |reach |score |make |bring up |complete )?(?:(?:his|a|the) )?(fifty|50|half[- ]?century|\\d{1,3})(?: runs)?',
    ),
    (m, s, balls) => {
      const name = m[1],
        goal = /^\d+$/.test(m[2]) ? Number(m[2]) : 50,
        line = everyBatter(s).find((b) => b.name === name);
      if (!line) return [`${name} hasn't batted yet in this match.`, []];
      if (!goal) return null;
      const faced = balls.filter((b) => b.batter === name);
      let runs = 0,
        n = 0;
      for (const [k, b] of faced.entries()) {
        runs += b.runsBat;
        if (b.extraType !== 'wd') n++;
        if (runs >= goal) return [`${name} reached ${goal} off ${plural(n, 'ball')}.`, faced.slice(0, k + 1)];
      }
      return [`${name} hasn't reached ${goal}: ${line.runs} off ${plural(line.balls, 'ball')}${line.out ? '' : ', not out'}.`, faced];
    },
  ],
  [
    whole(
      '(?:which|what) (?:partnership|stand) (?:has |was |is )?(?:scored |the )*(?:fastest|quickest)(?: (?:partnership|stand))?|(?:what is |what was )?the (?:fastest|quickest) (?:partnership|stand)',
    ),
    (_m, s, balls) => {
      const xs = s.innings.flatMap((i) => i.partnerships).filter((x) => x.balls >= 6),
        rate = (x: { runs: number; balls: number }) => (x.runs * 6) / x.balls;
      if (!xs.length) return ['No partnership has lasted six balls yet.', []];
      const top = leaders(xs, rate);
      return [
        `The fastest partnership is ${joinNames(top.map((x) => `${x.batters.join(' and ')} (${plural(x.runs, 'run')} off ${plural(x.balls, 'ball')}`))}, ${round(rate(top[0]))} an over), among those of at least 6 balls.`,
        top.flatMap((x) => standBalls(balls, x.batters)),
      ];
    },
  ],
  [
    whole(
      '(?:is|has) the (?:required|asking)(?: run)?[- ]?rate (?:been )?(?:still )?(going up|rising|climbing|increasing|gone up|risen|going down|falling|dropping|coming down|decreasing|gone down|come down)',
    ),
    (m, s, balls) => {
      const i = chasing(s);
      if (typeof i === 'string') return [i, []];
      const before = round(s.target! / s.oversPerInnings),
        now = s.requiredRunRate!,
        up = /up|ris|climb|increas/i.test(m[1]);
      const same = String(now) === before,
        yes = !same && now > Number(before) === up;
      return [
        same
          ? `It is the same as at the start of the chase: ${now} an over.`
          : `${yes ? 'Yes' : 'No'}: it was ${before} an over at the start of the chase, and is ${neededRate(now)} now.`,
        balls.filter((b) => b.innings === i.innings),
      ];
    },
  ],
  // ---- who did it in which overs ----
  [
    whole(`(?:who|which bowlers?) (?:all )?(?:has |have )?bowled ${STRETCH}(?: for (?:TEAM))?`),
    (m, s, balls) => {
      const [first, last] = stretch(m.slice(1), s.oversPerInnings),
        named = s.teams.find((t) => m[0].endsWith(t) || m[0].includes(`for ${t}`));
      if (!first || first > last || last > s.oversPerInnings) return null;
      const xs = balls.filter((b) => b.over + 1 >= first && b.over + 1 <= last && (!named || b.battingTeam !== named));
      const each = s.innings.flatMap((i) => {
        const who = [...new Set(xs.filter((b) => b.innings === i.innings).map((b) => b.bowler))];
        return who.length ? [`${joinNames(who)} for ${s.teams.find((t) => t !== i.battingTeam)}`] : [];
      });
      const where = first === last ? `over ${first}` : `overs ${first} to ${last}`;
      return [each.length ? `Bowled in ${where}: ${each.join('; ')}.` : `Nobody has bowled ${where} yet.`, xs];
    },
  ],
  [
    whole(
      `(?:who|which (?:bowlers?|batters?|batsm[ae]n|players?)) (?:has |have )?(?:hit|smashed|struck|scored|took|taken|got) (?:a |the |any )?(six|four|boundary|boundarie|wicket)(?:es|s)? ${STRETCH}(?: (?:for|by) (?:TEAM))?`,
    ),
    (m, s, balls) => {
      const f = { six: SIX, four: FOUR, wicket: WICKET }[m[1].toLowerCase()] ?? BOUNDARY,
        [first, last] = stretch(m.slice(2), s.oversPerInnings),
        named = s.teams.find((t) => m[0].endsWith(t));
      if (!first || first > last || last > s.oversPerInnings) return null;
      const xs = balls.filter((b) => b.over + 1 >= first && b.over + 1 <= last && (!named || (b.battingTeam === named) !== (f === WICKET))),
        where = first === last ? `over ${first}` : `overs ${first} to ${last}`;
      if (!xs.length) return [`${where[0].toUpperCase()}${where.slice(1)} ${first === last ? "hasn't" : "haven't"} been bowled yet.`, []];
      const by = new Map<string, number>();
      for (const b of xs)
        if (f.of(b, 'bowler')) by.set(f === WICKET ? b.bowler : b.batter, (by.get(f === WICKET ? b.bowler : b.batter) ?? 0) + 1);
      const ranOut =
        f === WICKET ? xs.filter((b) => b.wicket && !bowlersWicket(b)).map((b) => `${b.dismissed ?? b.batter} was run out`) : [];
      return [
        by.size
          ? `${where[0].toUpperCase()}${where.slice(1)}: ${[joinNames([...by].map(([who, n]) => `${who} (${n} ${n === 1 ? f.noun : f.many})`)), ...ranOut].join('; ')}.`
          : `${[`Nobody ${f === WICKET ? 'took a wicket' : `hit a ${f.noun}`} in ${where}`, ...ranOut].join('; ')}.`,
        xs,
      ];
    },
  ],
  // ---- bowlers by what they have ----
  [
    whole(
      `(?:(?:who|which bowlers?) (?:has |have )?|did (?:any(?:one|body)|any bowlers?) |has (?:any(?:one|body)|any bowler) )(?:taken?|took|got|get|picked up|claimed) (?:at least )?(?:a )?${N}(?: or more|\\+)?[- ]?(?:wickets?|wicket haul)(?: or more)?`,
    ),
    (m, s, balls) => {
      const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBERS.indexOf(m[1].toLowerCase()) + 1,
        xs = everyBowler(s).filter((b) => b.wickets >= n);
      return [
        xs.length
          ? `${n} wickets or more: ${joinNames(xs.map((b) => `${b.name} (${b.wickets} for ${b.runs})`))}.`.replace('1 wickets', '1 wicket')
          : `Nobody has taken ${plural(n, 'wicket')} so far.`,
        balls.filter((b) => xs.some((x) => x.name === b.bowler)),
      ];
    },
  ],
  [
    whole(`(?:who|which bowlers?) (?:has |have )?(?:only )?bowled (?:only |just )?(?:a single|${N}) overs?`),
    (m, s, balls) => {
      const n = m[1] ? (/^\d/.test(m[1]) ? Number(m[1]) : NUMBERS.indexOf(m[1].toLowerCase()) + 1) : 1,
        xs = everyBowler(s).filter((b) => b.legalBalls === n * 6);
      return [
        xs.length
          ? `Exactly ${plural(n, 'over')}: ${joinNames(xs.map((b) => b.name))}.`
          : `Nobody has bowled exactly ${plural(n, 'over')} so far.`,
        balls.filter((b) => xs.some((x) => x.name === b.bowler)),
      ];
    },
  ],
  [
    whole(
      'how many overs (?:can|may|is|are)(?: each| a| one| any)? bowlers? (?:allowed (?:to bowl)?|bowl|get)(?: (?:at most|maximum|in an innings))?',
    ),
    (_m, s) => [`A bowler may bowl ${plural(Math.max(1, Math.ceil(s.oversPerInnings / 5)), 'over')} in this match.`, []],
  ],
  [
    whole(
      '(?:how often (?:did|do|does|has|have) (?:TEAM|they|(?:the )?(?:batters|batsmen)) hit a boundary|(?:how many )?balls (?:per|for each|for every) boundary)',
    ),
    (m, s, balls) => {
      const named = s.teams.find((t) => m[0].includes(t)),
        xs = s.innings.filter((i) => i.legalBalls && (!named || i.battingTeam === named));
      if (!xs.length) return [`${named} haven't batted yet.`, []];
      return [
        `${xs.map((i) => (i.fours + i.sixes ? `${i.battingTeam}: a boundary every ${round(i.legalBalls / (i.fours + i.sixes))} legal balls (${i.fours + i.sixes} in ${i.legalBalls})` : `${i.battingTeam}: no boundary in ${plural(i.legalBalls, 'legal ball')}`)).join('; ')}.`,
        balls.filter((b) => xs.some((i) => i.innings === b.innings)),
      ];
    },
  ],
  // ---- dot balls by team ----
  [
    whole(
      '(?:which|what) (?:team|side) (?:has |have )?(bowled|faced|played|had) (?:the )?(more|most|fewer|fewest|less|least) dots?(?: balls?)?',
    ),
    (m, s, balls) => {
      const bowled = /bowled/i.test(m[1]),
        few = /few|less|least/i.test(m[2]);
      const xs = s.innings
        .filter((i) => i.legalBalls)
        .map((i) => ({
          team: bowled ? s.teams.find((t) => t !== i.battingTeam)! : i.battingTeam,
          n: balls.filter((b) => b.innings === i.innings && isDot(b)).length,
        }));
      const did = bowled ? 'bowled' : 'faced';
      if (xs.length < 2) return [`Only ${xs[0].team} have ${did} so far: ${plural(xs[0].n, 'dot ball')}.`, balls.filter(isDot)];
      const [x, y] = [...xs].sort((p, q) => (few ? p.n - q.n : q.n - p.n));
      return [
        x.n === y.n
          ? `Both teams have ${did} ${plural(x.n, 'dot ball')}.`
          : `${x.team} have ${did} ${few ? 'fewer' : 'more'} dot balls: ${x.n} to ${y.n}.`,
        balls.filter(isDot),
      ];
    },
  ],
  // ---- "Give me 3 highlights": the ones an innings summary picks, of the whole match ----
  [
    whole(
      '(?:(?:give|show|tell|list|name|share)(?: me| us)? |what (?:are|were) |any )?(?:the |your |some |a few )?(?:(?:top|best|main|key|biggest|big) )?(?:\\d |one |two |three |four |five )?(?:(?:top|best|main|key|biggest|big) )?(?:highlights?|moments?)(?: so far)?(?: (?:of|from|in) (?:(?:the|this) )?(?:match|game))?(?: so far)?',
    ),
    (_m, s, balls) => {
      const bat = leaders(everyBatter(s), (b) => b.runs)[0],
        bowl = leaders(
          leaders(everyBowler(s), (b) => b.wickets),
          (b) => b.runs,
          -1,
        )[0],
        big = leaders(oversFrom(balls), (o) => o.run)[0];
      if (!bat?.runs || !bowl || !big) return null;
      const now = s.result ? '' : ' so far';
      return [
        `Most runs${now}: ${bat.name}, ${bat.runs} off ${plural(bat.balls, 'ball')}. ` +
          (bowl.wickets
            ? `Best bowling: ${bowl.name}, ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')}. `
            : 'No wicket has fallen. ') +
          `Biggest over: ${overName(big)}, ${plural(big.run, 'run')}, bowled by ${big.bowler}.`,
        balls.filter((b) => b.batter === bat.name || (bowl.wickets && b.bowler === bowl.name) || big.balls.includes(b)),
      ];
    },
  ],
  // ---- moments ----
  [
    whole(
      '(?:(?:what|which|when|where) (?:was|is|came)|what do you think (?:was|is)|tell me) (?:the )?(?:turning point|moment that (?:changed|turned|decided) the (?:match|game))(?: (?:of|in) (?:the|this) (?:match|game))?|(?:which|what) (?:over|moment|ball) (?:changed|turned|decided) the (?:match|game)',
    ),
    (_m, _s, balls) => {
      const xs = oversFrom(balls);
      const big = leaders(xs, (o) => o.run)[0],
        hard = leaders(xs, (o) => o.wicket)[0],
        fell = hard.wicket;
      return [
        `The data can't say what turned a match. By the numbers, the biggest over was ${overName(big)}: ${plural(big.run, 'run')}, bowled by ${big.bowler}.` +
          (fell > 1 ? ` The most wickets fell in ${overName(hard)}: ${fell}, bowled by ${hard.bowler}.` : ''),
        [...big.balls, ...(fell > 1 ? hard.balls : [])],
      ];
    },
  ],
  [
    whole(
      'who (?:was|were) (?:batting|in|at the crease|in the middle|there) (?:when|as) (?:the )?(?:(?:TEAM) )?(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last) wicket (?:fell|went(?: down)?)(?: for (?:TEAM))?',
    ),
    (m, s, balls) => {
      const n = /last/i.test(m[1])
        ? 0
        : Number(/^\d/.exec(m[1])?.[0] ?? ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'].indexOf(m[1].toLowerCase()) + 1);
      const named = s.teams.find((t) => m[0].includes(t));
      const fell = s.innings
        .filter((i) => !named || i.battingTeam === named)
        .flatMap((i) => balls.filter((b) => b.innings === i.innings && b.wicket).slice(n - 1, n || undefined));
      return [
        fell.length
          ? `${fell.map((b) => `${b.batter} and ${b.nonStriker} were batting for ${b.battingTeam}: ${b.dismissed ?? b.batter} was out at ${ballNumber(b)}`).join('; ')}.`
          : "That wicket hasn't fallen yet in this match.",
        fell,
      ];
    },
  ],
  // ---- landmarks and strike rates ----
  [
    whole(
      '(?:(?:is|are) (?:any(?:one|body| batters?| batsm[ae]n| players?)|there any(?:one|body)|someone) (?:close to|near|nearing|approaching)|(?:who|which (?:batter|batsman|player)) is (?:the )?(?:closest|nearest) to) (?:a |an |his |their )?(?:fifty|50|half[- ]?century)',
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
    `${i.runRate !== need && higher === wantsHigher ? 'Yes' : 'No'}: ${i.battingTeam} are scoring at ${i.runRate} an over and need ${neededRate(need)}.`,
    balls.filter((b) => b.innings === i.innings),
  ];
}

/** Answers from the data what no word of the parser stands for. `players`: those the question names. */
export function rarer(question: string, s: MatchState, balls: Ball[], players: string[]): Found | null {
  if (!s.innings.some((i) => i.legalBalls || i.runs)) return null;
  let q = question
    .replace(/\s+/g, ' ')
    .replace(/\bthe (\d{1,2})(?:st|nd|rd|th) over\b/gi, 'over $1')
    .trim();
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
