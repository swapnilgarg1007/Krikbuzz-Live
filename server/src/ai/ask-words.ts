/** The vocabulary of "Ask the match": which words mean the same thing, in English, Hinglish and Hindi. */

export const list = (s: string) => s.trim().split(/\s+/);

/** Words that carry no meaning for picking an answer. */
export const STOP = new Set(list(`
  what whats which who whos whom whose how many much is are was were be been being do does did has have had having can could would
  you u please pls plz tell me us give show let know about the a an of in on at to for from by with and or so far till until yet now right
  currently current present presently moment today tonight this that these those there theres here it its he him she his her they their them all any anyone anybody everyone get gets got getting just
  also still already s ve re d ll i we our match game number count amount individual ever some up ok hey hi hello krikbuzz name list
  off came come comes coming during within inside among as when where why yes then while really exactly actually quite very against versus
  ne ka ki ke ko hai hain tha thi the ho kitne kitna kitni kisne kisko kiska kiski kiske kaun kon kya kaunsa kaunse kaunsi abhi tak mein me aur ya se sabse kaise kab kahan
  khel khela khele kar karo karta kiya kia kiye raha rahi rahe gaya gaye gayi aaya aaye aayi aya hi bhi toh to is us iss uss wala wale wali batao bata bataye do de dijiye yaar bhai diya diye di
  а है हैं था थी थे ने का के की को में से पर और या क्या कौन कौनसा किसने किसको किसका कितना कितने कितनी अभी तक सबसे कैसे कब कहाँ कहां कर रहा रही रहे गया गए गई आए आया आई बताओ बताइए हो ये यह वो वह`));

export const SYN: Record<string, string> = {};
const syn = (to: string, words: string) => { for (const w of list(words)) SYN[w] = to; };
syn('batter', 'batter batters batsman batsmen batswoman ballebaaz ballebaz बल्लेबाज बल्लेबाज़');
syn('bowler', 'bowler bowlers gendbaaz gendbaz गेंदबाज गेंदबाज़');
syn('player', 'player players khiladi खिलाड़ी');
syn('team', 'team teams side sides टीम');
syn('wicket', 'wicket wickets wkt wkts विकेट');
syn('run', 'run runs रन');
syn('score', 'score scored scores scoring tally made make makes scorecard scoreboard posted contribute contributed banaye banaya bane bana bani स्कोर बनाए बनाये बने');
syn('scorer', 'scorer scorers scorrer');
syn('hit', 'hit hits hitting smashed smashes struck smash launched maare maara mare mara मारे मारा');
syn('six', 'six sixes 6s sixers sixer chakka chakke chhakka chhakke छक्का छक्के');
syn('four', 'four fours 4s chauka chauke choka chouka chouke चौका चौके');
syn('boundary', 'boundary boundaries');
syn('single', 'single singles');
syn('two', 'twos doubles');
syn('three', 'threes');
syn('over', 'over overs ओवर');
syn('ball', 'ball balls delivery deliveries gend gende गेंद गेंदें बॉल');
syn('dot', 'dot dots');
syn('maiden', 'maiden maidens');
syn('MOST', 'most highest max maximum biggest largest top leading greatest zyada jyada ज्यादा ज़्यादा');
syn('BEST', 'best finest');
syn('LEAST', 'least lowest fewest minimum min smallest cheapest tightest kam sasta कम');
syn('WORST', 'worst poorest');
syn('EXPENSIVE', 'expensive costliest priciest mehnga mehenga');
syn('ECONOMICAL', 'economical miserly');
syn('econ', 'economy econ economies');
syn('rate', 'rate rates');
syn('strike', 'strike striker');
syn('nonstriker', 'nonstriker');
syn('take', 'taker takers take takes taken took taking picked claimed claim liye liya लिए');
syn('lose', 'lose lost loses losing fallen fell fall falls down gire gira giri गिरे');
syn('concede', 'concede conceded conceding gave given leaked leak');
syn('bowl', 'bowl bowled bowling bowls गेंदबाजी');
syn('bat', 'bat batted batting bats knock बल्लेबाजी');
syn('field', 'field fielding fields');
syn('out', 'out dismissed dismiss dismisses dismissal dismissals removed remove removes आउट');
syn('runout', 'runout');
syn('stumped', 'stumped stumping stumpings');
syn('lbw', 'lbw lbws');
syn('face', 'face faced facing');
syn('need', 'need needs needed require required requires equation chahiye chaahiye चाहिए');
syn('chase', 'chase chasing chased');
syn('win', 'win');
syn('ahead', 'ahead winning jeet जीत');
syn('won', 'won winner winners wins jeeta jeeti jeete जीता');
syn('NOT', 'not no never without');
syn('AFTER', 'after end');
syn('target', 'target टारगेट लक्ष्य');
syn('result', 'result outcome');
syn('left', 'left remaining remain remains bacha bachi bache baki baaki बाकी');
syn('extra', 'extra extras');
syn('wide', 'wide wides');
syn('noball', 'noball noballs');
syn('bye', 'bye byes');
syn('legbye', 'legbye legbyes');
syn('stand', 'partnership partnerships stand saajhedari');
syn('partner', 'partner partners');
syn('catch', 'catch catches caught');
syn('summary', 'summary summarise summarize update doing performing perform performed performance figures stats statistics status happening happened happen situation going looking overview card details spell hua hui hue haal hal हुआ हाल');
syn('first', 'first 1st opening pehla pehle pehli पहला पहले पहली');
syn('last', 'last latest recent previous final pichla pichle pichli aakhri akhri पिछला पिछले आखिरी');
syn('play', 'play plays playing played contesting');
syn('innings', 'innings inning');
syn('crease', 'crease middle');
syn('fifty', 'fifty fifties 50s');
syn('century', 'century centuries hundred ton 100s');
syn('duck', 'duck ducks');
syn('start', 'start started starts begin began begun');
syn('used', 'used');
for (const w of list('yettobat wicketless nextin openbowl opener batfirst batsecond eachover fow playfor squad projected matchover format bestplayer')) SYN[w] = w;

/** Set phrases, read as one word before anything else: "wickets in hand" is "wickets left". */
const ph = (from: string, to: string): [RegExp, string] => [new RegExp(`(?<![\\p{L}\\p{N}'])(?:${from})(?![\\p{L}\\p{N}'])`, 'giu'), ` ${to} `];
export const PHRASES: [RegExp, string][] = [
  ph('no[- ]?balls?', 'noball'), ph('leg[- ]?byes?', 'legbye'), ph('non[- ]?strikers?', 'nonstriker'), ph('half[- ]?(?:centur(?:y|ies)|tons?)', 'fifty'),
  ph('run[- ]outs?|ran out|runs out', 'runout'), ph('run (\\p{Lu}\\p{L}+(?: \\p{Lu}\\p{L}+)?) out', '$1 runout'),
  ph('right now|as of now|at the moment|at present|as it stands', 'now'), ph('(?:v|vs|versus)\\.?', 'against'), ph('head[- ]to[- ]head|match-?up|duel', 'against'),
  ph("(?:has|have|had)(?:n't| not) (?:yet )?batted|(?:yet|still|left) to (?:bat|come(?: in)?)|(?:did|does|do)(?:n't| not) bat", 'yettobat'),
  ph("(?:has|have|had)(?:n't| not) (?:yet )?(?:taken|got|picked up) (?:a |any )?wickets?|wicket-?less|without (?:a |any )?wickets?", 'wicketless'),
  ph('(?:required|asking|needed|require) (?:run[- ]?)?rate|rrr|run[- ]?rate (?:required|needed)', 'need rate'), ph('(?:current )?run[- ]?rate|crr', 'run rate'),
  ph('wickets? (?:left |remaining )?in hand', 'wickets left'),
  ph('sabse (?:tez|tezi se)', 'highest strike rate'),
  ph('pick of the (?:bowlers|bowling|attack)', 'best bowler'), ph('pick of the (?:batters|batsmen|batting)', 'best batter'),
  ph('(?:get|got|gets|getting|been|be|went) out', 'out'), ph('(?:last|latest) (?:man|one|person) out', 'last batter out'),
  ph('(?:having|had|has had|have|enjoying) an? (?:\\w+ )?(?:day|game|match|time|innings|outing|evening|night)', 'performance'),
  ph('with (?:the )?ball', 'bowling'), ph('with (?:the )?bat', 'batting'),
  ph('run[- ]?(?:getter|scorer|maker)s?', 'scorer'), ph('wicket[- ]?takers?', 'wicket taker'), ph('six[- ]?hitters?', 'six hit'),
  ph('(?:leaking|bleeding|leaked|shipping|going for|giving away) (?:a lot of |lots of |too many |so many |many )?runs', 'expensive bowler'),
  ph('(?:gone|went|goes|go|going) for|(?:was|were|been|being|got|get|getting) (?:hit|smashed|taken|hammered|struck) for', 'concede'),
  ph('(?:on top|in front|in the lead|in control|in command|leading)(?= *(?:\\?|$|now\\b|here\\b|in (?:the|this) (?:match|game)|(?:the|this) (?:match|game)))', 'ahead'),
  ph('(?:bats?|batting|coming|comes|come|goes|go|walks?|due) (?:in |out |to bat )?next|next (?:man |one |batter |batsman |player )?(?:in|up|to bat|to come(?: in)?|batter|batsman)|(?<=^who(?: is)? )next(?= *\\??$)', 'nextin'),
  ph('open(?:ed|s|ing)? (?:the )?bowling|opening bowlers?|(?:took|take|takes|had|with) the new ball', 'openbowl'),
  ph('opening (?:stand|partnership)', 'first partnership'),
  ph('open(?:ed|s|ing)? (?:the )?(?:batting|innings)|opening (?:pair|batters?|batsm[ae]n|partners|duo)|openers?|opened(?= for)', 'opener'),
  ph('(?:bat(?:ted|s|ting)?) first', 'batfirst'), ph('(?:bat(?:ted|s|ting)?) second|(?:bowl(?:ed|s|ing)?|field(?:ed|s|ing)?) first', 'batsecond'),
  ph('average (?:score|runs?) (?:per|an|each|every) over|runs an over', 'run rate'), ph('give(?: away)?(?= *\\??$| in | off )', 'concede'), ph('how (?:good|well)', 'summary'),
  ph('(?:in |from |for )?(?:each|every) over|(?:per|by) over|over[- ]by[- ]over|all (?:the )?overs', 'eachover'), ph('fall of (?:the )?wickets?|fow', 'fow'),
  ph('(?:plays?|played|playing|turns? out) for', 'playfor'), ph('playing (?:xi|eleven|11)|line-?ups?|squads?|team ?sheet', 'squad'),
  ph('(?:projected|expected|likely) (?:final )?(?:score|total)|on course (?:for|to)|what (?:will|would|could|might) (?:be )?(?:the |their |\\p{L}+ )?(?:final |total )*(?:score|total)(?: be| end up| finish)?(?: at (?:this|the current) (?:run )?rate)?|(?:final )?(?:score|total) at (?:this|the current) (?:run )?rate', 'projected'),
  ph('(?:make it|get there|pull (?:it|this) off|do it|get over the line|chase (?:it|this|that) down)', 'win'),
  ph('(?:add(?:ed)?|put on|put together)(?: together)?(?= *\\??$)', 'stand'),
  ph('(?:match|game|things|we|they|it) stands?', 'situation'), ph('how (?:far|close|near)', 'need'), ph('how (?:many|much) more', 'need'),
  ph('(?:man|player) of the (?:match|game)|mvp|(?:best|star|top|standout|stand-out) (?:player|performer)s?', 'bestplayer'),
  ph('what (?:did|have) (?:i|we) miss(?:ed)?|(?:catch|bring|fill|get) me (?:up|in)(?: to speed)?|(?:quick )?(?:re-?cap|rundown|run-down|low-?down|sum(?:med)? (?:it )?up|highlights?|brief)|tell me about|talk me through|walk me through', 'summary'),
  ph('(?:is|has|was) (?:the |this )?(?:match|game|it|play) (?:\\w+ )?(?:over|finished|done|ended|complete(?:d)?|still (?:on|going|live))|(?:match|game) (?:over|finished|ended|khatam)|did (?:the |this )?(?:match|game) (?:finish|end)', 'matchover'),
  ph('how long (?:is|are|will|does) (?:the |this |an? )?(?:match|game|innings)(?: last)?|(?:how many )?overs (?:is|are in|in|does) (?:the |this |an? |each |one )?(?:match|game|innings|side)(?: have)?|(?:how many )?overs (?:per|a|each) (?:side|team|innings)|is (?:this|it) an? (?:t20|odi|test|t10|one[- ]day)(?: match| game)?|what (?:format|(?:kind|type) of (?:match|game))(?: is (?:this|it))?', 'format'),
  ph('(?:two|both)(?: the)? (teams|sides)', '$1'), ph("who(?: is)? in(?= *\\??$)", 'who batting'),
  ph('how (?:fast|quick|quickly)(?= (?:is|has|was|did|are) .*\\b(?:scor|bat|make|made))', 'strike rate'),
  ph('finish(?:ed)? on|end(?:ed)? (?:up )?(?:on|with)|put on(?= the board)|post', 'score'), ph('on the board', ' '),
];

/** Cricket and everyday words that are clearly not people, so a capital letter doesn't make them a name. */
export const NOT_NAMES = new Set(list(`
  powerplay drs review umpire keeper wicketkeeper captain fielder fielders slip gully cover point edge pitch crowd stadium toss weather t20 odi test man men guy person people
  super death middle early late good bad better more less than average percentage half full whole each every per both other another same different total will should position
  before since next if between percent worse best better
  second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th one two three five seven eight nine ten
  monday tuesday wednesday thursday friday saturday sunday january december ai question answer explain describe compare think
  asking maximum recap leaking dangerous impressive`));

/** Words that change the question into one the code can't answer: refused, never rephrased away. */
const CHANGERS = new Set(list('average percentage percent half more less than every each other both another different same better worse compare before since next if between powerplay death middle early late second third fourth fifth sixth seventh eighth ninth tenth 2nd 3rd 4th 5th 6th 7th 8th 9th 10th not'));
/** Matters of taste, or things a ball record can't show. */
const OPINION = new Set(list('stylish beautiful elegant handsome nervous confident tired scared angry happy lucky unlucky favourite favorite exciting boring overrated underrated technique action style aggressive clever deserve deserves deserved should fair unfair tactics strategy captaincy'));
/** "nicest", "bravest": the most of something we don't know. (Known ones, like "best", never get here.) */
export const changesMeaning = (w: string) => CHANGERS.has(w) || OPINION.has(w) || /n't$/.test(w) || /[a-z]{2,}(i?est)$/.test(w);
/** ...except where the question compares two players or the two teams, which the code does itself. */
export const COMPARING = new Set(list('more better higher fewer less than between compare'));

/** Real cricketers and teams fans may ask about; none of them is in this match. */
export const FAMOUS = new Set(list(`virat kohli rohit sharma dhoni bumrah jadeja gill pandya hardik siraj shami ashwin chahal kuldeep samson suryakumar yadav sachin tendulkar sehwag gavaskar dravid ganguly laxman yuvraj raina zaheer
  warner maxwell cummins starc hazlewood zampa stoinis buttler stokes bairstow babar azam rizwan shaheen afridi williamson boult southee rabada klaasen narine pollard gayle malinga jayasuriya sangakkara ponting warne mcgrath akram
  rcb csk kkr srh gujarat rajasthan punjab bangalore bengaluru hyderabad kolkata delhi lucknow india pakistan australia england`));
