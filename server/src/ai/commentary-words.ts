import { VOICE } from './commentary-voice.js';

/**
 * The words an AI commentary line may use, besides the players' names: the plain words of
 * the lines judged right (test/fixtures) and the usual ones for a shot, a run and a wicket.
 * A small model slips in things nobody told it ("six on the rooftop", "the right-hand man",
 * "no run on the clock"), and no list of forbidden words can hold them all. A line with any
 * other word is written again. Regular endings count as the same word.
 */
const PLAIN = new Set(
  `
gather halt leisurely remove
a across add admire after against ahead air alert alive all almost alone along amble an angle answer any are arm
around as asks at athletic attack authority awarded away back backward bails ball bang bat batsman batter battle beat
beautiful beauty before behind belt belter best big bit blade blast blaze blinder block blood bludgeon board boom both
bounce boundary bowl bowler breakthrough brilliant bring brisk build bullet burst but by bye call calm can cannot
careful caress carry carves catch caught caution cautious celebrate celebration chance charge cheer chip chord class
classy clean clear clever clip close clubs collect colossal come complete composed confident connect control corner
costly couple cover crack crash creams crease cricket crisp cross crowd crucial cut dab dances dash death deep defence
defend defensive deflect deft delicately delight delightful deliver delivery deny depart deposit dig direct discipline
dismissal dismissed dispatch diving do done dot down drags drama dream dribble drift drill drive driven dropped drops
duel dump ease easily easy edge effort elegant else end enough erupt event everybody everyone excellent execution
extra eye face fails far feet fence fend ferocious field fielder fierce filled find fine finish fire firm first fist five
flair flash flat flick float floor fly foot for force forward found four free from front full furious gap gasps gentle
gently get getaway giant gift given gives glance glide glorious glove go gobble gone good gorgeous grab great groove
ground guide hammered hammers hand handsome happy hard harmlessly has have he head hear heave helps here high him
himself hip his hit hoist hold home how huge hurry hustle impact in infield inner innings inside into is it jog joy
jump just keep keeper kiss knock lash late launch lbw lean leap leave left leg let lift light lightning like line loft
long look loop loose lose lovely low magnificent maintain majestic make man manage manoeuvre mark massive meets mid
middle mighty miles miss mistakes mix moment monster more most mount moves moving muscles nail need nerve nice no
nobody none not nothing nudge of off offer offside oh on one open opposite options other out outer outfield outside
over overstepped oversteps pad pair park partner pass past pat patience patient perfect pick pierce pinch pitch place
placement play plumb pocket point pounce power powerful praise precise precision press pressure progress pull pump
punch purchase pure push put question quick quiet race rattle reach ready region relaxed relief remains required
respect response rest return reverse rifles right ring rip roar rock roll room rope rotate round rue run rush safe
sail scamper scoop scoot score scrape scurry second secure sees send sensational sent serve set settle shake sharp
shattered shocker short shot show shuffle side sigh silky simple single six skim skip sky slam slap slash slice slide
slip slog slot smart smash smile smooth smother sneak soar soft solid solitary space spank speed splendid split spray
sprint square squeezes stand standard stationary stay steady steal steer step still stop straight straightforward
stray stretch strike striker stroke stroll strong struck struggling stump stunned stunning style stylish sublime
sumptuous superb sure swat sweep sweeper sweetly swift swing swipe swivel take taken tall tame tap team tense tension
terrible terrific that the their them then there they thick thigh thinking third this thrash thread three thrilled
through throw thump thunderous tidy tight tighten timber timed timing to toe together too top total touch tough
absolute aggressive aim amazing anyone anywhere aside attempt batsmen beam bend bold casual change check claim comfortable content cool decide
delicate earn fantastic fast footwork forceful frustrated graceful handle heavy hesitate hook impossible intercept lazy lunge made marvelous
masterful met mind neat pause planted plenty quicker quite react reaction reflexes retrieve reward safety satisfied saunter save scramble search
sheer shift shoot shout simply slow small smack snap snatch spectacular spot spring stride tremendous triumph unstoppable went whip whoosh within without zoom
towards towering tracer track trapped trickle tricky trot try tucked tucks turf turn two unable unbelievable under
undone up uppish uses vain very walk wallop wander wants warm was watch watchful way well whack what where whips
wicket wicketkeeper wide will win with won work wow wrist wristy yes
`
    .trim()
    .split(/\s+/)
    .concat(
      Object.values(VOICE)
        .flat()
        .join(' ')
        .replace(/\{\w\}/g, ' ')
        .toLowerCase()
        .match(/\p{L}+/gu)!,
    ),
); // and those of the written lines

/** "hurries" is "hurry", "tapped" is "tap", "racing" is "race", "makes" is "make". */
function isPlain(w: string): boolean {
  if (PLAIN.has(w)) return true;
  return ['ing', 'ied', 'ies', 'ed', 'es', 'ly', 's', 'd'].some((end) => {
    if (!w.endsWith(end) || w.length - end.length < 2) return false;
    const base = w.slice(0, -end.length);
    return (
      PLAIN.has(base) ||
      (end[0] === 'i' && end !== 'ing' && PLAIN.has(`${base}y`)) ||
      (/^(ing|ed)$/.test(end) && (PLAIN.has(`${base}e`) || (base.at(-1) === base.at(-2) && PLAIN.has(base.slice(0, -1)))))
    );
  });
}

/** The first word of the line that isn't a plain one or one of the names, or null. */
export function oddWord(line: string, names: string[]): string | null {
  const own = new Set(names.map((n) => n.toLowerCase()));
  const words =
    line
      .toLowerCase()
      .replace(/’/g, "'")
      .replace(/\b(ca|wo)n't\b/g, 'can')
      .replace(/n't\b/g, '')
      .replace(/'\p{L}{1,2}\b/gu, '')
      .match(/\p{L}+/gu) ?? [];
  return words.find((w) => !own.has(w) && !isPlain(w)) ?? null;
}
