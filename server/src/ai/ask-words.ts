/** The vocabulary of "Ask the match": which words mean the same thing, in English and Hinglish. (Hindi script: ask-hindi.ts.) */

export const list = (s: string) => s.trim().split(/\s+/);

/** Words that carry no meaning for picking an answer. */
export const STOP = new Set(
  list(`
  what whats which who whos whom whose how many much is are was were be been being do does did has have had having can could would
  you u please pls plz tell me us give show let know about the a an of in on at to for from by with and or so far till until yet now right
  currently current present presently moment today tonight this that these those there theres here it its he him she his her they their them all any anyone anybody everyone get gets got getting just
  also still already s ve re d ll i we our match game number count amount individual ever some up ok hey hi hello krikbuzz name list
  worth times go goes went off came come comes coming during within inside among as when where why yes then while really exactly actually quite very against versus
  ne ka ki ke ko hai hain tha thi the ho kitne kitna kitni kisne kisko kiska kiski kiske kaun kon kya kaunsa kaunse kaunsi konsa konse konsi rn abhi tak mein me aur ya se sabse kaise kab kahan
  khel khela khele kar karo karta kiya kia kiye raha rahi rahe gaya gaye gayi aaya aaye aayi aya hi bhi toh to is us kaisa kaisi iss uss wala wale wali batao bata bataye do de dijiye yaar bhai mate buddy dude yo hows bruh bro folks guys diya diye di`),
);

export const SYN: Record<string, string> = {};
const syn = (to: string, words: string) => {
  for (const w of list(words)) SYN[w] = to;
};
syn('batter', 'batter batters batsman batsmen batswoman ballebaaz ballebaz');
syn('bowler', 'bowler bowlers gendbaaz gendbaz');
syn('player', 'player players khiladi');
syn('team', 'team teams side sides');
syn('wicket', 'wicket wickets wkt wkts');
syn('run', 'run runs');
syn(
  'score',
  'score scored scores scoring tally made make makes scoreline scorecard scoreboard posted contribute contributed reach reached reaches set banaye banaya bane bana bani',
);
syn('scorer', 'scorer scorers scorrer');
syn('hit', 'hit hits hitting smashed smashes struck smash launched maare maara mare mara lage laga lagi lagaye lagaya lagaaye jade');
syn('six', 'six sixes 6s sixers sixer chakka chakke chhakka chhakke');
syn('four', 'four fours 4s chauka chauke choka chouka chouke');
syn('boundary', 'boundary boundaries');
syn('single', 'single singles');
syn('two', 'twos doubles');
syn('three', 'threes');
syn('over', 'over overs');
syn('ball', 'ball balls delivery deliveries gend gende');
syn('dot', 'dot dots');
syn('maiden', 'maiden maidens');
syn('MOST', 'most highest max maximum biggest largest top leading greatest zyada jyada');
syn('BEST', 'best finest');
syn('notout', 'notout');
syn('LEAST', 'least lowest fewest minimum min smallest cheapest tightest quietest kam sasta');
syn('WORST', 'worst poorest');
syn('EXPENSIVE', 'expensive costliest priciest mehnga mehenga');
syn('ECONOMICAL', 'economical miserly');
syn('econ', 'economy econ economies');
syn('rate', 'rate rates');
syn('strike', 'strike striker');
syn('nonstriker', 'nonstriker');
syn('take', 'taker takers take takes taken took taking picked claimed claim liye liya');
syn('lose', 'lose lost loses losing fallen fell fall falls down gir gire gira giri');
syn('concede', 'concede conceded conceding gave given leaked leak lutaye lutaaye');
syn('bowl', 'bowl bowled bowling bowls');
syn('bat', 'bat batted batting bats knock');
syn('field', 'field fielding fields');
syn('out', 'out dismissed dismiss dismisses dismissal dismissals removed remove removes');
syn('runout', 'runout');
syn('stumped', 'stumped stump stumps stumping stumpings');
syn('lbw', 'lbw lbws');
syn('face', 'face faced facing kheli khelin');
syn('need', 'need needs needed require required requires equation chahiye chaahiye');
syn('chase', 'chase chasing chased');
syn('win', 'win');
syn('ahead', 'ahead winning jeet');
syn('won', 'won winner winners wins victory jeeta jeeti jeete');
syn('NOT', 'not no never without');
syn('AFTER', 'after end');
syn('target', 'target');
syn('result', 'result outcome');
syn('left', 'left remaining remain remains bacha bachi bache baki baaki');
syn('extra', 'extra extras');
syn('wide', 'wide wides');
syn('noball', 'noball noballs');
syn('bye', 'bye byes');
syn('legbye', 'legbye legbyes');
syn('stand', 'partnership partnerships stand saajhedari');
syn('partner', 'partner partners');
syn('catch', 'catch catches caught');
syn(
  'summary',
  'fare fared fares gone summary summarise summarize update doing performing perform performed performance figures stats statistics status happening happened happen situation going looking overview card details spell hua hui hue haal hal',
);
syn('first', 'first 1st opening pehla pehle pehli');
syn('last', 'last latest recent previous final pichla pichle pichli aakhri akhri');
syn('play', 'play plays playing played contesting');
syn('innings', 'innings inning');
syn('crease', 'crease middle');
syn('fifty', 'fifty fifties 50s');
syn('century', 'century centuries hundred ton 100s');
syn('duck', 'duck ducks');
syn('inarow', 'inarow');
syn('start', 'start started starts begin began begun');
syn('used', 'used');
syn('player', 'fielder fielders');
syn('share', 'percentage percentages percent proportion fraction share contribution contributions');
syn('kinds', 'type types kind kinds mode modes ways breakdown method methods');
syn('since', 'since');
syn('gap', 'behind difference trailing trail trails deficit gap lead leads');
syn('margin', 'margin margins');
for (const w of list(
  'powerplay deathovers middleovers halfway firsthalf secondhalf freehit ranruns perwicket bowlcard batcard nobound faster samestage drystreak dotstreak offbat camein hattrick order aggregate',
))
  SYN[w] = w;
for (const w of list(
  'yettobat wicketless nextin openbowl opener batfirst batsecond eachover fow playfor squad projected matchover format bestplayer',
))
  SYN[w] = w;

/** Set phrases, read as one word before anything else: "wickets in hand" is "wickets left". */
const ph = (from: string, to: string): [RegExp, string] => [
  new RegExp(`(?<![\\p{L}\\p{N}'])(?:${from})(?![\\p{L}\\p{N}'])`, 'giu'),
  ` ${to} `,
];
export const PHRASES: [RegExp, string][] = [
  ph('describe', 'tell me about'),
  ph('kitn[ea] (?:runs? )?(?:pe|par|pr)(?: (?:khel|bat|batting)(?: kar)? raha)?', 'kitne run'),
  ph('what does the score ?(?:board|card) say|(?:what is on |read (?:me )?)the score ?board', 'score'),
  ph(
    'how long (?:has|did|was|have) (\\p{L}+(?: \\p{L}+)?) (?:been )?(?:batting|batted|bat|at the crease|at the wicket|out there)(?: for)?',
    'how many balls did $1 face',
  ),
  // the longest wait for a boundary, and dot balls one after the other
  ph(
    '(?:the )?(?:(?:longest|biggest|most) (?:run|spell|stretch|streak|sequence|period|wait|gap|time)s?|(?:most|(?:the )?maximum(?: number of)?|how many) (?:consecutive |successive )?(?:balls|deliveries)(?: in a row| on the trot)?)(?: of (?:balls|deliveries|play))?(?: (?:bowled|played))? (?:between (?:two |the )?(?:boundaries|fours and sixes)|(?:without|with no) (?:a |any )?(?:boundary|boundaries|fours? or (?:a )?six(?:es)?))',
    'drystreak',
  ),
  ph(
    '(?:the )?(?:longest|biggest) (?:run|spell|stretch|streak|sequence|period)s? of (?:consecutive )?dots?(?: balls?)?|(?:the )?most (?:consecutive|successive) dots?(?: balls?)?|(?:the )?most dots?(?: balls?)? (?:in a row|on the trot|one after (?:the other|another))',
    'dotstreak',
  ),
  ph(
    '(?:took|take|takes|held|has) (?:the |a )?catch (?:of|to (?:dismiss|remove)|that (?:got|dismissed|removed)) (\\p{L}+(?: \\p{Lu}\\p{L}+)?)',
    'caught $1',
  ),
  ph(
    '(?:dismissed|removed|got out|got rid of) the most (?:batters|batsmen|players|people)|(?:has|with) the most (?:dismissals|scalps)',
    'took the most wickets',
  ),
  ph('(?:at )?(?:the )?(?:other|non[- ]?striker) end', 'nonstriker'),
  ph('compare (?:the )?(?:two |both )?(?:teams|sides|innings) (?=after|at)', 'score '),
  ph(
    '(?:runs? )?(?:did |were |have |has |came from |from |in )?(?:the )?extras (?:add|bring|contribute|come to|give)(?:ed|ten|s)?(?: to (?:the )?(?:score|total))?',
    'extras',
  ),
  ph('runs? (?:came |were |are )?(?:from|in|off|through|by) (?:the )?extras', 'extras'),
  ph(
    '(?:get|got|gets|gotten|dismiss|dismissed) (?:anyone|anybody|someone|somebody|any batters?|any batsm[ae]n)(?: out)?',
    'take any wickets',
  ),
  ph('how many runs short', 'how many runs need'),
  ph('(?:is|was) it (?:true|correct|right)(?: that)?', 'did'),
  ph('(?:cost|costing|costed) the most(?: runs?)?', 'most expensive'),
  ph(
    "who(?:s|'s| is| has| was) (?:been |got |getting |being )?(?:smashed|hammered|smacked|thrashed|belted|carted) (?:around )?the most",
    'who is the most expensive bowler',
  ),
  ph('(wickets?) (.{0,40}?)in hand', '$1 $2 left'),
  // everyday ways of saying things the parser knows by another name
  ph(
    '(?:how )?(?:(?:is|was) )?(?:(?:this|it|the|that) )?(?:(?:match|game|contest|chase|it|this) )?(?:is |was |been |looking |getting )?(?:an? )?(?:(?:still|really|very|quite|so|pretty|too|fairly) )*(?:close|tight|even|equal|one[- ]sided|balanced|(?:evenly|finely) (?:poised|matched|balanced)|in the balance|neck and neck|nail[- ]?biter|(?:anyone|anybody|anyones)(?= +(?:match|game)))(?: to call)?(?: +(?:match|game|contest|chase|affair|encounter|finish|one))?(?= *(?:\\?|\\.|!|$|so far|now|right now|at the moment|here))',
    'who ahead',
  ),
  ph(
    'how (?:close|tight|even|balanced|one[- ]sided) (?:is|was) (?:(?:the|this|it|that) ?)?(?:match|game|contest|chase)?(?= *(?:\\?|\\.|!|$|so far|now|right now))',
    'who ahead',
  ),
  ph(
    '(?<=\\b(?:which|what) (?:team|side) (?:is|was|does|do|are) \\p{L}+(?: \\p{L}+)? )(?:from|in|on|of|with|belong to|part of|for)(?= *(?:\\?|$))',
    'playfor',
  ),
  ph('(?:most recently|just)(?= *(?:\\?|$))|(?<=\\b(?:out|dismissed|bowled|caught|wicket) )most recent(?:ly)?', 'last'),
  ph('who (?:has |have )?just (?:got|get|been|gotten|went|is) (?:out|dismissed)', 'last batter out'),
  ph('kaun (?:kaun )?(?:out|aaut|aout) (?:hua|hue|huye|ho gaya|ho gaye|ho gye)(?: hai| hain)?', 'who out'),
  ph(
    '(?:who|which (?:batters?|batsm[ae]n|players?)) (?:all )?(?:(?:has|have|had) )?(?:got|gotten|was|were|been|get) bowled(?: out)?',
    'who out bowled',
  ),
  ph(
    'how (?:did|have|were) (?:they|the (?:batters|batsmen|wickets|players)|everyone|everybody|all of them) (?:all )?(?:(?:get|got|gotten|been) (?:out|dismissed)|out|dismissed|taken|fall|fallen|lost|come|came)',
    'kinds out',
  ),
  ph('(?:was|were|been|got|get) (\\p{L}+(?: \\p{L}+)?) (?:hit|smashed|taken) for', '$1 concede'),
  ph('caught behind', 'caughtbehind'),
  ph('(?:quickest|fastest) scorer|scor(?:ed|ing) (?:the )?(?:quickest|fastest)(?= *\\??$| (?:for|from|in|among) )', 'highest strike rate'),
  ph('slowest scorer|scor(?:ed|ing) (?:the )?slowest', 'lowest strike rate'),
  ph('bowlers? (?:(?:has|have|is|was|are) )?(?:been )?(?:the )?(?:tightest|cheapest)', 'best economy bowler'),
  ph('at(?= \\d{1,2} overs)', 'after'),
  ph('most productive|highest[- ]scoring', 'most runs'),
  ph('least productive|lowest[- ]scoring', 'fewest runs'),
  ph('second[- ](?:highest|top|best|biggest) (?:scorer|score|run[- ]scorer|innings)', 'top 2 batters'),
  ph('(?:of|in|during) (?:the|their) (?:run[- ]?)?chase', 'innings 2'),
  ph(
    'on (?:track|course)(?! (?:for|to))|(?:keeping|kept) (?:up )?(?:with|to) the (?:required )?rate|(?:behind|ahead of) the (?:required |asking )?(?:run[- ]?)?rate',
    'gap need rate',
  ),
  ph(
    '(?:required|asking|needed) (?:run[- ]?)?rate (?:compared (?:to|with)|against|versus|vs) (?:the |their )?(?:current )?(?:run[- ]?)?rate',
    'gap need rate',
  ),
  ph('runs? (?:were |are )?not (?:scored |made )?off the bat', 'extras'),
  ph('off (?:the|their) bat', 'offbat'),
  ph('how long(?= did .{1,30} take to)', 'how many balls'),
  ph('(?<=\\bwhen \\p{L}+(?: \\p{L}+)? )(?:came|walked|went) (?:in|out)(?: to bat)?', 'camein'),
  ph('(?:who )?(?:replaced|came in (?:after|for)|took the place of)', 'who camein after'),
  ph('hat[- ]?tricks?', 'hattrick'),
  ph('five[- ]?fors?|fifers?|(?<!\\.)5[- ]?fors?', 'at least 5 wickets'),
  ph('(\\w+)[- ]wicket hauls?', 'at least $1 wickets'),
  ph('batting (?:order|line-?up)|order (?=.*\\bbat)|(?<=\\bwhat )order', 'order'),
  ph(
    'combined (?:score|total|runs)|aggregate(?: score| runs)?|runs (?:scored )?(?:by |from )?both teams(?: combined| together| in total)?',
    'aggregate',
  ),
  ph(
    '(?:broke|ended|broken|breaking|ending) the (?:opening|first)(?:[- ]wicket)? (?:partnership|stand)|struck first',
    'took the first wicket',
  ),
  ph('(?:broke|ended) the (\\w+)(?:[- ]wicket)? (?:partnership|stand)', 'took the $1 wicket'),
  ph('(?:openers?|opening pair) (?:add|added|put on|make|made)|(?:runs? )?(?:added|put on) by the openers', 'first partnership runs'),
  ph('(?:first|1st) pair', 'first partnership'),
  ph('last pair', 'last partnership'),
  ph('(?:go(?:es|ne)?|went) (?:down )?to the (?:last|final) (?:over|ball)', 'wasclose'),
  ph('(?:everyone|everybody|everyone else|all)(?: the (?:players|people))? who (?:has |have )?bowled', 'bowlers used'),
  ph('list (?:of )?(?:all )?(?:the )?wickets', 'fow'),
  ph("(?:out )?at the (?:wicket|crease)|(?<=\\bwho(?:'s| is| are|) (?:still )?)(?:out )?in the middle", 'batting'), // a place, not a wicket
  ph('(?:at|when|after) (?:the )?(?:fall of )?(?:the )?wicket of (\\p{L}+(?: \\p{L}+)?)', 'when $1 out'),
  // "the score at the fall of Desai's wicket" (the 's has gone by now)
  ph(
    '(?<=\\bscore )(?:at|when|after) (?:the )?(?:fall of )?(?!(?:the|that|this|an?|each|every|any|all|his|her|their|no|one|two|three|four|five|six|seven|eight|nine|ten|\\d+\\p{L}*|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|next|final|opening|losing|taking)\\b)(\\p{L}+(?: (?!took|takes?|got|gets?|had|has|lost|loses)\\p{L}+)?) wicket(?: fell| went)?',
    'when $1 out',
  ),
  // the score at every wicket, however it is put
  ph(
    '(?:(?:the |their )?(?:scores?|totals?|runs) )?(?:at|when|as|whenever|after) (?:the )?(?:fall of )?(?:each|every)(?: of the)? wickets?(?: (?:fell|falls?|went|was lost|had fallen)(?: down)?)?',
    'fow',
  ),
  ph('(?:(?:the |their )?(?:scores?|totals?) )?(?:each|every) time (?:a |the )?wickets? (?:fell|falls?|went|was lost)(?: down)?', 'fow'),
  ph(
    '(?:(?:at )?(?:what|which) (?:scores?|totals?)|when) (?:did|was|were|have|has) (?:(?:each|every)(?: of the)? wicket|(?:the |all (?:the |of the )?)wickets) (?:fall|fell|lost|taken|go|fallen)(?: down)?',
    'fow',
  ),
  ph(
    '(?:the )?(?:scores?|totals?) (?:at|when) (?:the )?(?:fall of )?(?:the|that|a) wicket(?! of)(?: (?:fell|went|was lost)(?: down)?)?',
    'fow',
  ),
  ph(
    '(?:the )?(?:scores?|totals?) (?:at which|when) (?:the )?wickets (?:fell|fall|were lost)|wickets (?:fell|fall|were lost) at (?:what|which) (?:scores?|totals?)',
    'fow',
  ),
  ph('(balls?|overs?|wickets?|runs?) to go', '$1 left'),
  ph("who(?: has| have|'s got) the ball", 'who is bowling'),
  ph('play(?:ed|ing)? out', 'played'),
  // how to answer, not what is asked
  ph(
    '(?:very |real(?:ly)? )?(?:quick|short|brief|fast|simple|little|small|detailed|proper|full|complete)(?= (?:(?:match|score|live|innings) )?(?:summary|score|scores|update|overview|report|status|look|info|word|details?)\\b)',
    ' ',
  ),
  ph(
    '(?:very |real(?:ly)? )?(?:quickly|briefly|quick)(?= *(?:\\?|\\.|!|$))|in (?:short|brief)|in (?:a few|one|two|\\d) (?:words?|lines?|sentences?)',
    ' ',
  ),
  ph('state of play|the story so far', 'summary'),
  ph('hit to the boundary', 'hit boundaries'),
  ph('clean bowled', 'batter out bowled'),
  ph('(\\p{L}+|\\d+(?:st|nd|rd|th)) (?:man|person|guy) (?:to be |to get )?out', '$1 batter out'),
  ph('(?:gave|gives?|given|giving) away', 'conceded'),
  ph('(?:cheapest|tightest) bowler', 'best economy bowler'),
  ph('how long (?:has it been |is it |ago )?since', 'how many balls since'),
  ph('how long ago (?:was|did) (?:the )?last (wicket|boundary|six|four)(?: fall| hit)?', 'how many balls since the last $1'),
  ph(
    '(?:at|by) (?:this|the same|that) (?:stage|point)(?: (?:of|in) (?:the|their|its) (?:innings|match|game|chase))?|same stage',
    'samestage',
  ),
  ph('how many (?:different )?(?:people|players|men) (?:have |has )?bowled', 'how many bowlers used'),
  ph('different(?= bowlers?| batters?| batsm[ae]n)', ' '),
  ph('(?:who|which player) (?:has |have )?(?:performed|played|done) (?:the )?best', 'who bestplayer'),
  ph('best fielder', 'most catches fielder'),
  ph('single (?:figures|digits)', 'less than 10'),
  ph('in (?:one|a single)(?= over)', 'in an'),
  // parts of an innings, and shares of a total
  ph('first half', 'firsthalf'),
  ph('second half', 'secondhalf'),
  ph('power[- ]?plays?', 'powerplay'),
  ph('(?:death|slog|closing|final) overs', 'deathovers'),
  ph('middle overs', 'middleovers'),
  ph('(?:at |by )?(?:the )?half[- ]?way(?: (?:stage|point|mark))?(?: of (?:the |their )?innings)?', 'halfway'),
  ph('%|per cent', ' percent'),
  ph('free[- ]?hits?', 'freehit'),
  ph('(?:runs? )?(?:(?:were|was|been) )?(?:run|ran|taken|scored) between (?:the )?wickets', 'ranruns'),
  ph('(?:average )?(?:runs?|score) per wicket|average (?:partnership|stand)', 'perwicket'),
  ph('legal(?= (?:balls?|deliver))', ' '),
  ph('(?:each|every|either|both)(?: of the)? (teams?|sides?)', '$1'),
  ph('(\\w+)-wicket', '$1 wicket'),
  ph('(?:reach(?:ed)?|got (?:in)?to|made|scored?|hit|in|into) double (?:figures|digits)|double (?:figures|digits)', 'score at least 10'),
  ph('best (?:bowling|bowler) (?:figures|stats|analysis)', 'best bowler'),
  ph('longest (over|partnership|stand)', 'most balls $1'),
  ph('longest (?:innings|knock)', 'most balls faced'),
  ph('(?:full |complete |whole )(?:score ?card|card)', 'batcard bowlcard'),
  ph(
    'batting (?:card|score ?card|figures|stats)|(?:each|every|all)(?: the| of the)? (?:batters?|batsm[ae]n)(?! (?:who|that|to)\\b)',
    'batcard',
  ),
  ph(
    '(?:bowling (?:card|score ?card|figures|stats|analysis)|bowlers? figures)(?: (?:of|for|from) (?:each|every|all)(?: the| of the)? bowlers?)?|(?:each|every|all)(?: the| of the)? bowlers?',
    'bowlcard',
  ),
  ph(
    "(?:has|have|had|did|does)(?:n't| not) (?:yet )?(?:score[ds]?|scoring)(?: (?:a |any |even a )?(?:single )?runs?)?(?= *(?:\\?|$| in | for | yet))|(?:failed|fails) to score",
    'duck',
  ),
  ph(
    "(?:has|have|had|did|does)(?:n't| not) (?:yet )?(?:hit|hitting|scored|score|made|make) (?:a |any |even a )?(?:single )?(?:boundary|boundaries)",
    'nobound',
  ),
  ph(
    '(?<=\\bovers? (?:that )?(?:had|has|have|with|saw|brought) (?:more than |at least )?)two(?= (?:wickets?|sixe?s|fours?|wides?|no-?balls?|boundar))',
    '2',
  ),
  ph(
    '(?<=\\bovers? (?:that )?(?:had|has|have|with|saw|brought) (?:more than |at least )?)three(?= (?:wickets?|sixe?s|fours?|wides?|no-?balls?|boundar))',
    '3',
  ),
  ph(
    '(?<=\\bovers? (?:that )?(?:had|has|have|with|saw|brought) (?:more than |at least )?)one(?= (?:wickets?|sixe?s|fours?|wides?|no-?balls?|boundar))',
    '1',
  ),
  ph(
    '(?:back[- ]to[- ]back|consecutive|successive) (sixe?s?|fours?|boundar(?:y|ies)|wickets?)|(sixe?s?|fours?|boundar(?:y|ies)|wickets?) (?:in a row|back[- ]to[- ]back|in (?:consecutive|successive) (?:balls|deliveries)|(?:off|on|from) (?:consecutive|successive) (?:balls|deliveries))',
    '$1$2 inarow',
  ),
  ph('(?:no|without (?:a|any)|not have (?:a|any)|(?:had|has|have) no) (?:boundary|boundaries|four or six)', 'nobound'),
  ph('(?:scoreless|run-?less) overs?', 'maiden over'),
  ph(
    'scor(?:ed|ing|es) (?:the )?(?:faster|quicker|quickest|fastest)|(?:higher|better|faster|quicker) (?:run[- ]?rate|scoring rate)|faster scoring',
    'faster',
  ),
  ph('how long (?:did|has|was) (.{0,40}?(?:partnership|stand)) (?:last(?:ed)?|going)', '$1 ball'),
  ph('(?:lead|ahead) by', 'ahead'),
  ph('no[- ]?balls?', 'noball'),
  ph('leg[- ]?byes?', 'legbye'),
  ph('non[- ]?strikers?', 'nonstriker'),
  ph('half[- ]?(?:centur(?:y|ies)|tons?)', 'fifty'),
  ph('run[- ]outs?|ran out|runs out', 'runout'),
  ph('run (\\p{Lu}\\p{L}+(?: \\p{Lu}\\p{L}+)?) out', '$1 runout'),
  ph('right now|as of now|at the moment|at present|as it stands', 'now'),
  ph('(?:v|vs|versus)\\.?', 'against'),
  ph('head[- ]to[- ]head|match-?up|duel', 'against'),
  ph("(?:has|have|had)(?:n't| not) (?:yet )?batted|(?:yet|still|left) to (?:bat|come(?: in)?)|(?:did|does|do)(?:n't| not) bat", 'yettobat'),
  ph(
    "(?:has|have|had)(?:n't| not) (?:yet )?(?:taken|got|picked up) (?:a |any )?wickets?|wicket-?less|without (?:a |any )?wickets?",
    'wicketless',
  ),
  ph('(?:required|asking|needed|require) (?:run[- ]?)?rate|rrr|run[- ]?rate (?:required|needed)', 'need rate'),
  ph('(?:current )?run[- ]?rate|crr', 'run rate'),
  ph('wickets? (?:left |remaining )?in hand', 'wickets left'),
  ph('sabse (?:tez|tezi se)', 'highest strike rate'),
  ph('sabse (?:acch?a|ach+a|acch?e|acch?i|badhiya|behtareen)', 'best'),
  // "kitne run diye" is runs given away, not made
  ph('runs? (?:de )?(?:diye|diya|lutaa?ye|kharch kiye)', 'run concede'),
  ph('jeet(?:ne)? ke (?:liye|lie)', 'win'),
  ph('pick of the (?:bowlers|bowling|attack)', 'best bowler'),
  ph('pick of the (?:batters|batsmen|batting)', 'best batter'),
  ph('(?:get|got|gets|getting|been|be|went) out', 'out'),
  ph('(?:last|latest) (?:man|one|person) out', 'last batter out'),
  ph('(?:having|had|has had|have|enjoying) an? (?:\\w+ )?(?:day|game|match|time|innings|outing|evening|night)', 'performance'),
  ph('with (?:the )?ball', 'bowling'),
  ph('with (?:the )?bat', 'batting'),
  ph('run[- ]?(?:getter|scorer|maker)s?', 'scorer'),
  ph('wicket[- ]?takers?', 'wicket taker'),
  ph('six[- ]?hitters?', 'six hit'),
  ph('(?:leaking|bleeding|leaked|shipping|going for|giving away) (?:a lot of |lots of |too many |so many |many )?runs', 'expensive bowler'),
  ph('(?:gone|went|goes|go|going) for|(?:was|were|been|being|got|get|getting) (?:hit|smashed|taken|hammered|struck) for', 'concede'),
  ph(
    '(?:on top|in front|in the lead|in control|in command|leading)(?= *(?:\\?|$|now\\b|here\\b|in (?:the|this) (?:match|game)|(?:the|this) (?:match|game)))',
    'ahead',
  ),
  ph(
    '(?:bats?|batting|coming|comes|come|goes|go|walks?|due) (?:in |out |to bat )?next|next (?:man |one |batter |batsman |player )?(?:in|up|to bat|to come(?: in)?|batter|batsman)|(?<=^who(?: is)? )next(?= *\\??$)',
    'nextin',
  ),
  ph('open(?:ed|s|ing)? (?:the )?bowling|opening bowlers?|(?:took|take|takes|had|with) the new ball', 'openbowl'),
  ph('opening (?:stand|partnership)', 'first partnership'),
  ph('open(?:ed|s|ing)? (?:the )?(?:batting|innings)|opening (?:pair|batters?|batsm[ae]n|partners|duo)|openers?|opened(?= for)', 'opener'),
  ph('(?:bat(?:ted|s|ting)?) first', 'batfirst'),
  ph('(?:bat(?:ted|s|ting)?) second|(?:bowl(?:ed|s|ing)?|field(?:ed|s|ing)?) first', 'batsecond'),
  ph('average (?:score|runs?) (?:per|an|each|every) over|runs an over', 'run rate'),
  ph('give(?: away)?(?= *\\??$| in | off )', 'concede'),
  ph('how (?:good|well)', 'summary'),
  ph('(?:in |from |for )?(?:each|every) over|(?:per|by) over|over[- ]by[- ]over|all (?:the )?overs', 'eachover'),
  ph('fall of (?:(?:the|each|every|all)(?: of)?(?: the)? )?wickets?|fow', 'fow'),
  ph('(?:plays?|played|playing|turns? out) for', 'playfor'),
  ph('playing (?:xi|eleven|11)|line-?ups?|squads?|team ?sheet', 'squad'),
  ph(
    '(?:projected|expected|likely) (?:final )?(?:score|total)|on course (?:for|to)|what (?:will|would|could|might) (?:be )?(?:the |their |\\p{L}+ )?(?:final |total )*(?:score|total)(?: be| end up| finish)?(?: at (?:this|the current) (?:run )?rate)?|(?:final )?(?:score|total) at (?:this|the current) (?:run )?rate',
    'projected',
  ),
  ph('(?:make it|get there|pull (?:it|this) off|do it|get over the line|chase (?:it|this|that) down)', 'win'),
  ph('(?:add(?:ed)?|put on|put together)(?: together)?(?= *\\??$)', 'stand'),
  ph('(?:match|game|things|we|they|it) stands?', 'situation'),
  ph('how (?:far|close|near)', 'need'),
  ph('how (?:many|much) more', 'need'),
  ph('(?:man|player) of the (?:match|game)|mvp|(?:best|star|top|standout|stand-out) (?:player|performer)s?', 'bestplayer'),
  ph(
    'what (?:did|have) (?:i|we) miss(?:ed)?|(?:catch|bring|fill|get) me (?:up|in)(?: to speed)?|(?:quick )?(?:re-?cap|rundown|run-down|low-?down|sum(?:med)? (?:it )?up|highlights?|brief)|tell me about|talk me through|walk me through',
    'summary',
  ),
  ph(
    '(?:is|has|was) (?:the |this )?(?:match|game|it|play) (?:\\w+ )?(?:over|finished|done|ended|complete(?:d)?|still (?:on|going|live))|(?:match|game) (?:over|finished|ended|khatam)|did (?:the |this )?(?:match|game) (?:finish|end)',
    'matchover',
  ),
  ph(
    'how long (?:is|are|will|does) (?:the |this |an? )?(?:match|game|innings)(?: last)?|(?:how many )?overs (?:is|are in|in|does) (?:the |this |an? |each |one )?(?:match|game|innings|side)(?: have)?|(?:how many )?overs (?:per|a|each) (?:side|team|innings)|is (?:this|it) an? (?:t20|odi|test|t10|one[- ]day)(?: match| game)?|what (?:format|(?:kind|type) of (?:match|game))(?: is (?:this|it))?',
    'format',
  ),
  ph('(?:two|both)(?: the)? (teams|sides)', '$1'),
  ph('who(?: is)? in(?= *\\??$)', 'who batting'),
  ph('how (?:fast|quick|quickly)(?= (?:is|has|was|did|are) .*\\b(?:scor|bat|make|made))', 'strike rate'),
  ph('finish(?:ed)? on|end(?:ed)? (?:up )?(?:on|with)|put on(?= the board)|post', 'score'),
  ph('on the board', ' '),
];

/** Cricket and everyday words that are clearly not people, so a capital letter doesn't make them a name. */
export const NOT_NAMES = new Set(
  list(`
  drs review umpire keeper wicketkeeper captain fielder fielders slip gully cover point edge pitch crowd stadium toss weather t20 odi test man men guy person people
  super death middle early late good bad better more less than average half full whole each every per both other another same different total will should position
  before next if between worse best better
  second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th one two three five seven eight nine ten
  monday tuesday wednesday thursday friday saturday sunday january december ai question answer explain describe compare think
  asking maximum recap leaking dangerous impressive`),
);

/** Words that change the question into one the code can't answer: refused, never rephrased away. */
const CHANGERS = new Set(
  list(
    'except excluding apart besides aside only until without average half more less than every each other both another different same better worse compare before next if between death middle early late second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th not',
  ),
);
/** Matters of taste, or things a ball record can't show. */
const OPINION = new Set(
  list(
    'stylish beautiful elegant handsome nervous confident tired scared angry happy lucky unlucky favourite favorite exciting boring overrated underrated technique action style aggressive clever deserve deserves deserved should fair unfair tactics strategy captaincy',
  ),
);
/** "nicest", "bravest": the most of something we don't know. (Known ones, like "best", never get here.) */
export const isOpinion = (w: string) => OPINION.has(w);
export const changesMeaning = (w: string) => CHANGERS.has(w) || OPINION.has(w) || /n't$/.test(w) || /[a-z]{2,}(i?est)$/.test(w);
/** ...except where the question compares two players or the two teams, which the code does itself. */
export const COMPARING = new Set(list('more better higher fewer less than between compare'));

/** Real cricketers and teams fans may ask about; none of them is in this match. */
export const FAMOUS = new Set(
  list(`virat kohli rohit sharma dhoni bumrah jadeja gill pandya hardik siraj shami ashwin chahal kuldeep samson suryakumar yadav sachin tendulkar sehwag gavaskar dravid ganguly laxman yuvraj raina zaheer
  warner maxwell cummins starc hazlewood zampa stoinis buttler stokes bairstow babar azam rizwan shaheen afridi williamson boult southee rabada klaasen narine pollard gayle malinga jayasuriya sangakkara ponting warne mcgrath akram
  rcb csk kkr srh gujarat rajasthan punjab bangalore bengaluru hyderabad kolkata delhi lucknow india pakistan australia england`),
);
