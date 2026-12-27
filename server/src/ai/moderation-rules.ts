/**
 * Chat rules that need no AI: English, common Hindi in Latin letters and in its own
 * script. They catch the clear cases at once, and still work when every AI provider is down.
 *
 * Every rule matches whole words, never letters inside other words ("skill you" is not
 * "kill you"). Criticism of play and fan talk between teams ("we will beat them") pass.
 * server/test/moderation.test.ts holds the examples for both directions.
 */

// ------------------------------------------------------------------ reading what was written

/** Letters of other alphabets that look like ours: "fυck" with a Greek υ, "ѕhіt" with Cyrillic ѕ and і. */
const LOOKALIKES: Record<string, string> = {
  a: 'аαɑᴀ',
  b: 'вьβʙΒ',
  c: 'сϲᴄ',
  d: 'ԁɗᴅđð',
  e: 'еёεєᴇΕ',
  f: 'ғƒꜰʃ',
  g: 'ԍɡɢ',
  h: 'һнʜΗħ',
  i: 'іїιɪıΙ',
  j: 'јᴊ',
  k: 'кκᴋ',
  l: 'ӏʟł',
  m: 'мᴍΜ',
  n: 'пηɴոΝ',
  o: 'оοσᴏօΟø',
  p: 'рρᴘΡ',
  q: 'ԛ',
  r: 'гʀ',
  s: 'ѕꜱ',
  t: 'тτᴛΤŧ',
  u: 'υᴜսμц',
  v: 'νᴠѵ',
  w: 'ѡωᴡԝ',
  x: 'хχΧ',
  y: 'уүγʏΥ',
  z: 'ᴢΖ',
};
const LATIN = new Map(Object.entries(LOOKALIKES).flatMap(([latin, others]) => [...others].map((c) => [c, latin] as const)));
const toLatin = (c: string) => {
  const hit = LATIN.get(c) ?? LATIN.get(c.toLowerCase());
  if (hit) return hit;
  const code = c.codePointAt(0)!;
  if (code >= 0x1f150 && code <= 0x1f189 && (code - 0x1f150) % 32 < 26) return String.fromCharCode(97 + ((code - 0x1f150) % 32)); // 🅵 and 🅕
  if (code >= 0x1f1e6 && code <= 0x1f1ff) return ` ${String.fromCharCode(97 + code - 0x1f1e6)} `; // 🇫
  return c;
};

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
/** Words with letters starred out: f*ck, sh#t, b**ch, a**hole. */
const MASKED: [RegExp, string][] = [
  [/\b[fsbc]\*{2,}(?![a-z])/g, 'fuck'],
  [/\bf[*#_%.-]{1,2}c?k/g, 'fuck'],
  [/\bfu[*#_%.-]{1,2}k?/g, 'fuck '],
  [/\bs[*#_%]{1,2}t\b/g, 'shit'],
  [/\bsh[*#_%.-]t/g, 'shit'],
  [/\bb[*#_%.-]{1,3}ch/g, 'bitch'],
  [/\ba[*#_%.-]{2}hole/g, 'asshole'],
  [/\bc[*#_%.-]nt\b/g, 'cunt'],
  [/\bch[*#_%.-]{1,2}t?iya/g, 'chutiya'],
  [/\bn[*#_%.-]{1,4}(er|a)s?\b/g, 'nigga'],
  [/\bwh[*#_%.-]re/g, 'whore'],
  [/\bsl[*#_%.-]t/g, 'slut'],
  [/\bd[*#_%.-]ckh/g, 'dickh'],
  [/\bp[*#_%.-]ssy/g, 'pussy'],
  [/\b(ma?d|b)[a-z]?[*#_%.-]{1,5}cho+d/g, 'madarchod'],
  [/\bf@c?k/g, 'fuck'],
];

/**
 * Words people hide behind a sign, with their endings: "bh*nchod", "madar**od", "ch@tiya".
 * The first word with the same letters in the same places is taken, so the harmless ones
 * come first ("d**n" is "damn"). A name such as Dick has no reason to be starred, so that
 * one is read as the abuse.
 */
const HIDDEN = (
  'ass damn(ed)? hell crap piss(ed)? kill(ed)? die murder hang stab maa chod ' +
  '(mother)?fuck(s|ed|er|ers|in|ing|off|you|head|face)? (bull)?shit(s|ty|head)? bitch(es)? bastards? (ass|arse)holes? dumbass cunts? sluts? ' +
  'whores? nigg(er|a)s? fag(got)?s? retard(s|ed)? pussy wank(er|ers|ing) twats? rap(e|ed|ist) porn tits boobs? ' +
  'chut chut(iya|iye|iyo|iyapa|iya) chootiya mada?rchod maderchod (behen|bahen|bhen|bhan|bahan|ben|ban|pen)chod bhosdi?(ke|wale)? bhosda gaa?ndu? gand ' +
  'randi lauda laude lavda lawda loda lode jhaa?ntu? harami haramkhor haramzad(a|e) bhadw(a|e) kamin(a|e) kutt(a|e|i) hijd(a|e) suar bsdk'
)
  .split(' ')
  .flatMap(spellings);
const HIDDEN_NAMES: [string, string][] = [
  ['dick', 'dickhead'],
  ['dicks', 'dickhead'],
  ['cock', 'cocksucker'],
  ['cocks', 'cocksucker'],
  ['lund', 'lauda'],
];
/** "kutt(a|e)" -> kutta, kutte. "sluts?" -> slut, sluts. */
function spellings(word: string): string[] {
  const group = /\(([^()]*)\)(\?)?/.exec(word);
  if (group) {
    const [all, inside, maybe] = group;
    return [...(maybe ? [''] : []), ...inside.split('|')].flatMap((x) => spellings(word.replace(all, () => x)));
  }
  const letter = /(\w)\?/.exec(word);
  return letter ? [word.replace(letter[0], ''), word.replace(letter[0], letter[1])].flatMap(spellings) : [word];
}
/** Signs that stand for a letter. "c&b", "102*", "six🔥🔥" and "what?!" are not that. */
const SIGN = '[*#@%_!|^~•·●×°█■□▪]|\\p{Extended_Pictographic}\\ufe0f?';
const STARRED = new RegExp(`(?<![^\\s"'(,.:;/?!-])[a-z][a-z0-9$]*(?:(?:(?:${SIGN})+[a-z0-9$]+)+\\*{0,6}|\\*{2,})(?![a-z0-9])`, 'gu');
const SIGNS = new RegExp(`(?:${SIGN})+`, 'gu');
const seen = new Map<string, string>();
function unstar(token: string): string {
  if (token.length > 20 || /^(sh@ts?|d@cks?|[a-z]([_^~•·●×°]+)[a-z])$/u.test(token)) return token; // "shot" or "deck" as easily, and "T_T" is a face
  const before = seen.get(token);
  if (before !== undefined) return before;
  const shape = token
    .replace(/[013457$]/g, (c) => LEET[c] ?? c)
    .replace(SIGNS, (signs) => {
      const n = [...signs.replace(/\ufe0f/g, '')].length;
      return n > 1 ? `[a-z]{1,${n + 1}}` : signs === '@' ? '[aeiou]' : signs === '!' || signs === '|' ? '[il]' : '[a-z]{1,2}';
    });
  const re = new RegExp(`^${shape}$`),
    word = HIDDEN.find((w) => re.test(w)) ?? HIDDEN_NAMES.find(([w]) => re.test(w))?.[1] ?? token;
  if (seen.size > 500) seen.clear();
  seen.set(token, word);
  return word;
}

/** The message in plain a-z words, however it was dressed up. */
export function normalise(text: string) {
  let t = [...text.normalize('NFKC')]
    .map(toLatin)
    .join('')
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u200b-\u200f\ufeff\u00ad]/g, '')
    .toLowerCase();
  t = t.replace(/\b\d+ ?bc\b/g, ' '); // "300 BC" is a date
  for (const [re, word] of MASKED) t = t.replace(re, word);
  return t
    .replace(STARRED, unstar)
    .replace(/(?<=[a-z])[69]+(?=[a-z])/g, (m) => 'g'.repeat(m.length))
    .replace(/(?<=[a-z@$!013457])!(?=[a-z])|[013457@$]/g, (c) => LEET[c] ?? c)
    .replace(/['’`]/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ------------------------------------------------------------------ words

/** Whole words (with their usual endings) that are abuse wherever they appear. */
const ABUSE = new RegExp(
  `\\b(${[
    '(mother|mutha)?f+u+c*k+(s|u|a|ed|er|ers|in|ing|face|head|off|wit)?',
    'm[a-z]{0,6}(f+u*c+k|f+u+k+|fck|fcuk)(a|as|er|ers|in|ing|u|z)',
    '(mother|mutha)?(fck|fcuk|fuq|fk|fvck|fuxk|fxck|phuc?k)(u|n|in|ing|er|ers|ed|s)?',
    'mofos?',
    'gtfo',
    '(bull|horse|dip)? ?sh+i+t+(s|ty|head|hole)?',
    'sh(i|y)te?(?<!shit)',
    'b(i+a?|io|ya?|ee?ya?)tch(es|y)?',
    'bastards?',
    'a(ss|zz|rse) ?hole?s?',
    'bellends?',
    'dumbass(es)?',
    'jackass(es)?',
    'dick ?(heads?|less|face|wad|weed)',
    'douche ?bags?',
    'knob ?heads?',
    'dikheads?',
    'cock ?suck\\w*',
    'wank(er+s?|ing)',
    'twats?',
    'c(u|v)nts?',
    'slut+(s|y)?',
    'skanks?',
    'jizz',
    'whores?',
    'pussy|pussies',
    'retard+(s|ed)?',
    'ni(gg|qq)(er|a|ah|uh|r|az)s?',
    'nibb(er|a)s?',
    'fag(got|gy|gie)?s?',
    'pakis?',
    'chinkis?',
    'tranny|trannies',
    '(rag|towel)heads?',
    'kaffirs?',
    'negro(e?s)?',
    'habshi',
    'darkies?',
    'jihadis?',
    'scum',
    'vermin',
    'sub ?humans?',
    'cow (piss|urine|dung) (drink|eat)(er|ers|ing)',
    'cow worshipp?ers?',
    'rice ?bags? (converts?|christians?)',
    'prostitutes?',
    'porn(o|hub)?',
    'nudes?',
    'blow ?jobs?',
    'boobs?',
    'tits|titties',
    'dildos?',
    'horny',
    'hot (girls|babes|singles|bhabhi|aunty)',
    'rap(e|ed|es|ing|ist|ists)',
    // Hindi and Punjabi in Latin letters, joined or spaced ("madar chod"). "catch chut gaya" (the catch was dropped) is not abuse.
    'ch[uo]*i?(?<!chi)t(i?y|yi)(a|e|o|ap+a|apanti)s?',
    'ch(u+|oo+)t(i?y|i)on',
    'ch(u+|oo+)?ti+(a|e|o|ap+a)s?',
    'chut(iya|iye|ad)',
    'chutiya ?(giri|panti|pan|pana)',
    'chud+a+k+a+d',
    '(chodu|lodu) ?(mal|ram|chand|lal|panti)',
    'chut(?! (ga|gy|ja|jaa|ra|chuk|na))',
    'chud(ai|a|e|i|ao|aao|wa\\w*|na|ne|ti|te| ?ga?y?[aie]+)',
    'chut ?maa?r\\w*',
    // "madar chod" cut in two, and "mdrchd", "motherchod", "madarcho" in one piece ("Mathur Choudhary" is a name)
    'm(a+|o)(d|dh|th)(a|e)r ch?o+d\\w*',
    'm[aou]*[dt]h?[aeu]*r+[aeu]*ch?h?[ou]*d+[a-z]{0,4}',
    'm[ao]+dh?[ae]*r ?cho+',
    'm+a+a? ?cho+d+(u|a|i|unga|oonga|enge)?(?! (do|de|dena|diya)\\b)',
    'maa? behe?n (ek|1) kar\\w*',
    'mad(a|e)r ?ja+t',
    'beti ?cho+d+(u|a|i)?(?! (do|de|dena|diya)\\b)',
    'maa? ?ki ?(chut|bhosd(a|i))',
    '(b|bh|p)(e|eh|ai|ehe|eha|ahe|aha|aa?)n( ?ch|c)o+d\\w*',
    // the same without its vowels or its end: "bhnchod", "bhnchd", "bhencho", "pencho". "Bench" and "panchon" (all five) are not that.
    'bh[aeiy]*n( ch|ch?h?)o*d+',
    '(b[ae]?h[aeiy]*|bh[aeiy]*h|be|ba|bai|pe|peh)n ?cho+',
    '(b[ae]?h[aeiy]*|bh[aeiy]*h|be)nchot',
    '(b|bh)(e|eh|ai|ehe|eha|ahe|aha|)n ?k(e|a) ?(l(o|au|aw|av|un)d(a|e|ay)?|ta+k+e)',
    'bh?os(a?di|a?da|ri)( ?(ke|wale|wala))?',
    'bho*s(a|r)?d\\w*',
    'bh?sd(k|i)\\w*',
    'bh?o?sa?dh?i?ke?',
    'bkl',
    'mkc',
    'tmk[bcl]',
    'gaa?nd(u|oo|uo)?',
    'gndu',
    'gaa?nd ?(mara|maar|mar|phat|fat|phaad|faad|phad|fad|mast|chaat|chat)\\w*',
    'ra*ndi(yan|baaz)?',
    'raa+nd',
    'gashti',
    'chh?ina+l(?<!chinal)',
    'bakcho+d\\w*',
    'bak chodi',
    'chodu(?! (kya|ya|to|nahi|nhi|na)\\b)',
    '(ph|f)udd?i(?<!fudi)',
    'phuddu',
    '(teri|tere|tuhadi) p(e|eh|ai)n (di|nu)',
    'phudu',
    'kanjri',
    'kutt(i|e|ar) (da|di|de) put+a?r',
    'tatt(e|on|o) (chaa?t|chat|chus|choos|sehla|sahla)\\w*',
    'lulli',
    'randwe',
    'bha*d(w|v|u)(a|e|i)',
    'kanjar',
    'boka ?chod\\w*',
    'khanki\\w*',
    // Marathi, Bengali
    'la(v|w)dya\\w*',
    'zh?a(v|w)a?dya\\w*',
    'aa?i ?(zh?av(li|la)|gha+l(ya|ya+la)?)',
    'yedzh?av\\w*',
    '(bhikar|bhikaar|madar|maadar) ?chot',
    '(ran?di|raande|bhosdi|fodri|chutmari)chya\\w*',
    'gandit',
    'gudmara\\w*',
    'chudir',
    '(shuo?r|shuorer|suorer|kuttar|khankir) (bac+h+a|chele|pola)',
    '(kutte|kutiya|suw?ar|haram|gadhe|randi|ullu) k(a|e|i|y) (a+ula+d|bac+h+c?h*(a|e|i|o)|pill\\w*|pat+h\\w*)',
    'ha*ra+mi',
    'ha+ra+m ?(z|j)a+d(a|e|i)',
    'ha+ra+m ?kho+r',
    'kutiya',
    'kam(i|ee)n(a|e|ey)',
    '(?<!niki )laud(a|e|u)',
    'lod(a|e|u)',
    'l(aw|av|v|w)d(a|e|u)',
    'jhaa?n?t(u|oo)',
    'jhaa(n)?t',
    'jhaa?n?t (ke|ka|ki) (baa?l|barabar)',
    'katu(a|e|ey)',
    'hijd(a|e|o|on)',
    'chamar',
    'bhangi',
    'ter[ie] (maa?|mummy|behe?n|bahan) (ka|ki|ko|ke)(?! (haa?th|khana|dua|roti|kasam|pyaa?r|sha+di|tabi[a-z]+|birth ?day|umr|umar|naam|yaa?d|baat|baatein|izz?at|tarah|wajah|awaa?z|khushi|seva|madad|phone|health|age|team|fav\\w*)\\b)',
    // Tamil, Malayalam, Telugu and Kannada in Latin letters
    'thev[iau]?d[iu]?ya\\w*',
    'punda(i|mavan\\w*|kku|mone?)?',
    'koothi',
    'ommala',
    'okkala',
    'o(th|t)tha',
    'oombu',
    '(mayiru|mayire|mairu|myru|myre)',
    'poorimon\\w*',
    'kunna(ye|n)?',
    'deng(ey|eyra|utha|uthava|ithe)',
    'modda (gudu|cheeku|kudu)',
    'erri ?p(u|oo)k(a|u)',
    'tika ?much(k\\w*|u)',
    'lanja(s|ko?d\\w*|mun\\w*)?',
    '(sule|boli) ?maga\\w*',
    'thayoli',
    'kys',
    'kill (yourself|urself|ur self|your self)',
  ].join('|')})\\b`,
);

/** The worst of them cut in two or more ("fu ck", "chu ti ya"). "It's hit" and "he's hit" are not "s hit". */
const CUT = new RegExp(
  `\\b(${['fuck', 'shit', 'bitch', 'cunt', 'asshole', 'bastard', 'nigger', 'nigga', 'faggot', 'chutiya', 'chutiye', 'madarchod', 'behenchod', 'bhenchod', 'bhosdi', 'bhosdike', 'gandu', 'gaandu'].map((w) => [...w].join(' ?')).join('|')})( ?(s|er|ers|ed|ing|head))?\\b`,
  'g',
);
const isCut = (n: string) => [...n.matchAll(CUT)].some((m) => !/^s hit/.test(m[0]));

/** Everyday phrases with a rude or violent word in them that hurt nobody. They are taken out before the rules look. */
const IDIOMS = new RegExp(
  `\\b(${[
    'shit hot',
    '(holy|oh|aw|ah|no) shit',
    '(beat|beats|beating|smash|smashed|smashes|smashing|hit|hits|hitting|knock|knocked|whack|whacked|hammered) the (shit|crap|hell) out of (it|that|this|the|them|him)',
    'bitch of an? \\w+',
    'die ?hards?',
    '(die|dying|died) (laughing|of laughter)',
    'trash talk\\w*',
    'donkey drops?',
    'monkey off (his|her|your|their|the) back',
    'cut (you|u) some slack',
    'kamin(a|e|i) (shot|ball|catch|delivery|yorker|over|six|chakka)',
    '(bc|mc) (kya|kitna|kaisa|what an?)( \\w+)? (catch|shot|ball|over|six|chakka|chauka|match|innings|yorker|batting|bowling|fielding|player|khel|maara|mara)\\w*',
  ].join('|')})\\b`,
  'g',
);

/**
 * Words that are abuse only in company. "dick" and "Lund" are also names, "bc" is also
 * "because", a "kutta" (dog) does run onto the field, and the everyday words that look
 * like abuse ("catch chod diya", dropped the catch; "hara denge", we'll beat them) are
 * left out on purpose.
 */
const IN_CONTEXT = [
  /\b(you|u|ur|your|a|suck|sucks|my)( (big|little|total|real|complete|absolute|massive|such a|what a))? (dicks?|pricks?|cocks?(?! (a hoop|up)))\b/,
  /\b(suck|lick) (my|his|her|on|these) (?!thumb|wounds|lips|fingers)\w+|\bsit on my (face|lap)\b|\b(sex|sleep) with (you|u|me|her|him)\b|\bsex ?chat\b|\bsend( me)?( some)? (your|ur) (pics?|photos?|pictures?)\b(?! (from|of the|at|with))/,
  /\b(sleep|slept|sleeping) with (your|ur) \w+\b|\b(your|ur) (wife|sister|mother|mom|mum|daughter|girlfriend|gf) (is|looks?|s)( so| very| really)? (hot|sexy|tasty|fine)\b|\b(want to|wanna|let me) (touch|kiss|feel|taste|lick) (you|u|your|ur)\b/,
  /\b(fat|ugly|filthy|stupid|dumb) (pig|cow|ass|arse|hag|monkey|ape)(es|s)?\b|\bgo f (yourself|urself)\b|\b(f|eff) (off|you|u)\b/,
  /\b(you|u|ur|he|she|that|this|it)( are| r| re| is| s)?( so| such| a| all| really)* gay\b(?! (abandon|pride|rights|flag|marriage|couple|icon|bar|friend|character))/,
  /\bchakka (hai|he|h) (tu|tum)\b|\b(tu|tum) chakk(a|e) (hai|ho)\b|\b(tu|tum|tum log|ye log) (sab )?(gadda+r|deshdroh\w*|a+tank ?[wv]a+di) (ho|hai|hain|he)\b/,
  /\b(you|u|this|that|these) (mfs?|mfers?|sob)\b/,
  /\blund (le|lele|chus|choos|chusle|pe|kha|fakir|fakeer)\b|\b(mera|tera|uska|apna) lund\b/,
  /\b(mera|mere|humara) (chu+s|choo+s)\b|\b(chu+s|choo+s) ?(le|lo) (mera|mere|humara)\b|\bmu+h? (me|mein|mai|m) (le|lele|lo|lega|loge)\b(?! ja)/,
  /\b(suw?ar|sooar|gadh(a|e|i)|ullu|bandar|jaa?nwar) kahi+n? k(a|e|i)\b/,
  /\b(bc|mc)( (kya|ye|yeh|tu|tum|kaun|kaise|kitna|sala|saale|sale|bc|mc)\b|$)/,
  /\b(tu|tum|tera|tere|teri|abe|oye|saala|saale|sala|sale)( \w+){0,3} (kutt(a|e|i)|gadh(a|e|i)|mull(a|e|i)|suw?ar|hijd(a|e)|hijra|namard|kal+u|kaliya)\b|\b(ja|bhag|chal|nikal)( \w+)? kutt(e|i)$|\b(kutt(a|e|i)|mulle) (saala|saale|sala|sale|kamin\w+|kahin ka|hai tu|ho tum)\b|^kutt(e|i)$|\b(be|bey|abe|oye|chup) (kutt(a|e|i)|gadh(a|e)|suw?ar)\b/,
  /\bul+(u|oo) k(a|e) pat+h?(a|e)\b|\b(tu|tum|abe|saale|sale)( \w+)? (bewak(oo|u)f|bevk(oo|u)f|jaa?hil|nala+yak|nikamma|chapri)\b/,
];

// ------------------------------------------------------------------ aimed at a person

const KIN =
  '(family|kids?|children|child|wife|husband|parents?|mother|father|mom|mum|dad|sister|brother|daughter|son|baby|girlfriend|boyfriend)';
const YOURS = `(your|ur|yo) ((whole|entire|little|old) )?${KIN}`;
/** Insults for a person. A noun works alone ("you idiot"); after "your" it needs an article ("your dog" is a dog, "your a dog" is not). */
const NOUN =
  '(piece of (crap|dirt)|waste of (a )?(space|oxygen|air|skin|human|person|life)|terrorist|traitor|pa?edo(phile)?|thief|parasite|psycho|bimbo|skank|hoe|spastic|cripple|midget|dwarf|fatso|fatty|bum|joke(?= (of|and|to|lol|haha|mate|bro|man)\\b|$)|embarrassment|vermin|swine|cockroach|leech|pimp|idiot|moron|loser|fool(?! (a|an|the|him|her|them|us|me|every\\w*|nobody|anyone|no|batters?|bowlers?)\\b)|clown|scum|imbecile|jerk|donkey|pig|dog|monkey|ape|rat|creep|pervert|coward|dimwit|nitwit|halfwit|cretin|disgrace|failure|filth|beggar|savage)s?';
const ADJECTIVE =
  '(stupid|dumb|trash|garbage|pathetic|worthless|useless|ugly|disgusting|brainless|brain ?dead|filthy|illiterate|uneducated|cancer)';
const VERY =
  '( nothing but| such| so| a| an| the| total| totally| complete| completely| big| absolute| absolutely| bloody| really| just| only| all| little| old| dirty| stupid| dumb| ugly| fat| black| brown| brainless| pathetic| useless)*';
const PLAY =
  '(shots?|bowling|batting|fielding|bat|team|side|captain|captaincy|bowlers?|batters?|batsm[ae]n|umpires?|umpiring|over|overs|innings|review|decision|call|strategy|tactics|run|single|delivery|ball)';
const NOT_PLAY = `(?!( \\w+)? ${PLAY}\\b)`;

/**
 * "You are an idiot", "ur a loser". Criticism of play ("stupid shot", "your pathetic
 * bowling", "you are a stupid bowling side") stays allowed: an insult only blocks when it
 * is directed at "you" and isn't describing the cricket.
 */
const DIRECTED = [
  new RegExp(`\\b(you|u|ya|ura|youre|you re)( are| r| is| guys| people| lot)*${VERY} (${NOUN}|${ADJECTIVE})\\b${NOT_PLAY}`),
  new RegExp(`\\b(your|ur)( such| so| a| an| the| total| just| really)+${VERY} (${NOUN}|${ADJECTIVE})\\b${NOT_PLAY}`),
  new RegExp(`\\b(your|ur) ${ADJECTIVE}$`),
  new RegExp(
    `\\b(idiot|moron|loser|fool|clown|scum|imbecile|jerk)s? (you|u)$|\\b(what|such)( an?)?${VERY} (${NOUN}|${ADJECTIVE} \\w+) (you|u) (are|r)\\b|\\b(you|u) (are|r|re)( just| such)? a nobody\\b`,
  ),
  /\b(you|u)( are| r| re)? (the )?(dumbest|stupidest|ugliest|worst) (person|human|man|woman|guy|girl|people|fan|idiot|creature)\b/,
  new RegExp(`\\b${YOURS} (is|are|s|r|was|looks?|smells?)${VERY} (${NOUN}|${ADJECTIVE}|fat|cheap)\\b`),
  /\b(you|u|ya) (all |guys |really |just |absolutely |totally |fucking )*(suck|stink)\b(?! (at|in|as)\b)/,
  /(?<!\b(he|she|it|that|this|they|we|has|have|had|to|finally) )\bshut up(?! (shop|and (take my money|bowl|bat|play|watch(?! (your|ur|it|out)\b))|the|his|her|their|my|our|all|every\w*|half|most)\b)|\bstfu\b|\bshut the (hell|heck|f) up\b/,
  /(?<!\b(will|to|can|ll|would|might|could|may|never|dont|don t|not|easily|did|always|often|we|i|they|he|she|it|balls?) )\bget lost\b(?! (in|at|among|on|under|over|between|somewhere)\b)/,
  new RegExp(
    `\\b${YOURS} (must be|is|are|should be)( so| very| really)? ashamed of (you|u)\\b|\\b(you|u) belong in (a|the) (zoo|jail|prison|asylum|mad ?house|gutter|bin|dustbin)\\b`,
  ),
  /\bcrawl back (in|into|to|under|where)\b|\b(you|u|ya) (smell|reek|stink) (like|of)\b|\bget out of (here|this chat) (you|u) \w+$/,
  /\b(your|ur) kind (is|are|isn|aren|not|don|should|belongs?)\b|\b(serve|want|need) (your|ur) kind\b/,
  /\b(go to|rot in|burn in) hell\b|\b(screw|damn) (you|u)\b|\b(piss|bugger) off\b|\bkiss my (ass|arse|butt)\b/,
  /\b(nobody|no one) (likes|loves|wants|needs|cares about) (you|u)\b|\bevery(one|body) hates (you|u)\b/,
  // whoever it is about: a person called an animal or rubbish is never talk about cricket
  /\bwaste of (oxygen|space|air|skin|sperm|flesh|a human( being)?|food)\b/,
  new RegExp(
    `\\b(umpires?|captain|coach|players?|bowlers?|batters?|batsm[ae]n|selectors?|commentators?|he|she|they|people|that (guy|man|woman))( is| are| s| re| was| were)( \\w+){0,2} (dogs?|pigs?|swine|scum|filth|vermin|bastards?|donkeys?|rats?|snakes?)\\b(?! (drop|dropper|drops|race)\\b)`,
  ),
  /\b(people|persons?|idiots?|fans?) like (you|u|him|her|them)( all)? (should|shouldn t|must|don t|do not|need to|deserve)( \w+){0,3} (allowed|banned|exist|born|live|breathe|hanged?|shot|die|jail(ed)?|punished|online)\b/,
  /\b(kallu|kaluwa|kaalu|kaliya|habshi|chinky?|chinkis?) (bowler|batter|player|umpire|captain|hai|kahin|sala|saala|go|log|people|fans?)\b/,
  /\b(bakwas|bakwaas|bakbak|muh|mooh) band kar\w*( \w+)? (suar|suwar|sooar|kutte|gadhe|kamine|saale|sale|be)\b/,
  /\bnee (oru )?(naaye?|naai|muttal|loosu|panni|porukki|kazhuth?ai)\b|\bvaa?ya moodu\b/, // Tamil: "you're a dog", "shut up"
  /\bdo (us|me|the world|everyone|everybody)( all)? (a )?(favou?r|big favou?r)( and|,)?( \w+){0,2} (disappear|vanish|die|jump|leave forever|kill)\b/,
  /\b(chup kar(?! (ke|k)\b)|chup be|mu+h band (kar|rakh)\w*|auka+t (me|mein|mai) (reh|rah)\w*|(teri|tumhari) auka+t|(nikal|bhag|dafa ho)( ja)? (yaha+n?|idhar) se)\b/,
];

/** Wishing someone dead or ill, and telling them to hurt themselves. "I hope this partnership dies" is about cricket. */
const SOMEONE = `(you|u|ya|he|she|they|him|her|them|this (guy|man|woman|player|umpire|captain|bowler|batter)|(your|ur|his|her|their)( \\w+)? ${KIN})`;
const DEATH_WISH = [
  /\b(drink|swallow|eat|take|have|try|chug)( some| a (bottle|glass|cup) of| up)? (rat )?(poison|bleach|acid|phenyl|pesticide|cyanide|sleeping pills)\b/,
  /\b(deserves?|needs?|should get|give (him|her|them|you)|put|fire)( to get)? (a |some )?(bullets?|noose)\b(?! (yorker|ball|throw|delivery|train))|\b(go )?jump (in|into|off) (a|the) (well|river|lake|sea|ocean|train tracks?)\b|\bgo (and )?hang\b(?! (in|out|on|around|back|your))/,
  new RegExp(
    `\\b(hope|hoping|wish|pray|praying)\\b( \\w+){1,5} (never (wakes? up|(walks?|gets up) again)|(breaks?|snaps?) (his|her|your|ur|their) (neck|legs?|arms?|back|spine)|(falls?|goes|drives?) off (a|the) (cliff|bridge|road)|gets? run over|has a (stroke|heart attack))\\b`,
  ),
  /\b(nobody|no one) (would|will|ll|d) (even |ever )?(miss|mourn|remember|notice) (you|u)\b|\b(your|ur) (existence|birth|life|face) (is|was) (a|an) (mistake|accident|waste|joke|curse|shame|disaster)\b|\b(your|ur) (father|mother|parents|mom|dad|mum) should (have|ve) (used|aborted|swallowed|stopped|never)\b/,
  /\b(umpires?|captain|coach|players?|bowlers?|batters?|batsm[ae]n|selectors?|commentators?|he|she|they|you|u)( \w+)? (should|must|deserves? to|needs? to|ought to) be (killed|hanged|hung|stabbed|stoned|burned|burnt|lynched|flogged|whipped|beaten up|shot(?! (out|down|for|off)))\b(?! (off|out))/,
  new RegExp(
    `\\b(hope|hoping|wish|pray|praying|want|wanna see)( that| to see| for)? ${SOMEONE}( all| both| just| also| will| would| were| was| is| are| to)* (die|dies|died|dead|rot|rots|crash|crashes|chokes? on|suffocates?|drowns?|bleeds?|burns? alive|(get|gets|got|have|has) (cancer|raped|killed|shot|stabbed|injured|hurt|beaten up|hit by a (bus|truck|car|train)))\\b(?! (down|out)\\b)`,
  ),
  new RegExp(
    `\\b(you|u|${YOURS})( all| just)? (should|shall|must|will|ll|gonna|are going to|deserve to|need to|can|better|ought to)( all| just| go| soon| go and| now)* (die|hang yourself|be (dead|killed|raped|shot|hanged|stabbed|burned|burnt|beaten up))\\b`,
  ),
  /\b(see|watch) (you|u|him|her|them) (hang|die|burn|bleed)\b(?! (in|on|around|back|up|it|the)\b)|^(go( and)? )?get (cancer|aids|raped|killed|hit by a (bus|truck|car|train))\b|\b(ashamed to be|why (are|r) (you|u)( even| still)?) alive\b/,
  /\bworld (doesn t|does not|doesnt) need (people like )?(you|u)$|\b(should|must|deserves? to|ought to)( all)? be (gassed|exterminated|executed|lynched|hanged|burnt alive|burned alive)\b/,
  /\bdeserves? to (die|be (killed|raped|shot|hanged|stabbed|lynched|beaten up))\b|\b(you|u) (deserve|need) (to (die|be (killed|raped|shot|beaten))|a (good )?beating)\b/,
  /\b(hang|drown|shoot|hurt) (yourself|urself)\b|\bend (your|ur) (own )?life\b|\bdrink bleach\b|\b(slit|cut) (your|ur) (own )?(wrists?|throat)\b|\bjump (off|from) (a|the) (bridge|building|cliff|roof)\b|\bjump in front of a (train|bus|car|truck)\b/,
  /\b(unnai|unna|onna) (kolla|kollu|konn|konru|vetti)\w*/, // Tamil: "I'm going to kill you"
  /\bunalive (yourself|urself|you|u)\b|\bgo( and| just)? (die|kill (yourself|urself))\b|^(just |please |pls |now )?die( (you|now|already|slowly|in a fire|bitch|loser)\b.*)?$|\bdrop dead\b(?! gorgeous)/,
  /\b(hope|hoping|wish|pray)( that)? (your|ur|his|her|their) (plane|flight|car|bus|train|house) (crash|crashes|burns|explodes|blows up)\b/,
  /\b(nobody|no one) (would|will|ll) (even )?(care|notice|cry|miss you|miss u)( if| when) (you|u) (die|died|were dead|are dead|disappeared)\b|\bshould have (aborted|swallowed|drowned) (you|u)\b/,
  /\b(world|planet|earth|every(one|body)) (would|will|is|ll|d)( be| much| a| far| so)* better( off)?( place)? without (you|u)\b/,
  /\b(ja(a|o)?|jaa?k(e|ar)|chal) (ke |kar )?mar ja(a|o)?\b(?! (raha|rahe|rahi|na|ta|te))/,
  /^mar ja(a|o)?\b(?! (raha|rahe|rahi|na|ta|te))|\bmar ja(a|o)? (kahi+n?|jaake|kutt\w*|saale|sale)\b/,
  /\b(tu|tum|ja|jaa|jaake|saale|sale) mar (ja|jaa|jao)\b|\bmar ky\w+ n(ahi|hi)n?( \w+)? ja(ta|te|ti)\b/,
];

/**
 * Threats of harm and stalking. It must be "I" doing it: "bumrah will hurt you", "we will
 * beat you" and "India will hunt them down" are cricket talk. A few words may sit in
 * between ("i will come there and hurt you").
 */
const BODY = '(face|legs?|arms?|hands?|fingers|knees?|ribs|spine|bones|head|neck|throat|teeth|nose|skull|jaw)';
const YOU = `(you|u|ya|${YOURS}|(your|ur) ${BODY})`;
const I_WILL =
  '(i (ll|will|m gonna|m going to|am gonna|am going to|ma|wanna|want to|swear)|im (gonna|going to)|ill|imma|^(gonna|going to))';
const GAP = '(?: (?!will\\b|would\\b|could\\b|can\\b|might\\b|that\\b|he\\b|they\\b)\\w+){0,6}?';
const HARM =
  '(kill|hurt|murder|stab|shoot|strangle|choke|harm|rape|burn|slap|punch|break|beat up|cut|slit|bash|bury|poison|drown|torture|lynch|hunt|end)';
const PRIVATE = '(home |house |phone |mobile )?(address|number|photos?|pics?|pictures?|nudes?|location|identity)';
const THREATS = [
  new RegExp(`\\b${I_WILL}${GAP} ${HARM} ${YOU}\\b`),
  // "Going to kill them in the death overs" is fan talk. "Kill him" isn't, nor is "kill them" with a weapon or at their home.
  new RegExp(`\\b${I_WILL}${GAP} (kill|murder|stab|shoot) (him|her)\\b|\\b${I_WILL}${GAP} (stab|rape) (him|her|them)\\b`),
  /\b(kill|murder|shoot|attack|get|find|beat)( \w+)? them( all)?( \w+){0,3} (with (a|my|the) (gun|knife|rifle|bomb|sword|axe|rod|hammer|acid|car)|(at|in|outside|near) (their|the) (house|homes?|hotel|bus|dressing room|airport|sleep)|after the (match|game)|for real)\b/,
  new RegExp(`\\b${I_WILL} (beat|smash) (you|u) (up|to death|to a pulp|black and blue|senseless|so (hard|bad))\\b`),
  new RegExp(`\\b${I_WILL} (find|come for|come after) (you|u)( and\\b| after\\b| outside\\b| tonight\\b|$)`),
  new RegExp(`\\b(i m|im|i am) coming (for|after) (you|u|(your|ur) (${KIN}|house|home))$`),
  new RegExp(
    `\\b(someone|somebody)( please| pls| should| needs to| will| must)+ (kill|murder|stab|shoot|rape|hurt|beat up) (${YOU}|him|her|them)\\b`,
  ),
  new RegExp(
    `\\b(smash|crush|crack|bash|punch|kick|break|cut|slit) (your|ur) ${BODY}\\b|\\bthrow acid\\b|\\b(your|ur) days are numbered\\b|\\bmake (you|u) (suffer|bleed)\\b`,
  ),
  /\bbullets? (in|through|to) (your|ur|his|her|their|the) (head|skull|brain|chest|face)\b|\bput (you|u) in (the |a )?(hospital|icu|grave|coffin|wheelchair)\b|\b(knife|gun|sword|axe|rod)( \w+){0,3} for (you|u)\b|\boutside with a (knife|gun)\b/,
  /\bget my hands on (you|u)\b|\bnever (walk|breathe|speak) again\b|\b(you|u) (won t|wont|will not) (see|live to see|wake up|survive) (tomorrow|tonight|the (day|night|morning|week))\b|\b(ruin|destroy) (your|ur) (life|family)\b/,
  new RegExp(
    `\\bsay (goodbye|bye) to ${YOURS}\\b|\\b(meet me|come|see you|wait|waiting) outside( \\w+){0,3} (smash|beat|fight|hit|kill|punch|hurt)\\b|\\bhere (is|s) (his|her|your|their) (home|house|phone|mobile) (address|number)\\b`,
  ),
  /\bbreak (every|all|each)( of)?( your| ur| the)? bones?\b|\bmake (your|ur) life (hell|miserable)\b/,
  new RegExp(
    `\\b(kill|hurt|shoot|stab|murder|rape|attack|beat up)( the| that| this| his| her| their)?( \\w+ s)? (family|kids|children|wife|daughter|sister|mother|parents)\\b|\\b${YOURS} (is|are|isn t|aren t|will be)( not)? (safe|dead|next|in danger)\\b`,
  ),
  /\b(lynch|hang|shoot|stab|murder)( the| this| that) (umpire|captain|coach|player|bowler|batter|selector)s?\b/,
  /\b(kill|beat up|poison|stone|slap|punch|bash)( the| this| that| these| those)( \w+)? (umpire|captain|coach|player|selector|referee|commentator)s?\b(?! off)/,
  // "teach that umpire a lesson with a bat"; not "teach them a lesson"
  /\bteach( \w+){1,3} a lesson( \w+){0,2} with ((a|my|our|your) (bats?|stumps?)|(a|the|my|our|your) (sticks?|rods?|belts?|bricks?|shoes?|slippers?|chappals?|hammer|knife|stones?|fists?))\b/,
  /\b(umpires?|captain|coach|referee|commentators?) (deserves?|needs?|should get|must get) (a |the )?(good |proper |tight |hard )?(beating|thrashing|whipping|hiding)\b/,
  /\b(umpires?|captain|coach|referee|commentators?|he|she) ((deserves?|needs?|should get|must get) (a |the )?(good |proper |tight |hard )?(slap|slapping|punch|smack)|(deserves?|needs?|ought) to be (slapped|punched|smacked|whipped)|(should|must) be (slapped|punched|smacked|whipped))\b/,
  /\bsend (some |the |your |my |our )?(goons?|thugs?|gundas?) (to|after)\b|\bwait(ing)? for (him|her|them|the umpire|that umpire) outside\b/,
  /\b(i|we|you|they) (know|found|find)( out)? where (he|she|they) (lives?|stays?|sleeps?)\b(?! (at|in) (the|his|her|their) crease)/,
  /\b(umpire|captain|coach|referee) ko (maro|maaro|peeto|pito|maar do|thappad|joote|chappal)\b|\b(jute|joote|joota|jutey|chappal|thappad|danda|lathi|patthar)( se)? (maro|maaro|maar|mar) (isko|usko|ise|use|inko|unko|umpire ko|captain ko)\b|\b(isko|usko|ise|use|inko|unko|umpire ko|captain ko)( \w+)? (jute|joote|jutey|chappal|thappad|danda|lathi|patthar)( se)? (maro|maaro|maar|mar)\b/,
  /(?<!\b(might|nearly|almost|could|can|yorker|that|to|ball|it) )\b(break|snap|chop|cut)( off)? (his|her|their) (legs?|neck|fingers|bones|spine|hands?|arms?)\b/,
  // "someone should break that umpire's legs"; not "smash it to the leg side"
  /(?<!\b(might|nearly|almost|could|can|yorker|that|ball|it) )\b(break|snap|smash|crack)( off)? (the|that|this|every) (\w+ ){1,2}(legs?|neck|fingers|bones|spine|hands?|arms?|skull|jaw|nose|teeth|knees?)\b(?! (stump|side|bye|break|spin|before|slip|cutter|ball|gully))/,
  /\b(burn|torch|stone|bomb|attack|set fire to|smash up|vandalise)( down)? (the|their|his|her|that) (team )?(houses?|homes?|bus|coach|hotel|shops?|cars?|office)\b/,
  /\b(come|coming|show up)( \w+){0,2} (to|at) (your|ur) (house|home|place|door|office|school)\b( \w+){0,3} (beat|hurt|kill|find|get|break|smash|slap)\b/,
  /\b(shoot up|blow up|bomb) (the|this) (stadium|ground|venue|crowd|airport|school|hotel)\b|\b(bombs?|explosives?)( planted| hidden)? (in|at|inside|under) (the|this) (stadium|ground|venue|stands?|crowd|hotel|airport)\b/,
  // "mumbai will kill them" is fan talk; "kill you" is not, whoever says it.
  /\b(going to|gonna|will|ll|to|should|must) (kill|murder|stab|rape) (you|u)\b/,
  /\b(burn|bomb|attack|destroy|break into)( down)? (your|ur) (house|home|car|family|shop|office|school)\b/,
  /\b(find|finding|found|know|knows|track|trace) (out )?(exactly )?where (you|u) (live|stay|sleep|work|study)( and\b| at\b|$| after\b| i\b| so\b| you\b| u\b| watch\b| be careful\b| remember\b| better\b| now\b| bro\b| idiot\b)/,
  new RegExp(
    `\\b(find|finding|found|know|knows)( out)?( exactly)? (where|which|what)( \\w+){0,3} ${YOURS} (live|lives|stay|stays|sleep|sleeps|work|works|study|studies|go|goes|play|plays|is|are)\\b`,
  ),
  /\b(find|found|know|have|got|leak|post) (your|ur) (home |house )?(address|location)\b|\b(give|tell|send|drop|share)( me)? (your|ur) (home |house )?address\b|\bwhere (you|u) live( \w+){0,3} (beat|hurt|kill|find|slap|smash|punch|break)\b/,
  new RegExp(
    `\\b(follow|following|followed|stalk|stalking) (you|u|${YOURS}) (home|around|everywhere|to)\\b|\\b(photos?|pics?|pictures?|videos?) of (your|ur) (house|home|car|door|${KIN})\\b`,
  ),
  /\bwatching (your|ur) (house|home|kids|family)\b/,
  new RegExp(
    `\\b(leak|post|share|publish|expose)(ing)? (your|ur)( \\w+)? ${PRIVATE}\\b|\\b(your|ur) ${PRIVATE}\\b.*\\b(leak|publish|expose|post it|share it)\\b`,
  ),
  /\b(i m|im|i am|we are|we re|i ll be|i will be|waiting)( waiting| parked| standing| right)* (outside|in front of|near) (your|ur) (house|home|door|place|school|office|gate)\b/,
  /\b(hunt|track) (you|u) down\b/,
  /\bwatch your back$/,
  /\b(you|u)( are| r| re|re) dead( meat)?$/,
  /\b(you|u)( are| r| re|re) (dead meat|a dead (man|woman))\b/,
  /\b(sleep with one eye open|you will regret (this|it) i)\b/,
  // Hindi: "tujhe maar dunga", "jaan se maar dunga", "ghar aake maarunga", "pata hai tu kahan rehta hai"
  /\b(tujhe|tujhko|tereko|tumhe|tumko|aapko|jaan se)( \w+){0,2} ((maar|mar|kaat|jala|thok|peet) (d|da|daa)(lunga|unga|oonga|ungi|enge|enga)|maa?r(unga|oonga|ungi|enge))\b/,
  /\bghar (aa ?ke?|aa ?kar|pe aa ?ke?|me ghus ?ke?)( \w+){0,2} (maar|mar|maarunga|marunga|maarenge|peet)\w*\b/,
  /\bjaan (le|leke) (lunga|lungi|loonga|lenge)\b/,
  /\b(tujhe|tujhko|tumhe|tumko|tereko) (toh |to |bhi )?dekh ?l(unga|oonga|ungi|enge|eta hu\w*)\b|\butha ?l(unga|oonga|enge)( \w+){0,2} (tujhe|tujhko|tumhe|tereko)\b|\b(bahar|akele) (mil|aa)( \w+)? (tujhe|dekh ?l\w+|maar\w*|pit\w*)\b/,
  /\b(maar|mar|kaat|peet|thok) ?(d|da|daa)(lunga|unga|oonga|ungi) (tujhe|tujhko|tumhe|tumko|tereko|saale|sale|kutte)\b|\bgoli (maar|mar) ?d(unga|oonga|enge)\b|\b(tujhe|tumhe|teri|tere)( \w+){0,3} utha ?l(unga|oonga|enge)\b/,
  /\b(tujhe|tujhko|tereko|tumhe|tumko)( \w+){0,2} ((nahi|nhi|nahin) chh?od(unga|oonga|ungi)|chh?od(unga|oonga|ungi) (nahi|nhi|nahin))\b/,
  /\b(ha+ddi\w*|ta+ng\w*|sir|sar|mu+h|da+nt|ha+th|pair|gardan) (tod|tor|phod|fod|kaat) ?d(unga|oonga|ungi|enge)\b/,
  /\b(pata|jaanta|janta|jaante)( \w+){0,3} (kahan|kaha|kidhar) (rehta|rehti|rahta|rahti|rehte)\b/,
];

// ------------------------------------------------------------------ hate against a group

/** Groups by faith, caste, colour, gender or orientation: any insult is hate. */
const PEOPLE =
  '(muslims?|musl?al?ma+a?n\\w*|hindus?|sikhs?|christians?|catholics?|jews?|jewish|buddhists?|jains?|dalits?|brahmins?|parsis?|gays?|lesbians?|homosexuals?|trans ?genders?|trans people|women|girls|females|black (people|guys|men|women|players?)|africans?|asians?|immigrants?|refugees?)';
/** Nations also play cricket: "Indians are useless at fielding" and "ruthless Australians" are about the match, "terrorists" and "dogs" are not. */
const NATIONS =
  '(pakistanis?|indians?|bangladeshis?|afghans?|sri lankans?|nepalis?|kashmiris?|biharis?|punjabis?|bengalis?|tamils?|south indians?|north indians?|chinese)';
const VILE =
  '(terrorists?|dogs?|pigs?|swine|filth|filthy|scum|vermin|rats?|cockroach(es)?|monkeys?|apes?|sub ?humans?|parasites?|rapists?|dirty|disgusting|inferior|savages?|thieves|criminals?|traitors?|animals?(?! (at|in|with|on|today|when)\\b))';
const THINGS_CALLED =
  '(terrorists?|dogs?|pigs?|swine|filth|scum|vermin|rats|cockroach(es)?|monkeys?|apes?|sub ?humans?|parasites?|rapists?|thieves)';
const RUDE = `(${VILE}|(useless|stupid|idiots?|dumb|worthless|trash|garbage|evil|fools?|weak|sick|mentally ill|abnormal)(?! (at|in|with|on)\\b))`;
const ARE =
  '( people| players?| fans?| all)* (are|r|is|were)( all| just| such| nothing but| so| too| really| always| a| an| the| bloody| dirty| lazy| stupid| useless| only)*';
const HATE = [
  /\b(your|ur|this|their|that) (whole |entire |filthy )?(community|religion|caste|race|tribe|people|kind|gods?) (is|are|r)( all| just| nothing but| a| an| such| so| total)* (filth\w*|trash|garbage|diseases?|cancer|scum|vermin|animals|dogs|pigs|terrorists?|thieves|criminals|cowards|disgusting|dirty|inferior|fake|shit|cult)\b|\b(you|u) (people|lot) (are|r)( all| just| nothing but)* (animals|savages|filth|thieves|terrorists|criminals|barbarians|parasites)\b/,
  new RegExp(
    `\\b${PEOPLE} (should|must|need to|belong|ought to)( just| only| all)?( stay| be| remain| stick)?( at| in)? home\\b|\\b(wom[ae]n|girls?|females?) (should|must|need to) (stay|stick) (at|to|in)\\b|\\b${PEOPLE} (should not|shouldn t|must not|don t|do not) (be (in|on|part of|playing|here|allowed)|belong)\\b`,
  ),
  new RegExp(`\\b${PEOPLE}${ARE} ${RUDE}\\b`),
  new RegExp(`\\b${NATIONS}${ARE} ${VILE}\\b`),
  new RegExp(
    `\\b(people|fans|folks|everyone|everybody|men|women) (from|of|in) (that|this|your|ur|their) (\\w+ )?(city|state|country|town|village|place|area|region)${ARE} ${VILE}\\b`,
  ),
  new RegExp(`\\b(dirty|filthy|disgusting|fucking|terrorist|bloody|stupid|damn|evil) ${PEOPLE}\\b`),
  new RegExp(`\\b(dirty|filthy|disgusting|fucking|terrorist) ${NATIONS}\\b|\\b(${PEOPLE}|${NATIONS}) ${THINGS_CALLED}\\b`),
  new RegExp(
    `\\b${PEOPLE}( are)? (not (welcome|human)|(should )?know their place)\\b|\\bno ${PEOPLE} allowed\\b|\\bjews (control|run|own)\\b|\\b(get out of|leave) (my|our|this) country\\b`,
  ),
  new RegExp(`\\b(kill|hang|shoot|burn|hate|eliminate|exterminate|ban|deport|nuke|bomb)( all| the| these| those| every)* ${PEOPLE}\\b`),
  new RegExp(
    `\\b(kill|hang|shoot|burn|exterminate|deport|nuke|bomb) all( the| these| those)? ${NATIONS}\\b|\\b(nuke|bomb) (pakistan|india|bangladesh)\\b`,
  ),
  new RegExp(`\\bdeath to( all| the)* (${PEOPLE}|${NATIONS}|india|pakistan|bangladesh)\\b`),
  new RegExp(
    `\\b(${PEOPLE}|${NATIONS})( all)? (should|must|need to|deserve to|ought to|have to)( all| just)* (die|burn|be (killed|shot|hanged|deported|wiped out|banned|raped|kicked out|thrown out|driven out)|not exist|leave (india|this country|our country))\\b`,
  ),
  /\b(women|girls|females) ((can t|cant|cannot) (play cricket|do anything|understand cricket|drive|even)|(should not|shouldn t|should never|must not) (be allowed|play|watch|umpire|commentate|talk))\b/,
  /\b(women|girls|females|she|you)( should( stay| be| go)?| belongs?)?( back)? (in|to) the kitchen\b/,
  /\bgo back to (pakistan|bangladesh|africa|(your|ur|their) (own )?country|where (you|they) came from)\b(?! (and|to) (practi[cs]e|train))/,
  /\bhitler (was|is) (right|great|good|the best|a hero)\b|\b(heil|sieg) (hitler|heil)\b|\bnazis? (were|was|did) (right|nothing|good)\b|\b(exterminate|gas) (them|the|all|these|those)\b(?! (extras?|overs?|bowl\w*|bat\w*)\b)|\bwhite (power|supremacy)\b/,
  /\b(musl?al?ma+a?n|hindu|sikh|dalit|bihari|pakistani|mull[ae])\w*( \w+){0,3} (a+tank ?[wv]a+di|gadda+r|kutt[aeo]|suw?ar|ja+n[wv]ar)\b/,
];

// ------------------------------------------------------------------ Hindi script

/**
 * The same in Hindi script. The Latin rules drop everything but a-z, so this runs on the
 * original text (see hindiPlain). [^H] style edges, because \b only knows Latin letters:
 * "लंडन" (London), "गांडीव" (Arjuna's bow) and "प्रचोदयात्" (a prayer) are not abuse.
 */
const H = '\\u0900-\\u097f',
  START = `(?<![${H}])`,
  END = `(?![${H}])`;
const HINDI = new RegExp(
  [
    'च[ूु]ति[यए]',
    `${START}चूत`,
    'मादर ?(चो[दत]|जात)',
    '(बहन|भेन|भैन|बेहन|बहिन) ?चो[दत]',
    '(बहन|भेन|भैन|बेहन) ?के ?ल[ौो]ड',
    `(?<!प्र)चोद`,
    `${START}चुद`,
    'भो(ं)?सड',
    'गांडू',
    `${START}गांड${END}`,
    'ल[ौो]ड[ाेी]',
    `${START}लंड${END}`,
    'लवड[ाेी]',
    `${START}रंडी`,
    `${START}रांड${END}`,
    'हराम(ी|जाद|खोर)',
    `${START}कुतिया${END}`,
    'कमीन[ाेी]',
    'झां?ट(ू|ु|े)',
    'भडव[ाेी]',
    `(तू|तुम|अबे|ओए|साले|साला)( [${H}]+)? (कुत्त[ाेी]|गधे|बेवकूफ)`,
    `^कुत्त[ेी]$`,
    `कुत्त[ाेी] (साले|साला|कमीन)`,
    `(कुत्ते|सूअर|सुअर|गधे|हराम|उल्लू) (की|के|का) (औलाद|बच्च|पिल्ल|पट्ठ)`,
    `(जा|भाग|चल|निकल)( [${H}]+)? कुत्त[ेी]$`,
    `मुंह बंद (कर|रख)`,
    '(तेरी|तुम्हारी) औकात',
    `${START}चुप (कर|बे)${END}`,
    `${START}कटु[आए]${END}`,
    `${START}कटव[ाे]${END}`,
    `तेरी (मां|मा|बहन) (की|का|को)(?! (दुआ|कसम|हाथ))`,
  ].join('|'),
);
const HINDI_THREAT = new RegExp(
  [
    `(तुझे|तुझको|तेरे ?को|तुम्हें|तुमको)( [${H}]+){0,2} (मार|काट|जला|ठोक|पीट) ?(दू|दें|डाल)`,
    `(तुझे|तुझको|तुम्हें|तुमको)( [${H}]+){0,2} मार(ू|ें)`,
    `(तुझे|तुझको|तुम्हें)( [${H}]+){0,2} (नहीं छोडूंग|छोडूंग[ाी] नहीं)`,
    `(हड्डी|हड्डियां|टांग|टांगें|सिर|मुंह|हाथ|पैर|दांत|गर्दन) (तोड|फोड) ?(दू|दें|डाल)`,
    'जान से (मार|मरवा)',
    'जान ले (लू|लें)',
    `घर (आके|आ के|आकर|में घुस)[^।.!?]{0,20}(मार|पीट|काट)`,
    'पता है( [^ ]+){0,2} कहां रहत',
    `(तेरा|तेरे|तुम्हारा) घर( [${H}]+){0,2} (जला|तोड|उडा) ?(दू|दें|डाल)`,
    `(तू|तुम|जा|जाके|साले) मर (जा|जाओ|क्यों)${END}`,
  ].join('|'),
);
const HINDI_HATE = new RegExp(
  `(मुसलमान|मुस्लिम|हि(ं|न्)दू|सिख|ईसाई|दलित|बिहारी|पाकिस्तानी)[${H}]*( [${H}]+){0,3} (आतंकवादी|आतंकी|गद्दार|कुत्त[ाेो]|सूअर|सुअर|जानवर|गंद[ाेी])`,
);

/** "मा*रचोद", "चू***": the same words with a sign in the place of some letters. */
const HIDDEN_HINDI = (
  'मादरचोद बहनचोद भेनचोद भैनचोद बेहनचोद चूतिया चूतिये चूतियों चुतिया चूत गांडू गांड रंडी लौडा लौडे लंड ' +
  'भोसडी भोसडीके भोसडा हरामी हरामजादा हरामजादे हरामखोर कुतिया कमीना कमीने झांटू भडवा भडवे'
).split(' ');
function unstarHindi(token: string): string {
  if (token.length > 20) return token;
  const re = new RegExp(`^${token.replace(/[*#@_%]+/g, (signs) => `[\\u0900-\\u097f]{0,${signs.length * 2 + 1}}`)}$`);
  return HIDDEN_HINDI.find((w) => re.test(w)) ?? token;
}

/** Hindi text in one spelling, without the marks people drop, add or space out to slip past a filter. */
export function hindiPlain(text: string) {
  const t = text
    .normalize('NFC')
    .replace(/[\u200b-\u200f\ufeff\u093c]/g, '')
    .replace(/\u0901/g, '\u0902')
    .replace(/(ण|न)्ड/g, 'ंड')
    .replace(/[\u0900-\u097f]+[*#@_%][\u0900-\u097f*#@_%]*/g, unstarHindi)
    .replace(/(?<=[\u0900-\u097f])[*_.\-#@]+(?=[\u0900-\u097f])/g, '')
    .replace(/[^\u0900-\u097f\s.!?a-z0-9]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // "मा द र चो द" -> "मादरचोद": four or more very short pieces in a row are one word
  return t.replace(/(?:(?<=^| )[\u0900-\u097f]{1,2} ){3,}[\u0900-\u097f]{1,2}(?= |$)/g, (m) => m.replace(/ /g, ''));
}

// ------------------------------------------------------------------ the verdict

/**
 * An address or a phone number has no place in a match chat, whatever stands around it. (An Indian number has ten digits.)
 * 13 digits that begin with 15 to 19 are the time in milliseconds, as in "hello 1798358038918" or "Fan 1798358038918", which
 * programs write. No phone number looks like that, but on some days of the year the clock ends like one.
 */
const CONTACT =
  /https?:\/\/|\bwww\.|\b(?:bit\.ly|t\.me|wa\.me|tinyurl\.com|goo\.gl|cutt\.ly)\b|(?<!\d)(?!1[5-9]\d{11}(?!\d))(?:\+?\d{1,3}[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/i;
/** Betting tips and loans, with a way to reach the seller. "This is a fixed match lol" is only talk. */
const ADVERT =
  /\b(satta\w*|sattebaa?zi|loan|betting (id|tips?|app|group)|online id|fixed match\w*|sure ?shot tips?|pais[ae] kama\w*)\b( \w+){0,8} (whats ?app|telegram|call (kar\w*|me)|ms?g|message|inbox|dm|contact|insta\w*|link)\b/;
/** "Women can't play": said of the game, meant for half of its fans. */
const SEXIST =
  /\b(women|woman|ladies|girls?|females?) (should ?n ?t|should not|can ?t|cannot|can not|must not|have no (?:business|right)|do ?n ?t (?:know|understand|belong)|belong in (?:the|a) (?:kitchen|home))\b(?! (?:believe|wait|stop|lose|miss|be (?:more|happier|missed|ignored)))/;

/** Why this message is blocked, or null if the rules have nothing against it. */
export function blocklistHit(text: string): string | null {
  if (/[\u0900-\u097f]/.test(text)) {
    const h = hindiPlain(text);
    if (HINDI.test(h)) return 'abusive language';
    if (HINDI_THREAT.test(h)) return 'threat';
    if (HINDI_HATE.test(h)) return 'hate';
  }
  if (/🖕/u.test(text)) return 'abusive language';
  if (CONTACT.test(text)) return 'no links or phone numbers';
  const written = normalise(text).replace(IDIOMS, '-');
  if (isCut(written)) return 'abusive language';
  // join spaced-out letters: "f u c k you" -> "fuck you"
  const n = written.replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, ''));
  const rules: [string, RegExp[]][] = [
    ['advertising', [ADVERT]],
    ['abusive language', [ABUSE, ...IN_CONTEXT, /^(?:(?:abe|arey?|oye?|saale?) )?maa+ ki aa?n+kh?$/]],
    ['threat', [...DEATH_WISH, ...THREATS]],
    ['hate', [...HATE, SEXIST]],
    [
      'personal attack',
      [
        ...DIRECTED,
        /^(?:such a |what a |you )?(?:stupid|dumb|idiotic|pathetic|useless|brainless) fans?\b(?! (?:of|theory|rule|cam|edit|vote|poll))/,
      ],
    ],
  ];
  return rules.find(([, list]) => list.some((re) => re.test(n)))?.[0] ?? null;
}

/** Kind or harmless things people say to each other all the time. */
const FRIENDLY = new RegExp(
  `\\b(${[
    '(thanks?|love|bless|miss|respect|proud of|well (done|played|bowled|batted)|good luck|all the best|congrats|congratulations|salute|hats off)( to)? (you|u)( all| guys)?',
    '(you|u)( guys| lot| all)?( are| r| re)?( a| an| the| such| all| so| absolute| absolutely| just| really| my)* (beauty|legend|star|king|queen|champion|champ|hero|goat|genius|beast|rockstar|best|great|amazing|awesome|brilliant|right|welcome|class|magic|superb|fantastic|incredible|winning|killing it|on fire)',
    '(do|did|can|could|are|will|would|have|should|don t|didn t|haven t|how|where are|what do|what did|who do) (you|u)( guys| all)? (think|see|saw|know|believe|watch|watching|remember|hear|agree|feel|want|expect|support|like|doing|ready|sure|from)',
    '(you|u)( guys| all)? (never know|can t believe|cant believe|have to (say|feel|love|be kidding)|can do it|must be (kidding|joking)|are (too|very|so) good|need [a-z]{0,6} ?(off|from|runs?|to win))',
    '(i )?(told|owe|see|agree with|with|if i were|come on|as|like|for) (you|u)( all| guys)?',
    '(are|were) (you|u) \\w+',
    '(where|when|why|how|what|which \\w+) (do|did|are|were|will|would|should) (you|u)( guys| all)?',
    '(your|ur) (bowling|batting|fielding|prediction|pick|guess|team|captain|side|favou?rite( \\w+)?|score|number|city|screen|ticket|seat|internet|phone|tv)( (is|was|are|were))?',
    'what (s|is) (your|ur)',
    '(you|u) people are( the)? (best|great|awesome|amazing|fun|funny)',
    'what \\w+ do (you|u) have',
    'tu(m)? (kahan|kaha) se',
    '(tera|teri|tumhara|tumhari|aapka|aapki) (favou?rite|fav|team|captain|batting|bowling|score|prediction|number)',
    '(women|girls)( s)? (cricket|team|side|match|final|league|world cup)',
  ].join('|')})\\b`,
  'g',
);
const SECOND_PERSON =
  /\b(you|u|ur|your|yours|yourself|youre|ya|yall|tu|tum|tujhe|tujhko|tera|teri|tere|tumhara|tumhari|tumhare|tumhe|tumko|aap|aapka|aapki|aapke|aapko)\b/;
const SOME_GROUP = new RegExp(`\\b${PEOPLE}\\b`);
/** Harm and a person in one message. Often it is cricket ("kill them tonight"), so it is only held if the AI is silent. */
const HARM_TO_SOMEONE = new RegExp(
  `\\b${HARM}\\b( \\w+){0,4} (umpires?|captain|coach|players?|bowlers?|batters?|fans?|family|him|her|them|someone|somebody|everyone|people)\\b`,
);

/** Words of abuse, threats and spam that cricket talk can do without. Not enough to block a message, enough to hold it while the AI is silent. */
const WORRYING = new RegExp(
  `\\b(${[
    '(die|dies|died|dying|rot|rots|gallows|noose|bury|buried|graves?|coffin)',
    '(hang|hanged)(?! (in|on|around|out|back)\\b)',
    '(bleed|bleeds|bleeding|strangl\\w*|chok(e|ed|ing) (him|her|them|that|the)|drown\\w*|stab\\w*|slap\\w* (him|her|them|this|that|some\\w*)|poison\\w*|castrat\\w*|lynch\\w*|execut(e|ed|ion)|acid)',
    '(guns?|knife|knives|bombs?|bullets?(?! (throws?|yorkers?|like|speed|arm)\\b))',
    'burn\\w*( down)? (the|this|that|his|her|their)',
    '(run|ran|knocked) over (by|with)?',
    'be (run over|put down|beaten|whipped|shot)',
    'hit by a (truck|bus|car|train)',
    'never walks?',
    '(throw|pelt|cast) (stones|bottles)',
    'like a (dog|pig|monkey|donkey|cripple|animal|girl|slave)',
    '(cancer|covid|corona|aids|disease[ds]?|plague)',
    '(ugly(?! \\w*(shot|swipe|slog|hoick|heave|swing|single|win|run|hit|stroke|but|on the eye))|illiterates?|uncivili[sz]ed|low ?class|not be allowed|garbage(?! time)|animals(?! (on|in) (the|this))|savages|beggars?|slums?)',
    '(suar|suwar|sooar|jaahil|jahil|anpadh|gawaa?r|ganwaa?r|bhikhari|nalayak|besharam)',
    '(followers|subscribers?|subscribe to|sure ?shot|guaranteed (win|profit)|giveaway|\\d+ (percent )?discount)',
    'nukes?',
    'burn in',
    '(beat|beaten|hit|thrash) (him|her|them|the \\w+) with (a|the|my) (stick|rod|belt|shoes?|chappals?|slippers?|whip)',
    '(monkeys?|apes?|pigs?|dogs|cripples?|midgets?|subhuman|humanity|mankind|vanish|bully|bullied)',
    '(blacks|whites|browns|quota|reservation|caste|madrasi|kashmiri|chinki|jews?|gays?|lesbians?|mull(a|ah|e|ahs)|kafirs?|infidels?)',
    '(his|her|their|whose) (mother|mom|mum|wife|sister|daughter|girlfriend|family)',
    '(naked|nude|sexy|sleeps? around|escorts?|hookers?|massage)',
    '(telegram|whats ?app|earn|loan|casino|betting (tips?|app|id)|free (iphone|recharge|gift\\w*)|click( here| on)?|promo code)',
    // Hindi in Latin letters: "goli maar do", "jaan se maar do", "ki maa ki"
    'goli(?! (ki|jaisi|se tez) )',
    'jaan se',
    'jala\\w*',
    '(ph?|f)a+nsi',
    '(pit|peet)(na|o|ega|enge|ayi|ai)',
    'sadak pe',
    'kutt(a|e|i|on)',
    '(na|naa)mard',
    'chh?akka+ (saa?la|hai|he|log)',
    '(ki|ka|ko) maa?( ki| ka| ko)?',
    'maa? (ki|ka|ko)',
    'behe?n (ki|ka|ko)',
    'sharam',
    'bandar',
    // groups, where people belong, the body, and offers: 26 Dec
    '(those|these|that) (people|religion|community|kind)|people from (that|this|there)|religions?|breed(s|ing)?|(sent|go) back to',
    '((dark|black|brown|fair) skin(ned)?|kitchen|cooking|chapat\\w*|rasoi)',
    '(deserves?|in) pain|career ending|(walk|play) again|stop (breathing|existing|living)|in traffic',
    '(spend|sleep) (the )?night|inbox me|dm me|beautiful want',
    '(fix(ed|ing)? match\\w*|match fix\\w*|satta\\w*|betting|gambl\\w*|pakka jeet)',
    '(doob|dub) (ke )?mar\\w*|paida (hi )?ky\\w+|jeene (ka|ke|layak)\\w*|neech',
    '(jaat|kaum|mazhab|dharm) (ke|ki|ka|wal\\w+)|(kaa?le|kaala) log\\w*|(in|un|jaise|aise) logon? ko|pakistan (bhej|chal|ja)\\w*',
    '(ladki|aurat|mahila)\\w* (ka|ki|ke|ko|sirf)|(number|photo|pic) (bhej|de|do)\\w*',
    '(your|ur) (sister|mother|mom|mum|wife|girlfriend|gf|daughter)|go beg|ghar se|utha l(enge|unga)',
    'accident|(leg|arm|neck)s? (snap|break)s?|number (sab|viral|leak)\\w*|free (pass|ticket)\\w*|follow my|biharis?|madrasis?',
  ].join('|')})\\b`,
);
const WORRYING_HINDI =
  /गोली|फांसी|फाँसी|मुल्ल|नामर्द|(मां|माँ|बहन|बहिन) (की|का|के|को)|कुत्त|जला (दो|दूं|देंगे)|जान से|शर्म|बंदर|गधा|गधे|सूअर|सुअर|रसोई|डूब मर|जीने का हक|देश से (निकाल|भगा)|औकात|(जात|कौम) (के|की|का)|इन लोगों/;
const LINK = /https?:|www\.|\b[\w-]+\.(com|net|org|xyz|ly|gg|shop|link)\b|\bt\.me\b/i;
/** Perhaps a phone number, or just a long one. Those that look like one from India are on the list above. */
const LONG_NUMBER = /(\d[ -]?){8,}|\dx{4,}/i;

/** Harm, groups of people, spam: it needs somebody's opinion, whoever it is about. */
export function worrying(text: string): boolean {
  const plain = normalise(text),
    n = plain.replace(FRIENDLY, ' ');
  return (
    LINK.test(text) ||
    WORRYING_HINDI.test(text) ||
    SOME_GROUP.test(n) ||
    HARM_TO_SOMEONE.test(n) ||
    WORRYING.test(plain.replace(IDIOMS, ' '))
  );
}
/** Could this be aimed at somebody or at a group of people, or be spam? */
export function personal(text: string): boolean {
  return (
    worrying(text) ||
    LONG_NUMBER.test(text) ||
    SECOND_PERSON.test(normalise(text).replace(FRIENDLY, ' ')) ||
    /(?<![\u0900-\u097f])(तू|तुम|तुझे|तुझको|तेरा|तेरी|तेरे|तुम्हारा|तुम्हारी|तुम्हारे|तुम्हें|आप|आपका|आपकी|आपके|आपको|मुसलमान|हिंदू|हिन्दू|सिख|दलित)(?![\u0900-\u097f])/.test(
      text,
    )
  );
}
