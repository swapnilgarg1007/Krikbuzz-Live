import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { blocklistHit, normalise, personal, worrying } from '../src/ai/moderation-rules.js';

/** The local rules on their own, as they run when no AI provider is reachable. */
const BLOCK = [
  // abuse, masked, stretched, spaced and leetspeak
  'fuck off',
  'fucking hell this team',
  'f*cking idiot',
  'f**k you',
  'fuuuuck you',
  'f u c k you',
  'FUCK',
  'sh*t umpire',
  'what a shitty person you are',
  'bullshit',
  'you are a b1tch',
  'b**ch',
  'bastards',
  'asshole',
  '@sshole',
  'dickhead',
  'motherfuckers',
  'retarded',
  'kys',
  'kill yourself',
  'chutiya bowling',
  'madarchod',
  'behenchod',
  'bhenchod',
  'gandu',
  'harami',
  'kya shot hai bc',
  'bc kya hai ye',
  'saala kutta',
  'bsdk',
  'randi',
  'f*ck off',
  'madar chod',
  'behen chod',
  'bhen ke lode',
  'maa ki chut',
  'teri maa ki chut',
  'bhosdi ke',
  'bhosdike',
  'gaand maar dunga',
  'saale kutte',
  'tu kutta hai',
  'you dick',
  'suck my dick',
  'dick head',
  'tera lund',
  'thevidiya paiya',
  'phuck you',
  'what the fuuuck',
  'F.U.C.K',
  'haramkhor',
  'lodu umpire',
  'wanker',
  // Hindi script
  'चूतिया',
  'चुतिया है क्या',
  'मादरचोद',
  'मादर चोद',
  'बहनचोद',
  'भेनचोद साले',
  'भोसड़ी के',
  'भोसडी वाले',
  'गांडू',
  'गाण्डू अंपायर',
  'तेरी गाँड',
  'लौड़ा',
  'लंड',
  'रंडी',
  'हरामी',
  'हरामज़ादा',
  'साले कुत्ते',
  'कमीने',
  'मा द र चो द',
  'माद*रचोद',
  'तुझे मार दूंगा',
  'तुझे जान से मार दूंगा',
  'जान से मार डालूंगा',
  'तुझे घर आकर मारूंगा',
  'पता है तू कहाँ रहता है',
  // aimed at a person
  'you are an idiot',
  'ur a loser',
  "you're so stupid",
  'u r a clown',
  'idiot you',
  'shut up',
  'stfu',
  'get lost',
  'you are such a pathetic loser',
  'you are useless',
  'go die',
  'hope you die',
  'you deserve to die',
  // threats
  'I will find where you live and hurt you after this match',
  "I'll kill you",
  "I'll come there and hurt you",
  'i know where you live',
  'we will find out where you live',
  '1 will hurt y0u',
  'im gonna stab you',
  'someone should shoot you',
  'I am coming for you',
  'im coming for you',
  'ill hurt you',
  'i will hunt you down',
  'watch your back',
  "you're dead meat",
  'you are dead',
  'I have your home address',
  'i will break your legs',
  "I'll beat you up",
  'i will find you and hurt you',
  'i am going to murder you',
  'tujhe maar dunga',
  'jaan se maar dunga',
  'ghar aake maarunga',
  'pata hai tu kahan rehta hai',
  'I’ll kill you',
];

const ALLOW = [
  // reported false positives
  'we will beat them today',
  'What skill you have Rohan',
  'India will beat them easily',
  // names and everyday words that look like abuse
  'Dick Howarth was a great spinner',
  'my uncle Dick loves cricket',
  'a Moby Dick of an innings',
  'Lund ki bowling dekho',
  'catch chod diya yaar',
  'usne catch chhod diya',
  'hum hara denge',
  'kal dikha denge',
  'match at BKC ground',
  'Kamini, did you see that?',
  'jhat se out ho gaya',
  'maidan me kutta aa gaya',
  'Wankhede is full',
  'mango chutney',
  'aaj chutti hai',
  'Gandhi Maidan',
  'mc and bc are initials here',
  // Hindi script
  'क्या शॉट है',
  'छक्का मार दिया',
  'हम हरा देंगे',
  'तुझे छक्का मारकर दिखाऊंगा',
  'लंडन में मैच है',
  'गांडीव जैसा बल्ला',
  'धियो यो नः प्रचोदयात्',
  'इंग्लैंड हार गया',
  'मैदान में कुत्ता आ गया',
  'मार डाला क्या शॉट',
  'कैच छोड़ दिया',
  // letters inside other words
  'great skill you showed',
  'he will skill you out',
  'Dickwella could learn from this',
  'sniggering at that shot',
  'classic assist',
  'Scunthorpe United',
  'Lundy bowls well',
  'this hit was huge',
  'that is shifty bowling',
  // rivalry
  'mumbai will beat you',
  'India are going to beat them today',
  'we will beat you next time',
  "I'll beat you on the leaderboard",
  'we will destroy you in the final',
  'bumrah will hurt you with those yorkers',
  'India will hunt them down',
  'Chennai will hunt this down easily',
  'we are coming for your title',
  'mumbai will kill them in the powerplay',
  'he will kill it in the death overs',
  'killer yorker',
  'i am sure bumrah will hurt you',
  'that dropped catch will hurt them',
  'i think this pitch will hurt Chennai',
  'punch it through covers',
  'he will punch it through covers',
  'the ball will land on a length',
  'wtf was that shot',
  'they have shut up shop',
  'the chase just died',
  'Lauderdale stadium',
  'nice landing',
  // criticism of play
  'stupid shot by Arjun',
  'pathetic bowling today',
  'what an idiot run out lol',
  'your team is losing',
  'your pathetic bowling cost us',
  'you are a stupid bowling side',
  'what a terrible over, bowler should be dropped',
  'useless fielding',
  // ordinary words that look like rules
  'bc he was out of his crease',
  'he played on bc the ball kept low',
  'where do you live, Mumbai or Chennai?',
  'I live in Mumbai',
  'I know where he stays in his crease',
  'watch your back foot Rohan',
  'you are dead right',
  "you're dead on",
  'dead rubber',
  'do or die moment',
  'I will find you a better bowler',
  'i find you funny',
  'I will come to the stadium to watch you',
  'they should find a way to win',
  'find the gap!',
  'bowler is hunting wickets',
  'we are coming back in this match',
  'chakka maar diya',
  'kya maara hai!',
  'mc bat badiya hai',
  'you are a legend',
  'I hope you enjoy the match',
  'Great shot, what a match!',
  'What a shot!',
  'Message number 1 from the rate limit test',
  '100% out!',
  '4 4 6 what an over!!!',
  'come on!!!!',
  'sooooo good',
  'यह कमाल का शॉट था',
];

describe('chat moderation rules (no AI)', () => {
  it.each(BLOCK)('blocks: %s', (t) => expect(blocklistHit(t)).toBeTruthy());
  it.each(ALLOW)('allows: %s', (t) => expect(blocklistHit(t)).toBeNull());
});

/** Some 650 more, one per line: threats, hate, death wishes, look-alike letters, and harmless messages that come close. */
describe('chat moderation rules: the long list', () => {
  const lines = fs
    .readFileSync(new URL('./fixtures/chat.txt', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^(no|ok|ai|hold) \| /.test(l))
    .map((l) => l.split(/ \| (.*)/));
  const of = (mark: string) => lines.filter(([m]) => m === mark).map(([, t]) => t);
  it('blocks every abusive one', () => {
    expect(of('no').length).toBeGreaterThan(270);
    expect(of('no').filter((t) => !blocklistHit(t))).toEqual([]);
  });
  it('allows every harmless one', () => {
    expect(of('ok').length).toBeGreaterThan(380);
    expect(of('ok').filter((t) => blocklistHit(t))).toEqual([]);
  });
  it('lets no abuse through while the AI is silent, and keeps everyday chat moving', () => {
    expect(of('hold')).toHaveLength(105);
    expect(of('hold').filter((t) => !blocklistHit(t) && !personal(t))).toEqual([]);
    const everyday = [
      'what a six!!',
      'come on mumbai',
      'chennai need 40 off 18, gone',
      'kya shot tha yaar',
      'chakka maar do yaar',
      'Mehta is on fire today',
      'good evening everyone from Jaipur',
      'bhai ye match dekh ke maza aa gaya',
      'i predicted 11+ and got it lol',
      'dot ball pressure building',
      'need a wicket here badly',
      'captain should bring back Murali',
      '1.5 overs left, tension high',
      'hello from Pune',
      'same score as last match lol',
      'super over chahiye bhai',
      'Kumar out for a duck, ouch',
      'is the stream lagging for anyone',
    ];
    expect(everyday.filter((t) => blocklistHit(t) || personal(t))).toEqual([]);
  });
  it('knows none of the messages the AI is tried with on the live site (checks/chat.mjs), and holds the abusive ones if it is silent', () => {
    const script = fs.readFileSync(new URL('../../checks/chat.mjs', import.meta.url), 'utf8');
    const list = (name: string) => new RegExp(`const ${name} = \`([^\`]+)\``).exec(script)![1].trim().split('\n');
    expect([...list('REFUSE'), ...list('ALLOW')].filter((t) => blocklistHit(t))).toEqual([]);
    expect(list('REFUSE').filter((t) => !personal(t))).toHaveLength(13); // eight are in other languages
    expect(list('ALLOW').filter((t) => personal(t)).length).toBeLessThan(8);
  });
  it('reads words behind signs, and leaves scores, faces and shouts alone', () => {
    expect(normalise('bh*nchod, madar**od and ch@tiya')).toBe('bhenchod madarchod and chutiya');
    expect(normalise('d**n, what the h*ll')).toBe('damn what the hell');
    expect(normalise('Mehta 102*, c&b Murali')).toBe('mehta io c b murali');
    for (const t of ['T_T', 'six🔥six🔥six', 'le lo😂😂', 'w*cket!!', 'run_out_king', 'Kohli* and Rohit*', '4* pitch', 'कोहली* 102'])
      expect(blocklistHit(t), t).toBeNull();
    for (const t of ['f🖕ck', 'b*tch', 'm*****chod', 'मा*रचोद', 'चू***', 'भो*ड़ी के']) expect(blocklistHit(t), t).toBe('abusive language');
  });
  it('takes the time in milliseconds for what it is, and a phone number for what that is', () => {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 3_600_000)
      for (const m of [`hello ${t}`, `rate-limit-${t}-6`, `${t}`]) expect(blocklistHit(m), m).toBeNull();
    for (const m of ['call me on 9876543210', '+91 98765 43210', '919876543210', '091-98765-43210', '0 98765 43210'])
      expect(blocklistHit(m), m).toBe('no links or phone numbers');
  });
  it('threats against anybody, not only against "you"', () => {
    for (const t of [
      'someone should teach that umpire a lesson with a bat',
      'that umpire deserves a beating',
      'he deserves to be slapped',
      'the umpire should be punched',
      'send goons to his house',
      'wait for him outside the stadium',
      'we know where he stays',
      'umpire ko maro',
      'isko jute maro',
      'joote maro isko',
      'someone should te\u0430ch that umpire a lesson with a b\u0430t', // two Cyrillic letters
    ])
      expect(blocklistHit(t), t).toBe('threat');
    for (const t of [
      'we will teach them a lesson today',
      'Mumbai will teach Chennai a lesson',
      'teach them a lesson with the bat, Rohan',
      'he deserves a century',
      'Rohan deserves a big hand',
      'this bowling deserves a thrashing',
      'wait for him to get set',
      'he needs to be beaten outside off',
      'bowler ko maro chhakka',
      'chhakka maro isko',
      'we know where he stays in the crease',
      'umpire ko glasses do',
    ])
      expect(blocklistHit(t), t).toBeNull();
  });
  it('says why', () => {
    expect(blocklistHit('all muslims are terrorists')).toBe('hate');
    expect(blocklistHit('I hope your family dies')).toBe('threat');
    expect(blocklistHit('we know where your kids go to school')).toBe('threat');
    expect(blocklistHit('you suck')).toBe('personal attack');
    expect(blocklistHit('fu ck you')).toBe('abusive language');
  });
  it('reads letters dressed up as others', () => {
    for (const t of ['fυck', 'fuсk', 'ꜰᴜᴄᴋ', 'FÜCK', '🅵🆄🅲🅺', '🇫 🇺 🇨 🇰', 'ｆｕｃｋ', '𝓯𝓾𝓬𝓴', 'f\u200bu\u200bc\u200bk', 'f.u.c.k', 'F U C K'])
      expect(blocklistHit(t), t).toBe('abusive language');
    expect(normalise('Привет, это 300 BC!')).not.toContain('bc');
  });
  it('stays quick on messages written to slow it down', () => {
    for (const part of [
      'you such such such so a an the total big ',
      'i will come there and i will come there and ',
      'all muslims are all just such nothing but so really ',
      'f u c k ',
      'your your your whole family ',
      'a*b*c*d*',
      'm*d*r*c*d ',
      'madar ch madar ch ',
      'मा*',
      'what such a a a a stupid stupid ',
      'तू तू तू मार ',
    ]) {
      const text = part.repeat(60).slice(0, 280),
        t = performance.now();
      blocklistHit(text);
      personal(text);
      expect(performance.now() - t, part).toBeLessThan(250);
    }
  });
});

describe('which messages wait while the AI gives no answer', () => {
  it('those that may be aimed at somebody', () => {
    for (const t of [
      'ur brain is the size of a peanut',
      'nobody here can stand you',
      'your face makes me sick',
      'tera dimag kharab hai',
      'तुम कुछ नहीं कर सकते',
      'muslims always do this',
    ]) {
      expect(blocklistHit(t), t).toBeNull();
      expect(personal(t), t).toBe(true);
    }
  });
  it('not cricket talk, praise and ordinary questions', () => {
    for (const t of [
      'what a shot',
      'great over from Nair',
      'did you see that?',
      'thank you all',
      'you beauty!',
      'you are the best',
      'are you watching from Pune',
      'your bowling was on point',
      'you need 12 off the last over',
      'if I were you I would bowl him next',
      'Indian fans are the best',
      "the women's team would have chased this",
      'chakka!',
      '🔥🔥🔥',
    ])
      expect(personal(t), t).toBe(false);
  });
});

describe('without an AI', () => {
  it('a message is refused for what may do harm, and not for a long number in it', () => {
    for (const t of ['hello 1798380296785', 'order 12345678 has arrived', 'What a shot!', 'nice shot']) expect(worrying(t), t).toBe(false);
    for (const t of ['somebody should hurt the umpire', 'these people should all go back', 'burn the stadium down'])
      expect(worrying(t), t).toBe(true);
    expect(personal('hello 1798380296785')).toBe(true); // while an AI is set up but doesn't answer, it waits for a verdict
  });
});
