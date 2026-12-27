import { SQUADS } from '../cricket/squads.js';
import type { Ball } from '../cricket/types.js';
import { oddWord } from './commentary-words.js';
import { wordsToDigits } from './grounding.js';

/**
 * Is an AI line true of the ball it describes? The model is told who batted, who bowled
 * and the result. A line may colour that in ("cracked through the gap"), but it may not
 * state anything the ball can't confirm: a wrong number or name, a different result, a
 * milestone, something about other balls, or what kind of delivery it was. And it has to
 * make cricket sense: a cut doesn't go to mid-on, and a ball held by the keeper isn't a run.
 *
 * test/fixtures/nova-lines.txt holds 275 lines the real model wrote, each marked right or wrong.
 */

/** Things one ball can never tell us, so a line that says one made it up. */
const UNKNOWABLE: [why: string, RegExp][] = [
  [
    'a missed chance',
    /\b(drop(s|ped)?|spill(s|ed)?|shell(s|ed)|put(s)? (him |it )?down|grassed|fumbl\w+|misfield\w*|overthrow\w*|(fail(s|ed)? to|(can't|cannot|couldn't|could not|doesn't|unable to)) (hold|grab|take|catch|gather|cling)|hold on to)\b/,
  ],
  [
    'a missed chance',
    /\b(keeper|slips?|fielder|gully|point|cover|mid-?o(n|ff)|bowler) (just |nearly |almost )?(miss(es|ed)?|can't|couldn't|fails?|failed)\b|\b(missed|half|big|tough|early) (chance|catch|stumping|opportunity)\b/,
  ],
  [
    'a missed chance',
    /\b(reprieve|let[- ]off|lifeline|survives?|survived|(another|second|extra) life|lucky escape|escapes?|(almost|nearly|so nearly) (has|had|got|gets|bowls|traps) (him|\w+)|no luck|out of luck|(so|very|too) close|just (misses|missed)|inches (away|from|short)|no takers|(falls?|lands?|drops?) (just )?(short|safely?))\b/,
  ],
  ['the umpire, a review or an injury', /\b(appeal\w*|review\w*|drs|umps?|umpires?|umpire's|injur\w+|physio|helmet)\b/],
  [
    'a milestone or the match situation',
    /\b(fifty|half-?century|century|hundred|ton|hat-?trick|milestone|partnership|stand|maiden|(required |run )?rate|powerplay|target|chas(e|ing)|victory|match-winning|personal best|debut|career|record|tournament|series|figures|tally|total|on the board|score(board|card))\b/,
  ],
  [
    'a milestone or the match situation',
    /\boff the mark\b|\bopen(s|ed)? (his|the|their) (account|scoring)\b|\b(gets?|got) (going|off the mark|started)\b|\bup and running\b|\brais(es|ed) (his|the) bat\b|\b(brings?|brought) up\b|\bmoves? (on )?to \d/,
  ],
  [
    'other balls',
    /\b(another|again|back[- ]?to[- ]?back|(biggest|longest|best|finest|first|highest|fastest) (\w+ ){0,3}(of|in) (the|this) (day|night|match|game|innings|season)|consecutive|successive|in a row|straight (six|four|boundary)|(once|one) more|yet|finally|at last|continues?|follow(s|ed)? up|on a roll|streak|previous\w*|earlier|so far|since|all day|comeback|bounc(es|ed) back|(strikes?|hits?) back|respon(ds|se)|after (that|the last|being)|makes? up for|drought|wait is over|deadlock)\b/,
  ],
  [
    'other balls',
    /\b(first|second|third|fourth|fifth|sixth|next|last) (run|runs|ball|six|sixes|four|fours|boundary|boundaries|wicket|over|time|one|dot|delivery|extra)\b|\bnew (batter|batsman|man)\b|\bstill\b|\b(his|the|this|a) (\w+ )?(spell|knock)\b|'s (spell|knock)\b|\bspell (by|from|of)\b|\bdots\b|\bwhat an over\b|(?<!\b(end|ends|ending|over for) (his|the) )\binnings\b|\bas (he|she) (begins|starts)\b/,
  ],
  [
    'what kind of delivery it was',
    /\b(yorkers?|bouncers?|beamers?|googl(y|ies)|doosra|carrom|knuckle\w*|(leg|off)[- ]?(break|spin|spinner|cutter)s?|in-?swing\w*|out-?swing\w*|reverse[- ]swing|full[- ]toss(es)?|half[- ]volley|long[- ]hop|spin(s|ner|ners|ning)?|seam(s|er|ing)?|cutters?|flighted|toss(es|ed)? (it )?up|pitch(es|ed|ing)? (it )?(up|short|outside|on|in)|variation|pace(r|y)?|fast bowler|quicks|k(m)?ph|mph)\b/,
  ],
  [
    'what kind of delivery it was',
    /\bline and length\b|\b(line|length) and (line|length)\b|\b(perfect|ideal|immaculate|great|excellent|superb|brilliant|lovely|nagging|testing|tight|good|disciplined|probing) line\b|\bnail(s|ed|ing)? (the|his|that|a) (\w+ )?(line|length)\b|\b(on|off) (the )?(money|spot|target)\b|\bspot on\b|\bextra (bounce|pace|turn|swing|carry|zip)\b|'s (line|length) (is|was|stays|remains)\b|\bon (a |the )?(good |perfect |right )?length\b/,
  ],
  [
    'what kind of delivery it was',
    /\b(short|full|fuller|slower|quicker|faster|length|angled|wobbl\w+|turning|swinging|dipping) (and (wide|straight)|ball|delivery|one)\b|\b(good|back of a|full) length\b|\bhalf-?tracker\b|\bshort[- ]pitched\b|\bshort of (a )?(good )?length\b|\b(too|bit|touch|little|shade|slightly) (short|full|fuller|shorter|slow|quick)\b|\b(perfect|ideal|immaculate|great|excellent|superb|brilliant|lovely|nagging|testing|awkward) length\b|\bover-?pitch\w*|\bskids? (past|through|on|off)\b|\bquick(er)? (one|ball|delivery) (from|by)\b|\b(zips?|shoots?|kicks?|rears?|comes?|leaps?|jumps?|moves?|races?) (\w+ )?off the (pitch|seam|deck|surface|wicket)\b|\b(keeps?|stays?) (very )?low\b|\bkeeps? it (short|full|wide|outside)\b(?! and simple)|\b(turns?|swings?|nips?|jags?|moves?|brings?) it (in|away)\b(?! (for|to|from|past|through|towards?|off|and)\b)|\b(swings?|swinging|turns?|turning|nips?|jags?|dips?|skids?|angles?|angled|bounces?|bounced|ball moves?)( late| sharply| \w+ly)? (in|away|back|late|sharply|on)\b(?! for\b)/,
  ],
];

/** Each way of getting out, and the words that claim it. */
const KIND_WORDS: Record<string, RegExp> = {
  caught: /\b(caught|catch(es)?(?! \w+ (short|out of|napping))|holes? out|holed out|pouch(es|ed)|safe hands|in the air)\b/,
  bowled:
    /\b(clean bowled|cleans? (him )?up|cleaned (him )?up|bowled him|bowled(?! by)|castled?|timbers?|through the gate|(hits?|clips?|into) (the )?top of (the )?(off|leg|middle)|(shatters?|rattles?|hits?|into|crash\w+ into|knock\w* (back|over)) (the |his )?(stumps|timber|woodwork|off stump|leg stump|middle stump))\b/,
  lbw: /\b(lbw|leg before|trapped|traps|plumb|(struck|hit|rapped) (him )?(on|in) the pads?|pinned)\b/,
  stumped: /\b(stumped|stumping|stumps (him|\w+)(?=[ ,.!]*(!|,|\.|$| off| out)))\b/,
  'run out': /\b(run out|runs (him |\w+ )?out|catch(es)? \w+ short|short of (the|his) (crease|ground)|direct hit|mix-?up)\b/,
};
/** What else says how he got out. A wicket line has to: "Mehta is out!" leaves out the one thing a fan wants to know. */
const HOW_OUT: Record<string, RegExp> = {
  caught:
    /\b(catch\w*|caught|takes?|taken|holds?|held|grabs?|pouch\w*|hands?|throat|picks? out|finds?|found|hol(es|ed) out|skie[sd]|gobbles?|in the air|up it goes|under it)\b/,
  bowled: /\b(bowl(s|ed)|stumps?|bails|timbers?|woodwork|gate|castled?|clean(s|ed)|knock\w* (him )?over|through)\b/,
  lbw: /\b(lbw|leg before|trap(s|ped)|pads?|in front|plumb|pin(s|ned)|leg-before)\b/,
  stumped: /\b(stump\w*|bails|crease|ground)\b/,
  'run out': /\b(run out|runs? (him |\w+ )?out|short|crease|ground|direct hit|mix-?up|bails|stumps|quick to the ball)\b/,
};
const OUT_WORDS =
  /\b(out|(on his )?way back|stumps (him|\w+)(?=[ ,.!])|catches \w+ short|wicket|gone|got him|gets? (him|his man)|has (him|his man)|dismiss\w*|departs?|falls?|walks? (back|off)|strikes?|bails|has to go|goes|breakthrough|sent packing|removes?)\b/;

/** "out" that isn't a dismissal: "out of the ground", "works it out to deep cover", "digs it out". */
const HARMLESS_OUT =
  /\b(steps?|stepped|digs?|dug|keeps?|kept|push(es|ed)?|squeez\w+|jam(s|med)?|work(s|ed)?|smash(es|ed)?|hits?|sent|carv\w+|driv\w+|chip(s|ped)|play(s|ed)?|clip(s|ped)?|punch(es|ed)?|flick(s|ed)?|guid(es|ed)|steer(s|ed)?|pick(s|ed)?) (it |that |this |the ball |him )?out\b|\b(right |way |straight )?out (of (the (ground|park|stadium|middle|screws|reach|way|air)|here|reach|nowhere)|to (the )?(deep|cover|long|mid|point|square|fine|third|leg|off|sweeper|boundary|the)|in the (deep|field|middle)|on the (off|on|leg|side)|there|wide|past|towards|over|through|into|front|square)\b|\binside out\b|\bgone (into|over|miles|a long way|all the way|for (four|six)|through|past|to the (fence|ropes?|boundary))\b/g;

/** Words that claim a number of runs. */
const RUN_CLAIMS: [RegExp, number][] = [
  [/\b(singles?|one run|just one|quick one|for one|a run)\b/, 1],
  [/\b(two runs|for two|a two|back for (two|the second)|couple( of runs)?|brace|a double|doubles?|pair of runs)\b/, 2],
  [/\b(three runs|for three|all three|a three|triple)\b/, 3],
];

/** Real cricketers (and the names in our own examples): a small model likes to bring one in. */
const FAMOUS =
  /\b(virat|kohli|rohit|sharma|dhoni|bumrah|jadeja|gill|pandya|hardik|siraj|shami|ashwin|chahal|kuldeep|samson|suryakumar|yadav|sachin|tendulkar|sehwag|gavaskar|dravid|ganguly|laxman|yuvraj|raina|zaheer|warner|smith|maxwell|cummins|starc|hazlewood|zampa|stoinis|buttler|stokes|bairstow|babar|azam|rizwan|shaheen|afridi|williamson|boult|southee|rabada|klaasen|narine|russell|pollard|gayle|rashid|malinga|jayasuriya|sangakkara|lara|ponting|warne|mcgrath|akram|pant|bose|qureshi|rahman|nikhil|farhan|mumbai|chennai|mavericks|chargers|india|indian|pakistan|australia|england)\b/i;
/** Words a commentator capitalises for effect in the middle of a line. */
const LOUD = new Set(
  'i four six out gone wicket wide no dot bowled caught stumped lbw run what oh wow boom bang clean big huge massive maximum that he the a it and but tv'.split(
    ' ',
  ),
);

const DOES =
  /^ (\w+ly )?(smashes|drives|pulls|cuts|launches|sweeps|flicks|nudges|defends|blocks|pushes|edges|tucks|punches|glances|slogs|clips|steers|lofts|hammers|crunches|taps|plays|works|guides|bowls|traps|departs)\b/;
const ANYONE = new Set('batter batsman bowler keeper he she it that this who striker fielder captain'.split(' '));

const parts = (...names: (string | null | undefined)[]) => names.flatMap((n) => (n ?? '').split(' ')).filter((p) => p.length >= 2);
const anyOf = (xs: string[]) => {
  const ws = xs.map((x) => x.replace(/[^\p{L}]/gu, '')).filter((x) => x.length >= 2);
  return ws.length ? `(?:${ws.join('|')})` : null;
};

/** A name in the line that isn't the batter, the bowler or the fielder who took the wicket. */
function otherName(line: string, b: Ball): string | null {
  const ok = new Set(parts(b.batter, b.bowler, b.dismissed, b.wicket ? b.fielder : null).map((p) => p.toLowerCase()));
  const squad = Object.values(SQUADS)
    .flat()
    .flatMap((n) => n.split(' '))
    .find((p) => !ok.has(p.toLowerCase()) && new RegExp(`\\b${p}\\b`, 'i').test(line));
  if (squad) return squad;
  const famous = FAMOUS.exec(line)?.[1];
  if (famous && !ok.has(famous.toLowerCase())) return famous;
  // Any other capitalised word in the middle of a sentence is a name we never gave it;
  // at the start of one, it's a name if it goes on to play the shot ("Karan drives...").
  for (const m of line.matchAll(/\p{Lu}\p{Ll}+/gu)) {
    const w = m[0].toLowerCase(),
      before = line.slice(0, m.index).trimEnd();
    if (ok.has(w) || LOUD.has(w)) continue;
    const starts = !before || /[.!?:;—–"“”…-]$/.test(before);
    if (!starts || (DOES.test(line.slice(m.index + w.length)) && !ANYONE.has(w))) return m[0];
  }
  return null;
}

/** Where on the field a line says the ball went. */
const OFF_SIDE =
  /\b(off[- ]?side|extra cover|covers|third man|long-?off|mid-?off|gully|slips?|(to|past|through|over|at|of|towards?|behind|beyond|backward|deep) (the )?(man at |fielder at |sweeper at )?(deep |short |extra |backward )*(cover|point))\b/;
/** The fielder who has the ball on a dot: "cover is waiting", "but mid-off is there". */
const OFF_FIELDER =
  /\b((cover|point)( man)?|mid-?off|third man|the (man|fielder) at (deep |short |extra |backward )*(cover|point|mid-?off|long-?off|third man))\b(?=[^.!?]*\b(is|has|gets|stops|cuts|moves|dives|fields|holds|picks|takes|grabs)\b)/;
const LEG_SIDE = /\b((the )?leg side|on side|mid-?on|long-?on|(square|fine|long) leg|cow corner)\b/;
const STRAIGHT = /\b(mid-?off|mid-?on|long-?off|long-?on|extra cover|covers|down the ground)\b/;
const LEG_SHOT =
  /\b(pull(s|ed)?(?! (off|out|back|away(?! (with|to|into|in|past|through|for)\b)))|flick(s|ed)?|hook(s|ed)?|sweeps?|swept|glanc(es|ed)|tuck(s|ed)|clip(s|ped))\b/;
const CUT = /\b(cuts?(?! (loose|it off|that off|off|short|down))|slash(es|ed)?)\b/;
const EDGE = /\b(edge[sd]?|edging|nick(s|ed)?|snick(s|ed)?|feather(s|ed)?)\b/;
/** Every place a line names, a "deep" or an "extra" left out: one ball that is stopped goes to one of them. */
const PLACE =
  /\b(cover-?point|cover point|covers?(?! (it|that|well|the|his))|point|mid-?off|mid-?on|long-?off|long-?on|mid-?wicket|square leg|fine leg|third man|gully|slips?(?! (?:through|past|away|by)))\b/g;
const placesIn = (line: string) =>
  new Set((line.toLowerCase().match(PLACE) ?? []).map((p) => (p.startsWith('cover') ? 'cover' : p.replace(/[- ]|s$/g, ''))));
/** Where a shot doesn't go. When lines are compared with approved ones every shot and every place is alike (commentary-familiar.ts), so this has to be known here. */
const NOT_THERE: [shot: RegExp, places: string[]][] = [
  [/\b(drives?|drove|driven|punch(es|ed)?)\b/, ['squareleg', 'fineleg', 'thirdman', 'gully', 'slip']],
  [/\b(sweeps?|swept|hook(s|ed)?|tuck(s|ed))\b/, ['midon', 'longon']],
  [/\b(glanc(es|ed)|steer(s|ed)?)\b/, ['midon', 'longon', 'midwicket']],
  [/\b(dab(s|bed)|glid(es|ed) (it|that|this))\b/, ['midon', 'longon', 'midoff', 'longoff']],
  [/\b(drag(s|ged)|whip(s|ped) (it|that|this)|works? it away|worked away)\b/, ['cover', 'point', 'midoff', 'longoff', 'thirdman']],
  [/\b(heav(es?|ed)|slog(s|ged))\b/, ['cover', 'point', 'thirdman']],
  [/\bmakes (room|space)\b/, ['midwicket', 'squareleg', 'fineleg', 'midon', 'longon']],
];
/** "Between point and mid-on" is half the field: only the places that lie next to each other. */
const NEXT_TO: Record<string, string[]> = {
  cover: ['point', 'midoff', 'longoff'],
  point: ['cover', 'thirdman', 'gully', 'midoff'],
  thirdman: ['point', 'slip', 'gully'],
  midoff: ['cover', 'point', 'midon', 'longon', 'longoff'],
  longoff: ['cover', 'longon', 'midon', 'midoff'],
  midon: ['midoff', 'longoff', 'midwicket', 'longon'],
  longon: ['longoff', 'midoff', 'midwicket', 'midon'],
  midwicket: ['midon', 'longon', 'squareleg'],
  squareleg: ['midwicket', 'fineleg'],
  fineleg: ['squareleg'],
  gully: ['point', 'slip', 'thirdman'],
  slip: ['gully', 'thirdman'],
};
const notNeighbours = (line: string) => {
  const m = /\bbetween (.+?) and ((?:[\w-]+ ?){1,4})/i.exec(line);
  if (!m) return false;
  const [x] = placesIn(m[1]),
    [y] = placesIn(m[2]);
  return Boolean(x && y && x !== y && !NEXT_TO[x]?.includes(y));
};
const NOT_PAST = /\b(can't|cannot|couldn't|fails?|unable|no way|not|never|nothing|without|doesn't|won't|didn't|nobody|no)\b[^.!?;,]{0,40}/g;

/** The ways of saying that the bat didn't touch it. */
const MISSED = new RegExp(
  [
    String.raw`\b(miss(es|ed)?|missing|beaten|air shot|swishes|no contact|comes? up empty|all at sea|all ends up|jaffa|peach|snorter|ripper|unplayable|groping|bamboozl\w+|whiff\w*|play and (a )?miss|squares? (him|\w+) up|squared up|through (the|his) gate)\b`,
    String.raw`\b(can't|cannot|could(n't| not)|does(n't| not)|did(n't| not)|won't|fail(s|ed)? to|unable to|not able to|without|never|no)\b[^.!?;]{0,20}\b(connect\w*|contact|touch\w*|reach|get (to|near|at) it|bat (on|to)|a? ?bat on|hit it)\b`,
    String.raw`\b(hits?|finds?|meets?|catches|swings? at|only|nothing but|fresh|thin) (only |nothing but |fresh |thin )*air\b|\b(hits?|gets?|got) nothing( on (it|that|the ball)|$|[.,!])|\bnothing on (it|that)\b`,
    String.raw`\b(past|by|beats?|beating|inches from|wide of|over|above|under|missing) (the |his )(\w+ )?(bat|edge|stumps?|bails|batter|batsman|body|pads?)\b|\b(past|by) him\b|\bbeats him\b`,
    String.raw`\bnowhere near (it|the ball)\b|\bthe defences? of\b|\bonly the wind\b|\bloses sight\b|\b(goes|sails|flies) over (his|the) (shoulder|head)\b|\b(clips?|brush(es)?|grazes?) (the|his) pads?\b`,
    String.raw`\b(on|into) (the|his) (front |back )?(pads?|body|thigh|glove|ribs|shoulder|arm|hip)\b`,
    String.raw`\b(whistl|whizz?|zip|fizz|flash|fl(y|ie)|sail|hiss|rush|whoosh|dart|sneak|slip|hurr(y|ie)|go(es)?|race)\w* (past|by|through)\b`,
  ].join('|'),
);

/** Does the line have the batters running? They do, for one, two or three; on a four or a six the ball runs and they stand still. */
function ranIt(l: string, line: string, b: Ball): boolean {
  l = l.replace(
    /\b(fielders?|fielding side|sweepers?|chasers?|man|men|cover|point|third man|long-o\w+)(?: \w+){0,2} (scamper|scurr|sprint|scoot|scrambl|hustl)\w*/g,
    ' ',
  ); // the fielder may run after it
  const batter = anyOf(parts(b.batter, b.nonStriker)),
    RUN =
      '(?:run|runs|ran|running|scamper|scurr|sprint|scoot|scrambl|hustl|dash|rac(?:e|ing)|hurr|rush|jog|trot|stroll|walk|amble|cross|com(?:e|es|ing) back|make it|makes it (?:home|back|across|in|through)|complet|get back)';
  const they = new RegExp(`\\b(?:they|both|batters?|batsm[ae]n|pair|duo)(?: \\w+){0,2} ${RUN}`).test(
    l
      .replace(/\bbatters? (?:\w+ )?(?:need not|needn't|don't|do not|never) \w+/g, ' ')
      .replace(/\b(?:they|batters?|batsmen) (?:can |could )?(?:only |just )?(?:watch|stand|admire)\b[^.!?]*/g, ' ')
      .replace(/\b(?:no need|don't need|do not need|needn't|not have|don't have) (?:to |for \w+ to )?(?:run|move)\w*/g, ' '),
  );
  const he =
    batter !== null &&
    new RegExp(`\\b${batter}(?: \\w+ly)? ${RUN}\\w*\\b(?! (?:down|at|out|forward|into (?:the|it|that|this|his)) )`, 'i').test(line);
  // "Raghavan takes on Patil, and races to the fence": still about the batter
  const later =
    batter !== null &&
    new RegExp(
      `\\b${batter}\\b[^.!?]*?(?:, and|,| and) (?:races?|runs?|sprints?|dash(?:es)?|scampers?|hurries) (?:back|home|across|through|and|to the (?:fence|boundary|ropes?|other end))\\b`,
      'i',
    ).test(line);
  return (
    they ||
    he ||
    later ||
    /\b(run|runs|ran|running|all[- ]run) (all )?four\b|\bruns? hard\b|\b(quick|smart|good|sharp|hard|great|brilliant) running\b|\bsteals?\b|\bturns? for\b|\bpush(es)? (hard|back) (for|and)\b|\bbetween the wickets\b|\bgallop\w*\b|\bback for (the )?(third|fourth|four)\b|\b(scamper|scurry|scoot|scrambl|hustl)\w*\b/.test(
      l,
    )
  );
}

/** Would someone who knows cricket believe it? `l` is the line in lower case. */
function fieldSense(l: string, line: string, b: Ball, batter: string | null, bowler: string | null): string | null {
  // Which way each shot goes. A line that names one place only, on the wrong side, is wrong.
  const off = OFF_SIDE.test(l),
    leg = LEG_SIDE.test(l);
  if (LEG_SHOT.test(l) && !/\breverse/.test(l) && (off || (OFF_FIELDER.test(l) && b.runsBat === 0)) && !leg)
    return 'a pull, flick or sweep goes to the leg side';
  // "Off his pads" is the leg side too, and a ball that goes there is not fielded at cover.
  const legs = leg || /\b(off|from) (the|his) (pads?|hips?|toes|legs)\b/.test(l),
    between = /\b(between|and) (the |deep |short |extra |backward )*(cover|covers|point|mid|long|square|fine|third)\b/.test(l);
  if (legs && (OFF_FIELDER.test(l) || (off && !between && !/\breverse/.test(l) && !b.extraType)) && !b.wicket)
    return 'it went to one side of the field, not both';
  if (/\bpull(s|ed)?\b/.test(l) && /\bpast the bowler\b/.test(l)) return 'a pull, flick or sweep goes to the leg side';
  if (
    bowler &&
    (CUT.test(l) || /\bslic(es?|ed|ing)\b/.test(l)) &&
    new RegExp(`\\b(?:straight |right )?(?:past|back (?:at|to)|at) ${bowler}\\b`, 'i').test(line)
  )
    return 'a cut goes square on the off side';
  if (CUT.test(l) && ((leg && !off) || (/\bcut/.test(l) && /\b(mid-?off|long-?off|down the ground|past the bowler|back to)\b/.test(l))))
    return 'a cut goes square on the off side';
  if (/\bslic(es?|ed|ing)\b/.test(l) && leg && !off) return 'a slice goes to the off side';
  if (/\bturn(s|ed) (it|that|this)\b/.test(l) && off && !leg) return 'he turns it to the leg side';
  if (leg && /\boff[- ]?side\b/.test(l)) return 'it went to one side of the field, not both';
  if (
    /\b(stroll|trot|jog|walk|scamper|race|dash|run)s? to (the )?(deep |backward |short )?(long-?o|mid-?o|covers?|point|square leg|fine leg|third man|leg side)/.test(
      l,
    )
  )
    return 'the batters run between the wickets';
  if (/\bcuts? (it|that|this) off (the|his) (back|front) foot\b[^.!?]*\b(mid-?off|long-?off|bowler)\b/.test(l))
    return 'a cut goes square on the off side';
  if (/\b(cuts?|slash(es)?|slices?) (it|that|this) (straight )?back\b(?! for)/.test(l)) return 'a cut goes square on the off side';
  if (/\bsweeps? (it|that|this) (straight )?back\b/.test(l)) return 'that shot does not go there';
  if (/\b(guides?|glides?|nudges?|dabs?) (it|that|this) (with (force|power|authority)|powerfully|hard)\b/.test(l))
    return 'soft or hard, not both';
  if (/\bcuts? it straight\b(?! (to|into|past|at|through))/.test(l)) return 'a cut goes square on the off side';
  if (/\b(cuts?|slash(es)?) (it |that |this )?(off|from) (the|his) (pads?|hips?|toes|legs)\b/.test(l))
    return 'a cut goes square on the off side';
  if (/\bslic(es?|ed|ing)\b[^.!?]*\b(past|wide of) the bowler\b/.test(l)) return 'a slice goes to the off side';
  if (/\boutside edge\b/.test(l) && leg && !off) return 'an outside edge goes to the off side';
  if (/\binside edge\b/.test(l) && off && !leg) return 'an inside edge goes to the leg side';
  if (/\bopen(s|ing|ed)? the face\b/.test(l) && leg && !off) return 'an open face sends it to the off side';
  if (!b.wicket && !b.extraType && (b.runsBat === 0 || b.runsBat === 6) && placesIn(line).size > 1)
    return 'one ball does not go to two places';
  // Shots all count as one word when a line is compared with approved ones, so what doesn't suit this one is said here.
  if (
    /\b((plays?|cuts?|slic\w+|slash\w*|guid\w+|edg\w+|dabs?|pulls?|steers?|pushes|taps?|nudges|flicks|drives) (it|this|that) late|late cut)\b/.test(
      l,
    ) &&
    /\b(cover|mid-?o(n|ff)|long-?o(n|ff))\b|\bmid-?wicket\b/i.test(line) &&
    !/\b(third man|(square|fine) leg)\b/.test(l)
  )
    return 'a ball played late goes behind the wicket';
  if (/\bopen(s|ing|ed)? the face\b/.test(l) && /\b(mid|long)-?o(n|ff)\b/.test(l)) return 'an open face sends it to the off side';
  if (
    /\b(taps?|nudges?|dabs?|rolls?|tucks?|pushes|guides?|steers?|eases?|glances?)\b[^.!?]*\b(up and over|over the infield|high)\b|\b(taps|nudges|dabs|rolls|tucks|pushes|guides|steers|glances) (it|this|that) over\b/.test(
      l,
    )
  )
    return 'nobody hits it over the field with a gentle push';
  if (
    /\b(smash|hammer|launch|blast|slam|crunch|belt|thump|heav|whack|swat|crack|power|hoist|slash|pound|crash|carv)\w* (it|this|that) ((softly|gently|delicately|carefully|lightly)\b|(down )?at his feet|back down the pitch)|\b(smash|hammer|launch|blast|slam|crunch|belt|thump|heav|whack|swat|crack|hoist|pound|crash)\w*\b[^.!?]*\bwith (soft|gentle|light|careful|delicate) hands\b/.test(
      l,
    )
  )
    return 'nobody hits it hard and softly at once';
  if (
    /\b(lifts?|lofts?|lofted|lifted|skies|scoops?|chips?|launche?s?|dinks?|aerial|airborne|in the air|over the (top|infield|bowler|ropes?|fielder|man))\b/.test(
      l,
    ) &&
    /\balong the (ground|turf|grass|carpet|floor)\b/.test(l)
  )
    return "a ball in the air doesn't go along the ground";
  if (
    /\b(pull(s|ed)?|hook(s|ed)?|drives?|drove|punch(es|ed)?|slog(s|ged)?|smash(es|ed)?|hammer(s|ed)?|launch(es|ed)?|loft(s|ed)?)\b[^.!?]*\b(past|beyond|behind|beats|fine of|wide of) the (wicket[- ]?)?keeper\b/.test(
      l,
    )
  )
    return "that shot doesn't go behind the keeper";
  if (/\b(lifts|scoops|hits|drives|cuts|slices|pulls|flicks|sweeps|slashes|lofts|chips|punches) it (down )?at his feet\b/.test(l))
    return 'nobody hits it hard and softly at once';
  if (/\bstraight bat\b/.test(l) && /\b(slash\w*|cuts?|pulls?|hooks?|sweeps?|swings?|heaves?|flicks?|slic\w+|slogs?|smash\w*)\b/.test(l))
    return 'that shot is not played with a straight bat';
  if (
    /\b(sweeper|fielder|man)( \w+ly)? (slices|clips|punches|taps|pulls|drives|flicks|sweeps|slashes|chips|steers|guides|pushes|rolls|works|nudges|swats|smashes) (it|the ball)\b/.test(
      l,
    )
  )
    return 'a fielder does not bat';
  if (/\b(slic\w+|sweeps?|swept|hooks?|glances?|slash\w*)\b[^.!?]*\b(past|wide of|straight at) the bowler\b/.test(l))
    return 'that shot does not go past the bowler';
  if (/\b(rocks|leans) back\b[^.!?]*\b(sweeps|glances)\b|\b(gets|leans|steps) forward\b[^.!?]*\b(cuts|pulls|hooks)\b/.test(l))
    return 'he is on the front foot or on the back foot';
  if (
    /\b(drives?|punch\w*|lofts?|smash\w*|hammer\w*|slams?|pulls?|launch\w*|cracks?) (it|this) fine\b/.test(l) ||
    (/\b(it|this) fine\b/.test(l) && /\bmid-?wicket\b|\b(mid|long)-?o(n|ff)\b|\bcovers?\b/i.test(line))
  )
    return 'fine means behind the wicket';
  if (/\binside[- ]out\b/.test(l) && leg && !off) return 'inside out goes to the off side';
  if (/\b(drives?|drove|flicks?|pulls?|sweeps?|clips?|lofts?)\b[^.!?]*\bslips?\b(?! through)/.test(l))
    return 'that shot does not go past the slips';
  if (
    /\b(defend|block|dab)\w*\b[^.!?]*\b(stretch|dive|sprint)/.test(l) ||
    (b.runsBat === 0 && /\b(softly|gently|carefully|lightly|delicately)\b[^.!?]*\b(has to|must) (dive|stretch)/.test(l))
  )
    return 'a ball that is played softly needs no dive';
  if (/\bslash(es|ed)? (it|this|that) (straight )?(down the ground|across the line)\b|\bslash(es|ed)? across the line\b/.test(l))
    return 'a cut goes square on the off side';
  if (
    b.runsBat === 4 &&
    /\b(soars?|sails?|flies) over (the )?(man at )?(deep [\w-]+|long-?o(n|ff))\b[^.!?]*\b(runs|rolls|trickles)\b/.test(l)
  )
    return 'over the man on the rope is a six';
  const places = [...placesIn(line)];
  if (places.length && NOT_THERE.some(([shot, wrong]) => shot.test(l) && places.every((p) => wrong.includes(p))))
    return 'that shot does not go there';
  if (/\bmakes (room|space)\b[^.!?]*\bleg side\b/.test(l)) return 'that shot does not go there';
  if (!b.extraType && /\bstraight down the leg side\b/.test(l)) return 'it went square or straight, not both';
  if (notNeighbours(line)) return 'those two places are not next to each other';
  if (/\bback on the front foot\b/.test(l)) return 'he is on the front foot or on the back foot';
  if (EDGE.test(l) && (STRAIGHT.test(l) || /\bmid-?wicket\b/i.test(line)) && !b.wicket) return 'an edge does not go there';
  if (
    [/\bcuts?\b/, /\bdrives?\b/, /\b(pulls?|hooks?)\b/, /\bsweeps?\b/, /\b(flicks?|glances?|clips?)\b/].filter((shot) => shot.test(l))
      .length > 1
  )
    return 'that is two shots at once';
  if (
    /\bdown the ground\b/.test(l) &&
    /\b(to|past|through|over|at|towards?|behind) (the )?(backward |extra )?(covers?|point|third man|(fine|square) leg|leg side|gully|slips?)\b/.test(
      l,
    )
  )
    return 'it went square or straight, not both';

  if (
    b.runsBat === 4 &&
    /\bslips?\b/.test(l) &&
    /\b(to|towards) (the )?(deep |extra )*(cover|point|mid-?o(n|ff)|long-?o(n|ff)|mid-?wicket|square)\b/.test(l)
  )
    return 'past the slips it runs to third man';
  if (
    /\blong[- ](mid|cover|point|third|square)\b(?!-?o(n|ff)\b)|\blong mid|\bmid[- ]?(cover|infield|point|leg)\b|\bleg leg\b|\bbackward cover\b/.test(
      l,
    )
  )
    return 'there is no such place on the field';
  if (b.wicket) return null;
  if (/\bsnaps? it up\b|\b(quickly |sharply |smartly )?(grabbed|taken|snapped up) (\w+ )?by the (fielder|man|bowler)\b/.test(l))
    return 'that sounds like a catch, and nobody was out';
  if (
    /\b(in)?to (the |his |their |safe |waiting )*hands\b|\bdown (the|his) throat\b/.test(l) ||
    (b.runsBat > 0 &&
      /\b(fielder|man|bowler|cover|point) (just |simply )?takes (it|the ball)\b(?! (on the|after a|in the deep|off the ground|cleanly on))/.test(
        l,
      ))
  )
    return 'that sounds like a catch, and nobody was out';
  // Not out, so nobody held it. In the keeper's hands it's a dot ball he missed or left, never a run.
  const missed = /\b(leaves?|left|lets it go|through to)\b/.test(l);
  if (
    /\b(to|towards?|into|finds?|hits?) (only )?(the )?(wicket-?)?keeper\b|\bkeeper (takes|gathers|collects|has) (it|the ball)\b|\bgloves\b/.test(
      l,
    ) &&
    !(missed && b.runsBat === 0)
  )
    return 'a ball hit to the keeper is a catch, not a run or a dot';
  if (EDGE.test(l) && /\bto (the )?(fielder|slips?|gully|point|cover)\b/.test(l)) return 'an edge to a fielder is a catch';
  if (
    /\b(holds?|held|claims?|catches) (it|on|the ball)\b(?! (to|back|up|in play|down)\b)|\btakes (it|the ball) on the full\b/.test(l) &&
    !/\bholds? (it|him) to (a|one|just|the)\b/.test(l)
  )
    return 'that sounds like a catch, and nobody was out';
  if (
    /\b(fielder|keeper|bowler|slip|man) (\w+ )?(holds?|held|catches|pouches) (it|on|the ball)\b|\bgraz(es|ed|ing) (the )?(fielder|keeper|man|slip)\b/.test(
      l,
    )
  )
    return 'nobody caught it or got a hand to it';
  if (
    b.runsBat + b.extras === 0 &&
    /\b(fielder|man|cover|point|mid-?o(n|ff)|slips?|gully)( (at|on) (the )?(\w+[ -]){0,2}[\w-]+)? (\w+ )?(clutches|snaffles|pouches|(grabs|holds|takes) (it|the ball) (firmly|cleanly|safely|well|tight|comfortably))\b/.test(
      l,
    )
  )
    return 'that sounds like a catch, and nobody was out';
  if (
    !/\b(run out|direct hit)\b/.test(l) &&
    /\b(finds?|hits?|fetch\w*|rattl\w*|disturbs?|removes?|whips? off|takes? off|breaks?|(on)?(in)?to|off|knock\w*) (the |his |a )?(\w+ )?(stumps|bails?|timber|woodwork)\b/.test(
      l,
    )
  )
    return 'nothing hit the stumps';
  if (/\bthrows?\b(?! (his|the kitchen|everything))|\bthrown?\b|\bkeeper (slips|lets|parries|fluffs)\b/.test(l))
    return 'the data has no throw or fumble';
  // The data says no run. It doesn't say the batter missed it: he may have defended it.
  if (b.runsBat + b.extras === 0) {
    if (MISSED.test(l) || (batter && new RegExp(`\\b(beats?|beating|past) ${batter}\\b`, 'i').test(l)))
      return 'the data only says no run was scored, not that the batter missed it';
    if (/\b(lofts?|lofted|lifts it (high|(straight )?(back )?to)|skies)\b/.test(l))
      return 'a ball in the air that a fielder has is a catch';
    if (/\b(deep|long-?o(n|ff))\b/.test(l)) return 'a ball that goes to the deep brings a run';
    if (/\b(sails|flies|soars|loops|balloons) (straight |just )?to\b/.test(l)) return 'that sounds like a catch, and nobody was out';
    if (/\b(well|nicely|neatly|perfectly) placed\b[^.!?]*, (and )?straight to\b/.test(l))
      return 'a ball that a fielder has was not well placed';
    if (/\bit straight, but the (man|fielder) at (cover|point|mid-?wicket|square leg)\b/.test(l))
      return 'it went square or straight, not both';
    if (/\b(hook|pull|sweep|cut)(s|ed)?\b[^.!?]*[.,!]? [^.!?]*\b(down the pitch|back to the bowler)\b/.test(l))
      return 'that shot does not go there';
    if (
      /\b(leaves?|left) (it|the ball|that)\b/.test(l) &&
      /\b(rolls (back|away)|fielder|to the bowler|cover|point|mid-?o(n|ff)|leg side)\b/.test(l)
    )
      return 'a ball that is left goes to the keeper';
    if (/\bnothing to the (fielder|bowler)\b|\bstraight back\b[^.!?]*\bfielder\b/.test(l)) return 'that is not cricket talk';
    if (
      /\bnowhere near (the |any |a )?(fielders?|field|men|man)\b|\b(no ?one|nobody|nothing) (can |could |will |is going to )?(stops?|cuts? (it )?off|gets? to|reach(es)?)\b/.test(
        l,
      )
    )
      return 'there was no run, so a fielder had it';
  }
  // No run, so it got past nobody.
  if (
    b.runsBat + b.extras === 0 &&
    /\b(past|wide of|between|beyond) (the |a )?(\w+ )?(fielders?|men|man|field|infield|point|covers?|(mid|long)-?o(n|ff)|slips?|third man)\b|\b(finds?|through|into|pierces?|splits?) (the |a )?(gap|covers|field|infield)\b/.test(
      l.replace(NOT_PAST, ' '),
    )
  )
    return 'there was no run, so it did not get past the field';
  return null;
}

/** The wicketkeepers: number five in each batting order, who also takes the stumpings (simulator.ts). */
const KEEPERS = Object.values(SQUADS).map((xi) => xi[4]);

/** Slips of the real model on 24 Dec, all in ordinary words: somebody doing what another one does, or a thing that can't happen. */
function roles(l: string, line: string, b: Ball, bowler: string | null, batter: string | null): string | null {
  if (/^\p{Ll}/u.test(line)) return 'it starts in the middle of a sentence';
  if (
    /\b(caught|catch|taken) behind\b|\b(keeper|behind the stumps)\b/.test(l) &&
    b.wicketKind === 'caught' &&
    b.fielder &&
    !KEEPERS.includes(b.fielder)
  )
    return `${b.fielder} is not the keeper`;
  if (/['’]s over\b(?! (?:the|to)\b)|\bover (starts|begins|opens)\b/.test(l)) return 'it talks about other balls';
  if (/\bsettl(es?|ed|ing) in\b/.test(l)) return 'it talks about other balls';
  if (bowler && new RegExp(`\\b${bowler}(?: \\w+ly)? (?:turns|swings|spins|seams|nips|cuts) (?:it|the ball|one)\\b`, 'i').test(line))
    return 'it mentions what kind of delivery it was';
  if (
    /['’]s (\w+ )?(line|length)\b|\b(sharp|clever|fine|testing) (line|length)\b/.test(l) &&
    bowler &&
    new RegExp(`\\b${bowler}['’]s (?:\\w+ )?(?:line|length)\\b`, 'i').test(line)
  )
    return 'it mentions what kind of delivery it was';
  if (
    bowler &&
    new RegExp(`\\b${bowler} (?:\\w+ )?(?:finds?|gets|has) (?:no|the|a) (?:gaps?|runs?|fielders?)\\b|\\bnothing to ${bowler}\\b`, 'i').test(
      line,
    )
  )
    return `${b.bowler} was bowling, not batting`;
  if (
    new RegExp(`\\b(?:sneaks?|slips?|goes|gets?|runs?|races?) past the (?:bowler|line)\\b`).test(l) &&
    batter &&
    new RegExp(`\\b${batter}(?: \\w+ly)? (?:sneaks?|slips?|goes|gets?|runs?|races?) past\\b`, 'i').test(line)
  )
    return 'the ball goes past people, not the batter';
  if (
    /\b(fielders?|sweeper|man)( (at|in|on) (the )?([\w-]+ ?){1,3}?)? (\w+ ){0,2}(jogs?|trots?|strolls?|walks?|scampers?|settles?|races|runs|sprints|dashes|hurries|has to settle|has to jog|has time)( (across|through|back|over))? for (an?|one|two|three|the) ?(easy |quick )?(single|run|runs|$|with|[.,!])/.test(
      l,
    ) ||
    /\b(fielder|man) (races|runs|sprints|dashes|hurries|jogs)( (across|through|back|over))? for (one|two|three)\b/.test(l)
  )
    return 'the batters take the runs';
  if (
    /\b(crowd|fans|fielders?|bowler) (\w+ ){0,2}(gets?|takes?|earns?|scrambles?|hustles?|scampers?|races?|dash(es)?|runs?) (for (one|two|three)\b|(for )?(an?|one|two|three|the) (\w+ )?(one|two|three|single|run|runs|extra)\b)/.test(
      l,
    )
  )
    return 'the batters take the runs';
  if (
    /\b(ball|it) stays? put\b|\bdelivery sees the batter\b|\bright-hand man\b|\btaps out\b|\bgets nothing to\b|\b(takes|grabs) the gloves\b|\bstumps (grab|take|hold)\b|\bpulls? it straight\b(?! (?:to|at|into|past|through))|\bto the credit\b|\b(ball|delivery) is (a )?(solid|steady|strong|firm)\b|\b(flicked|pulled|swept|clipped|cut) (drive|cut|pull|sweep|flick)\b|\bthe (boundary|single|run|shot) is an? (four|six|boundary|single|run)\b|, runs, |\bdefends? it to (a|the) fielder\b/.test(
      l,
    )
  )
    return 'that is not cricket talk';
  if (
    batter &&
    new RegExp(
      `\\b${batter}(?: \\w+ly)? (?:runs?|rac(?:es|ed)|dash(?:es)?|scampers?|jogs?|trots?|hurries|sprints?|charges?) (?:to|towards?|into|through) (?:the )?(?:(?:off|leg|on)[- ]?side|(?:deep |extra )?covers?|point|mid|long|square)`,
      'i',
    ).test(line)
  )
    return 'the ball goes there, not the batter';
  if (b.runsBat + b.extras === 0 && bowler && new RegExp(`\\b(?:cuts?|slash(?:es)?)\\b.*\\bto ${bowler}\\b`, 'i').test(line))
    return 'a cut goes square on the off side';
  if (
    batter &&
    new RegExp(`\\b${batter}(?: \\w+ly)? runs it out\\b|^to (?:the )?[\\w-]+(?: [\\w-]+)?, (?:and )?${batter}\\b`, 'i').test(line)
  )
    return 'that is not cricket talk';
  if (bowler && new RegExp(`^(?:${bowler} ?)+['’]s (?:ball|delivery), `, 'i').test(line)) return 'that is not a sentence';
  if (
    !b.wicket &&
    bowler &&
    new RegExp(`\\b${bowler} (?:\\w+ly )?(?:holds?|held|catches|grabs|takes) (?:it|the ball|on)\\b`, 'i').test(line)
  )
    return 'that sounds like a catch, and nobody was out';
  if (bowler && new RegExp(`\\b${bowler} stays put\\b`, 'i').test(line)) return 'that is not cricket talk';
  if (b.runsBat > 0 && b.runsBat < 4 && /\bno need to run\b/.test(l)) return 'they ran for it';
  if (
    (b.extraType === 'wd' || b.extraType === 'nb') &&
    b.runsBat === 0 &&
    batter &&
    new RegExp(`\\b(?:run|extra|one) for ${batter}\\b`, 'i').test(line)
  )
    return 'an extra is not the batter’s run';
  if (
    (b.extraType === 'wd' || b.extraType === 'b' || b.extraType === 'lb') &&
    /['’]s (\w+ )?(pull|drive|cut|flick|sweep|slog|shot|hit)\b/.test(l)
  )
    return 'the bat did not touch it';
  if (b.runsBat === 1 && /\bback for (an?|one|the) (\w+ )?(single|run)\b/.test(l)) return 'they come back for a second run, not for one';
  if (
    b.runsBat === 6 &&
    /\bthrough (the )?(gap|covers?|infield|field|leg side|point|(square|fine) leg|third man|(mid|long)-?o(n|ff))\b|\bpast the (fielders?|man|men|infield)\b/.test(
      l,
    )
  )
    return 'a six goes over the field, not through it';
  if (b.runsBat === 6 && !/\b(six|sixer|maximum|stands?|crowd|ropes?|ground|park)\b/.test(l)) return 'a six must be called a six';
  if (/\b(jog|trot|stroll|walk|amble)\w*\b[^.!?]{0,20}\b(quick|swift|hard|sharp|brisk|rapid)\b/.test(l) && b.runsBat < 4 && !b.wicket)
    return 'nobody trots in a hurry';
  if (bowler && new RegExp(`\\b${bowler} (?:\\w+ly )?(?:leaves (?:it|that|the ball)|lets it go)\\b`, 'i').test(line))
    return `${b.bowler} was bowling, not batting`;
  if (b.extraType === 'nb' && /\b(too far|steps?|goes|is) (too far )?back\b/.test(l)) return 'he overstepped: his foot was too far forward';
  if (
    (b.extraType === 'wd' || b.extraType === 'nb') &&
    batter &&
    new RegExp(`\\b${batter} (?:will not|won['’]t|is not|isn['’]t) (?:be )?(?:happy|pleased|amused)\\b`, 'i').test(line)
  )
    return 'an extra is bad news for the bowler, not for the batter';
  if (
    b.runsBat === 0 &&
    !b.extraType &&
    /\b(to|at) (the (man|fielder) at )?(cover|point)\b.*\b(pushes|taps|plays|rolls|pats|sends) it back\b/.test(l)
  )
    return 'it went to the side or back to the bowler, not both';
  if (
    /\b(the ball|it) (sprints|jogs|trots|strolls|scampers|hustles|walks|dashes|hurries|taps|pushes|nudges|flicks|drives|pulls|sweeps|punches|steers|guides|lofts|chips)\b(?! (it|him|the))/.test(
      l,
    )
  )
    return 'people do that, not the ball';
  if (/\bon one knee\b/.test(l) && /\b(cuts?|pulls?|hooks?|flicks?|glances?|nudges?|punch(es)?|steers?|guides?)\b/.test(l))
    return 'on one knee he sweeps';
  if (
    /\bstraight (back )?past (the bowler|\w+)[.!]/.test(l) &&
    bowler &&
    new RegExp(`\\bpast (?:the bowler|${bowler})[.!]`, 'i').test(line) &&
    [...placesIn(line)].some((p) => !/^(mid|long)o/.test(p))
  )
    return 'it went square or straight, not both';
  if (/\bthe pitch (taps|hits|plays|pushes|drives|meets)\b/.test(l)) return 'the pitch does not play';
  if (/\bcatch(es)? it, and (\w+ ){0,2}catch\b|\bgets on top of it, pulls it down\b/.test(l)) return 'that is not cricket talk';
  if (/\bleaves? (it|the ball|that)\b[^.!?]*\b(taps|pushes|blocks|plays|defends|sends|drives|works|guides|nudges) (it|that)\b/.test(l))
    return 'he left it, or he played it';
  if (
    /\bstraight drive\b[^.!?]*\bmid-?wicket\b/i.test(line) ||
    (/\bhard and straight\b/.test(l) && (/\bmid-?wicket\b/i.test(line) || /\b(square|fine) leg\b/.test(l)))
  )
    return 'it went square or straight, not both';
  if (/\bleg[- ]slip\b/.test(l) && b.runsBat > 1) return 'a ball that goes to a slip does not reach the rope';
  if (b.runsBat + b.extras === 0 && /\bto the keeper\b/.test(l) && /\b(fends?|blocks?|defends?|plays?|pushes|taps?|drives?)\b/.test(l))
    return 'he played it, so it did not go through to the keeper';
  if (b.runsBat > 0 && /\b(fence|boundary|ropes?) (can't|cannot) stop\b|\bup the ground\b|\bfielder in the (stands?|crowd)\b/.test(l))
    return 'that is not cricket talk';
  if ((b.extraType === 'lb' || b.extraType === 'b') && b.extras === 1 && /\b(single|run|one) and an? (leg bye|bye|extra)\b/.test(l))
    return 'it was one run, not two';
  if (batter && new RegExp(`\\b(?:tight|accurate) from ${batter}\\b`, 'i').test(line)) return `${b.batter} was batting, not bowling`;
  if (/\b(sweeps|punches|slices) it (off|from) (the|his) (pads?|hips?|toes|legs)\b/.test(l)) return 'that shot is not played off the pads';
  if (
    /\bbowls? it (very )?straight\b|\bstraight (ball|delivery|one)\b|\bdelivery (stays?|is|goes) (just |well |too )?(outside|wide)\b/.test(
      l,
    ) &&
    b.extraType !== 'wd'
  )
    return 'it mentions what kind of delivery it was';
  if (b.wicket) {
    if (
      b.wicketKind === 'run out' &&
      bowler &&
      new RegExp(`\\b${bowler}(?: \\w+ly)? celebrates (?:the|his|a) (?:\\w+ )?wicket\\b`, 'i').test(line)
    )
      return 'a run out is not the bowler’s wicket';
    if (/\bruns out to\b|\brattled out\b|\bclean sweep\b|'s (\w+ )?run\b(?! out)/.test(l)) return 'that is not cricket talk';
    if (b.wicketKind === 'run out' && bowler && new RegExp(`\\b${bowler}['’]s (?:\\w+ )?(?:wicket|dismissal|strike)\\b`, 'i').test(line))
      return 'a run out is not the bowler’s wicket';
    if (b.wicketKind === 'stumped' && /\b(holds|held|pouches|grabs) (it|on)\b/.test(l)) return 'the batter was stumped, not caught';
    if (
      b.wicketKind !== 'bowled' &&
      b.wicketKind !== 'run out' &&
      b.wicketKind !== 'stumped' &&
      /\bfinds? the (stumps|timber)\b|\b(off|leg|middle)[- ]?stump (is|was|gets) \w+|\bstumps (are|were) (\w+ )?(hit|rattled|shattered|broken)\b/.test(
        l,
      )
    )
      return `the batter was ${b.wicketKind}`;
  }
  return null;
}

/** Why this line can't be shown for this ball, or null if it's fine. */
export function whyRejected(line: string, b: Ball): string | null {
  if (/[^\p{Script=Latin}\p{P}\p{N}\p{Zs}+=]/u.test(line) || /[#*_{}[\]<>|]|\b(style|result|batter|bowler):/i.test(line))
    return 'it has symbols, or repeats the instructions';
  const words = line.split(/\s+/).filter(Boolean).length;
  if (words < 3 || words > 30) return 'it is not one short line';

  const runs = new Set([b.runsBat, b.extras, b.runsBat + b.extras]);
  const number = (wordsToDigits(line).match(/\d+/g) ?? []).find((n) => !runs.has(Number(n)));
  if (number) return `the number ${number} is not in the facts`;
  const name = otherName(line, b);
  if (name) return `"${name}" is not in the facts`;

  // "mid-wicket" is a place on the field, not a wicket
  const l = line
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\b(deep |short )?(mid|square)[- ]?wicket\b/g, 'the leg side')
    // The batter "drops it into the gap": that is a shot. And every run does go on the total.
    .replace(/\bdropped (softly |gently |down )?(into|in) (the )?(off|leg|on|gap|covers|space)\b/g, 'played $2 the $4')
    .replace(
      /\b(drops?|dropped) (it|this|that|the ball) (softly |gently |down )?(into|to|at his feet|in front|with soft hands)\b/g,
      'plays it $4',
    )
    .replace(b.wicketKind === 'bowled' ? /\bstumps? (is |are |goes |go |flies )?out of the ground\b/g : /(?!)/g, 'stumps')
    .replace(
      b.runsBat + b.extras > 0 ? /\b((one|1) (more |extra )?|more |added )?(to|on) (the|their) (total|score|tally)\b/g : /(?!)/g,
      ' added ',
    );
  // "to finish the over" is fine when it does. ("Over the ropes" isn't about an over.)
  const endsOver = b.legal && b.ballInOver === 6;
  if (
    /\b(this|the) over\b|\b(a|an|that|his) (\w+ )?over(?= *([.,!?;:]|$)| (from|by|of|so|for)\b)/.test(l) &&
    !(endsOver && /\b(ends?|end of|finish(es)?|closes?|rounds? off|wraps? up|completes?|seals?) (this |the )?over\b/.test(l))
  )
    return 'it talks about other balls';
  for (const [what, re] of UNKNOWABLE) if (re.test(l)) return `it mentions ${what}`;

  // Runs
  const offBat = b.runsBat,
    all = b.runsBat + b.extras;
  const ran = b.extraType === 'b' || b.extraType === 'lb' ? b.extras : b.runsBat;
  const saysSix = /\b(six|sixer|maximum)\b/.test(l);
  if (saysSix && offBat !== 6) return 'it was not a six';
  const rope = offBat >= 4 || (ran >= 4 && offBat === 0) || (b.extraType === 'wd' && b.extras === 5); // four byes, five wides
  if (/\b(four|fours)\b/.test(l) && offBat !== 4 && ran !== 4) return 'it was not a four';
  if (/\b(boundary|fence|ropes?|in(to)? the (stands?|crowd)|out of the (ground|park))\b/.test(l)) {
    if (!rope) return 'it did not reach the boundary';
    if (offBat === 6 && !saysSix && /\b(boundary|fence)\b/.test(l)) return 'a six must be called a six';
    if (
      offBat === 4 &&
      /\b((over|clear(s|ed|ing)?) the ([\w-]+ ){0,2}(ropes?|boundary|fence)|on the full|in(to)? the (stands?|crowd)|out of the (ground|park))\b/.test(
        l,
      ) &&
      !/\b(bounc|trickl|roll|dribbl|skim|skid|bobbl)\w*\b/.test(l)
    )
      return 'it was a four, not a six';
    if (
      offBat === 6 &&
      /\b(?<!over )to the (ropes?|boundary|fence)\b|\breach(es|ed)? the (ropes?|boundary|fence)\b|\b(finds?|found|hits?) the (ropes?|fence)\b/.test(
        l,
      )
    )
      return 'a six goes over the rope in the air';
  }
  if (offBat >= 4 && ranIt(l, line, b)) return 'the ball reached the boundary, so nobody ran';
  // One wide: nobody ran. ("Menon walks across for an extra run", "Ishaan scoots a single")
  if (b.extraType === 'wd' && /\bsingles?\b/.test(l)) return 'a wide is an extra, not a single';
  if (b.extraType === 'wd' && all === 1) {
    const who = anyOf(parts(b.batter, b.nonStriker));
    if (
      new RegExp(
        `\\b(?:they|both|the batt(?:er|ers|smen|sman)|he|${who})(?: \\w+ly)? (?:scoot|walk|stroll|rac|run|jog|trot|dash|scamper|cross|steal|hustl|scurr|hurr)\\w*\\b(?! (?:past|away from|after))`,
        'i',
      ).test(line)
    )
      return 'nobody runs on a wide';
    if (/\band (he )?(gets|scores|takes|picks up) (a|one) (run|single)\b/.test(l)) return 'a wide is not the batter’s run';
    if (/\bthe batt(er|sman) (adds|gets|takes|earns|collects|picks up|has)\b/.test(l)) return 'a wide is not the batter’s run';
  }
  if (
    /\bholds? \w+'s bat\b|\btaps? the pitch\b|\b(nudges a (\w+ )?nudge|taps a (\w+ )?tap)\b|\b(runs?|two|three) (is|are) up\b|\bthey make (one|two|three)\b|^from \w+!|^the (drive|cut|pull|flick|sweep) (through|to|past|over)\b|\b(play|shot|work) by \w+, runs\b|\bthe bowler's end\b(?=[.!]?$)|\bthe ball holds firm\b|, and the boundary[.!]?$|\b(cuts?|drives?|pulls?|flicks?|plays?|pushes) and covers\b|\b(finds?|beats?) no (man|one|body)\b|\b(boundary|rope|fence|ropes) (is|are) in sight\b|\ball but (gone|out|bowled|over)\b|\bthe run adds up\b|\boutside the box\b|\bout of the gate\b|\bruns in the air\b|\bthe fielder's sight\b|\bmakes? it to (the )?(deep )?(long-?o\w+|mid-?o\w+|point|cover|leg side|third man|(fine|square) leg)\b|\b(calmly|lazily|casually) (hurr|rac|dash|sprint|scoot|hustl|rush)\w*/.test(
      l,
    )
  )
    return 'it does not make sense';
  if (/\b(close|narrow) (shave|escape|call)\b|\bnear miss\b|\bnarrowly\b/.test(l)) return 'the data has no near miss';
  if (
    offBat >= 2 &&
    /\b(straight|right|directly|back) (to|at) (the )?(fielder|man|bowler|(mid|long)-?o(n|ff)|third man|fine leg|(extra )?covers?|point|gully|slips?|square leg|leg side)\b/.test(
      l,
    )
  )
    return 'a fielder had it, so they could not run that many';
  if (offBat === 6 && /\b(nudg(es|ed)|dabs?|dabbed|tuck(s|ed)|pat(s|ted)|taps?|tapped|blocks?|defends?)\b/.test(l))
    return 'nobody hits a six like that';
  if (
    offBat === 6 &&
    /\balong the (ground|turf|grass|carpet|floor)\b|\b(one|first|on the) bounce\b|\b(roll|trickl|dribbl|skim)\w*\b/.test(l)
  )
    return 'a six goes over the rope in the air';
  if (
    RUN_CLAIMS.some(
      ([re, n]) =>
        re.test(
          l.replace(/\b(no|(not|without|never) (a|an)|no chance of a|denies? (him |them )?(a|the)) (\w+ )?(single|run|double)\b/g, ' '),
        ) && !runs.has(n),
    )
  )
    return 'it gives the wrong number of runs';
  if (/\b(dot|no runs?|scoreless)\b/.test(l) && all > 0) return 'runs were scored';
  if (/\brotat\w+ (the )?strike\b|\bstrike (rotating|turning over|ticking over)\b/.test(l) && ran % 2 === 0)
    return 'the batters did not change ends';
  if (/\bkeep(s|ing)? (the |his )?strike\b(?! rotat)/.test(l) && (ran % 2 === 1) !== endsOver)
    return 'the other batter faces the next ball';
  if (/\b(two|three) run it is\b/.test(l)) return 'it is "two runs"';
  if (/['’]s pitch\b|\b(pitcher|home run|inning|bunts?|strikeout)\b/.test(l)) return 'that is baseball, not cricket';
  if (/\b(one|1|single|extra|another) runs\b/.test(l)) return 'it is "one run", not "one runs"';
  if (/\bwe (get|take|score|pick|run|add|have)\b|\bour (way|side|team|boys)\b|\bfor us\b/.test(l))
    return 'the commentator is not on a side';
  if (
    offBat > 0 &&
    /\b((plays?|swings?|swishes) and miss(es)?|miss(es|ed)( it| the ball)?\b(?! (the )?(fielder|man))|beaten|beats the bat|past the (bat|edge)|leaves (it|the ball)|lets it go|defends?|blocks?)\b/.test(
      l,
    )
  )
    return 'the batter hit it for runs';
  // An edge needs the ball to have touched the bat: runs off it, or a catch.
  if (/\b(edge[sd]?|edging|nick(s|ed)?|snick(s|ed)?|feather(s|ed)?)\b/.test(l) && !(b.wicket ? b.wicketKind === 'caught' : offBat > 0))
    return 'there was no edge';
  if (
    (b.extraType === 'wd' || b.extraType === 'b' || b.extraType === 'lb') &&
    /\b(driv(es|en)|pull(s|ed)|flick(s|ed)|smash(es|ed)|crunch(es|ed)|launch(es|ed)|nudg(es|ed)|tuck(s|ed)|punch(es|ed)|swept|sweeps|glanc(es|ed)|slog(s|ged)|clip(s|ped)|steer(s|ed)|cracked|hammer(s|ed)|off the bat)\b/.test(
      l,
    )
  )
    return 'the bat did not touch it';

  const bowler = anyOf(parts(b.bowler)),
    batter = anyOf(parts(b.batter)),
    adverb = '(?: \\w+ly)?';
  // On a wide or a bye the bat did nothing: "Kabir scoots it to deep mid-wicket". ("Shah helps it round off his pads" is a leg bye.)
  if (b.extraType && b.extraType !== 'nb') {
    if (/\b(middles|middled|(face|middle|edge|toe) of the bat)\b/.test(l)) return 'the bat did not touch it';
    const played =
      batter &&
      new RegExp(
        `\\b${batter}${adverb} (?!(?:leaves?|lets?|watch|sees|miss|ignores|allows|gets|has|had|takes|gives|judges|calls)\\w*\\b)\\w+(?:s|ed) (?:it|that|this|the ball|one)(?: \\w+(?:ly|ing))? (?:to|off|through|past|over|a?round|into|towards?|down|behind|between|away|fine|square|wide|beyond)\\b`,
        'i',
      ).test(line);
    if (played && !(b.extraType === 'lb' && /\b(pads?|thigh|body|hip|knee|boot|toe|shin|leg stump)\b/.test(l)))
      return 'the bat did not touch it';
  }
  const slip = roles(l, line, b, bowler, batter);
  if (slip) return slip;
  const nonsense = fieldSense(l, line, b, batter, bowler);
  if (nonsense) return nonsense;

  // Wickets
  if (b.wicket) {
    // "bowled by Nair" says how he got out only if that is how he got out; otherwise it says who bowled.
    const kinds = Object.keys(KIND_WORDS).filter(
      (k) =>
        (KIND_WORDS[k].test(l) || (k === 'bowled' && b.wicketKind === 'bowled' && /\bbowled\b/.test(l))) &&
        !(k === 'bowled' && /\bcaught and bowled\b/.test(l) && b.fielder === b.bowler),
    );
    if (b.wicketKind === 'run out' && /\brun out\b/.test(l)) kinds.splice(0, kinds.length, 'run out'); // a run out breaks the stumps too
    if (b.wicketKind && kinds.some((k) => k !== b.wicketKind)) return `the batter was ${b.wicketKind}`;
    if (!kinds.length && !OUT_WORDS.test(l) && !(batter && new RegExp(`\\b(gets?|got|has) ${batter}\\b`, 'i').test(line)))
      return 'it does not say the batter is out';
    if (b.wicketKind && HOW_OUT[b.wicketKind]?.test(l) === false) return `it does not say how he was out (${b.wicketKind})`;
    if (
      b.wicketKind === 'stumped' &&
      b.fielder &&
      new RegExp(`\\b${anyOf(parts(b.fielder))}['’]?s? stumps\\b(?! (?:him|${batter}))`, 'i').test(line)
    )
      return 'the stumps are not the keeper’s';
    if (b.wicketKind === 'caught' && /(?<!\b(not|n't|never) )\bmiss(es|ed)?\b/.test(l)) return 'the batter was caught';
    const catcher = b.fielder && b.fielder !== b.bowler ? anyOf(parts(b.fielder).filter((x) => !parts(b.bowler).includes(x))) : null;
    if (catcher && new RegExp(`\\b${catcher}${adverb} (?:bowls|bowled|delivers|steams in|traps|beats)\\b`, 'i').test(line))
      return `${b.bowler} was bowling, not ${b.fielder}`;
    if (
      b.wicketKind === 'run out' &&
      catcher &&
      bowler &&
      (/\b(peach|jaffa|beauty of a (ball|delivery))\b/.test(l) ||
        new RegExp(
          `\\b${bowler}${adverb} (?:strikes(?! a )|takes (?:the|a|his) (?:\\w+ )?wicket|(?:gets|has|claims) (?:his man|him|${batter}|the wicket))\\b`,
          'i',
        ).test(line))
    )
      return 'a run out is not the bowler’s wicket';
    if (
      b.wicketKind === 'run out' &&
      bowler &&
      b.fielder &&
      b.fielder !== b.bowler &&
      new RegExp(
        `\\b${bowler}(?:['’]s)?(?: \\w+)? (?:finds?|hits?|breaks?|shatters?|rattles?|knocks?) (?:over |down |back )?(?:the |his )?(?:stumps|bails|timber|woodwork)\\b`,
        'i',
      ).test(line)
    )
      return `${b.fielder} hit the stumps, not the bowler`;
    const by = /\b(?:caught|taken|held|pouched|stumped|run out|thrown|throw|catch) (?:\w+ )?(?:by|from) (\p{L}+)(?: (\p{L}+))?/iu.exec(
      line,
    );
    if (catcher && new RegExp(`\\b${catcher}${adverb} (?:takes|gets|has|claims) (?:the|a|his) (?:\\w+ )?wicket\\b`, 'i').test(line))
      return `the wicket is ${b.wicketKind === 'run out' ? 'nobody’s' : `${b.bowler}’s`}, not ${b.fielder}’s`;
    if (
      by &&
      !parts(b.fielder ?? b.bowler).some((p) => [by[1], by[2]].some((x) => x?.toLowerCase() === p.toLowerCase())) &&
      !/^(the|a|an|his)$/i.test(by[1])
    )
      return 'someone else took it';
  } else if (
    /\b(out|wicket|dismiss\w*|(hits?|clips?|into) (the |his )?(\w+ )?stumps?|bowled him|clean bowled|castled|caught|lbw|stumped|run out|departs|has to go|gone|(has|gets?|got) his man)\b/.test(
      l.replace(HARMLESS_OUT, ' ').replace(/\bno wicket\b/g, ' '),
    )
  )
    return 'there was no wicket';

  // Extras
  if (/\bwides?\b/.test(l.replace(/\bwide (of|on|past|outside|and handsome)\b/g, ' ')) && b.extraType !== 'wd') return 'it was not a wide';
  if (/\b(no[- ]?ball|free hit|oversteps?|overstepped)\b/.test(l) && b.extraType !== 'nb') return 'it was not a no-ball';
  if (/\bleg[- ]?byes?\b/.test(l) ? b.extraType !== 'lb' : /\bbyes?\b/.test(l) && b.extraType !== 'b') return 'they were not byes';
  if (b.extraType === 'nb' && !/\bno[- ]?ball\b|\bfree hit\b|\boverstep/.test(l)) return 'it does not say it was a no-ball';
  if (b.extraType === 'wd' && !/\b(wide|extra|stray(s|ed)?|down the leg|wayward|gift\w*|freebie)\b/.test(l))
    return 'it does not say it was a wide';

  // Who did what: the bowler doesn't hit the ball, the batter doesn't bowl it.
  if (
    bowler &&
    new RegExp(
      `\\b${bowler}${adverb} (smash(es|ed)|driv(es|en)|pull(s|ed)|launch(es|ed)|sweeps|swept|flick(s|ed)|nudg(es|ed)|defend(s|ed)|block(s|ed)|edg(es|ed)|tuck(s|ed)|punch(es|ed)|glanc(es|ed)|slog(s|ged)|clip(s|ped)|steer(s|ed)|loft(s|ed)|hammer(s|ed)|crunch(es|ed)|is (out|bowled|caught|stumped|trapped)|departs|walks (back|off)|hits (it|a|that|for|one)|takes (a|the) (single|run)|(runs|jogs|sprints|scampers|crosses) (a|one|two|three|the|for|through))\\b`,
      'i',
    ).test(line)
  )
    return `${b.bowler} was bowling, not batting`;
  // Runs belong to the batters: not to the bowler, not to a fielder.
  const theirs = ['fielders?', 'keeper', 'bowler', ...(bowler ? [bowler] : [])].join('|');
  if (
    new RegExp(
      `\\b(?:${theirs})(?: [\\w-]+){0,4},?(?: but| and)?(?: can| could)?(?: only| just)* (?:gets?|takes?|manages?|steals?|scampers|scores?|picks? up) (?:only |just )?(?:an? |the )?(?:\\w+ )?(?:single|runs?|couple|one|two|three)\\b`,
      'i',
    ).test(line)
  )
    return 'the batters take the runs, not the fielding side';
  if (
    bowler &&
    new RegExp(
      `(?<!\\bno )\\b(?:runs?|single|couple|four|six|boundary) (?:for|to) ${bowler}\\b|\\bstrike (?:with|to|for) ${bowler}\\b|\\b${bowler}(?:['’]s)?(?: \\w+)? (?:is |gets )?rewarded\\b(?=.*\\bruns?\\b)|\\b${bowler}(?:['’]s)? (?:pads?|bat|edge|toes?|defen[cs]e|stroke|drive|shot|footwork|innings)\\b`,
      'i',
    ).test(line)
  )
    return `${b.bowler} was bowling, not batting`;
  if (
    b.extraType === 'wd' &&
    b.extras === 1 &&
    (/\b(sneaks?|steals?|jogs?|runs|takes?|pinch(es)?) (through )?(for )?(a|one|the|an) (\w+ )?(run|single|bye|one)\b|\b(scamper|sneak|dash|scurr|hustl|trot|sprint|scrambl)\w*\b|\b(they|both|batters?|batsmen|pair) (run|cross|jog|race|change|swap|come|go)\b|\b(other|far|striker's) end\b|\b(change|swap|switch)(s|es)? (ends|over)\b|\bcross(es)? (over|for)\b/.test(
      l,
    ) ||
      (batter && new RegExp(`\\b${batter}${adverb} (?:runs|races|crosses|jogs|hurries|rushes|darts|charges)\\b`, 'i').test(line)))
  )
    return 'nobody ran: the extra is for the wide';
  // An extra is an extra: not on a run off the bat, and byes are nobody's runs.
  if (!b.extraType && /\b(an?|the|one|easy|free) (easy |free )?extras?\b(?! (cover|effort|bit|special|time|care|second|yard))/.test(l))
    return 'there was no extra';
  if (b.extraType && b.extraType !== 'nb' && batter) {
    if (
      new RegExp(
        `\\b${batter}${adverb} (?:hits?|taps|works|guides|pushes|cuts|dabs|chips|slices|strikes|whacks|places|finds|chops|knocks|turns|squeezes)\\b(?! (?:nothing|only|air|and|at)\\b)`,
        'i',
      ).test(line)
    )
      return 'the bat did not touch it';
    if (
      b.extraType === 'wd' &&
      bowler &&
      new RegExp(
        `\\btoo wide for ${bowler}\\b|\\b(?:earns?|earning|gives?|giving|gifts?|gifting|hands?|handing) ${bowler} (?:a|an|one) `,
        'i',
      ).test(line)
    )
      return 'the extra goes to the batting side';
    if (
      new RegExp(
        `\\b(?:gives?|giving|gifts?|gifting|hands?|handing|earns?|earning) ${batter} (?:a|an|one|the) |\\b${batter}\\b[^.!?]*\\bscoring a\\b|\\b(?:runs?|single|one) (?:for|to) ${batter}\\b|\\b${batter}(?:['’]s)? (?:first |free |easy )?(?:run|single)\\b|\\bcredit\\w*(?: \\w+){0,2} (?:to|with) ${batter}\\b|\\b${batter}${adverb} (?:gets?|picks? up|collects?|earns?|adds?|scores?|bags?|pockets?|grabs?|takes?|claims?|has) (?:only |just |another )?(?:an?|one|the|his) ?(?:\\w+ )?(?:run|single|one)?\\b(?! (?:step|look|swing|swipe|big|stride|moment|bye|leg))|\\bto (?:his|${batter}['’]?s?) (?:name|score|total|tally|account)\\b`,
        'i',
      ).test(line)
    )
      return b.extraType === 'wd' ? 'a wide is not the batter’s run' : 'byes are not the batter’s runs';
  }
  if (
    batter &&
    new RegExp(
      `\\b${batter}${adverb} (bowls|delivers|steams in|runs in|charges in|gets (his man|him)|strikes!|has his man|traps|takes the wicket|gives (him )?nothing away)\\b`,
      'i',
    ).test(line)
  )
    return `${b.batter} was batting, not bowling`;
  const odd = oddWord(line, parts(b.batter, b.nonStriker, b.bowler, b.dismissed, b.fielder));
  return odd ? `"${odd}" is not a plain cricket word` : null;
}

export const lineMatchesBall = (line: string, b: Ball) => whyRejected(line, b) === null;
