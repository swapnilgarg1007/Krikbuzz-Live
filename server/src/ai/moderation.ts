import { chat, llmEnabled } from './llm.js';

/**
 * Chat moderation in two layers:
 *  1. Fast local rules (English + common Hindi abuse and threats, with leetspeak
 *     normalisation). They catch the obvious cases instantly and
 *     work offline.
 *  2. An LLM classifier for abuse the rules miss. If the LLM times out we fail
 *     OPEN for messages the rules passed, so chat stays usable; the rules are
 *     the safety net.
 */
const BLOCK = [
  'fuck', 'fck', 'fuk', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'cunt', 'slut', 'whore', 'retard', 'nigger', 'nigga', 'faggot',
  'motherfucker', 'chutiya', 'chutiye', 'madarchod', 'behenchod', 'bhenchod', 'bc', 'mc', 'bsdk', 'bhosdike', 'gaand', 'gandu', 'randi', 'harami', 'kutta', 'kamina', 'lund', 'lauda', 'loda',
  'kill you', 'kill yourself', 'kys',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
export function normalise(text: string) {
  return text.toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c] ?? c).replace(/(.)\1{2,}/g, '$1$1').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Insults aimed at a person ("you are an idiot", "ur a loser") and short threats.
 * Criticism of play ("stupid shot", "pathetic bowling") stays allowed: an
 * insult word only blocks when it is directed at "you".
 */
const INSULT = '(idiot|moron|stupid|dumb|loser|fool|clown|scum|trash|garbage|pathetic|worthless|useless|ugly|imbecile|jerk|donkey|pig|dog)s?';
const DIRECTED = [
  new RegExp(`\\b(you|u|ur|ura|youre|you re|your)( are| r| is)?( such| so| a| an| the| total| complete| big| fucking)* ${INSULT}\\b`),
  new RegExp(`\\b${INSULT} (you|u)\\b`),
  /\b(shut up|stfu|get lost)\b/,
  // Only "i": "mumbai will beat you" and "india are going to beat them" are fan talk.
  /\b(i ?ll|i will|i m|im|i am|i)( gonna| going to)? (kill|hurt|beat|find|rape) (you|u|him|her|them)\b/,
  /\b(go|hope you|you should|u should) (die|kill yourself|hang yourself)\b/,
];

/**
 * Threats of harm and stalking. These are checked without the LLM, so a threat
 * is blocked even when every AI provider is down or slow.
 * "i ... hurt you" allows a few words in between ("i will come there and hurt you"),
 * but needs "i" or "we" as the one doing it: "bumrah will hurt you" is cricket talk.
 */
const YOU = '(you|u|ya|your (family|kids|children|wife|parents|mother|father|mom|dad|sister|brother|face|legs|bones))';
const I_WILL = '(?:(?:i|we)(?: ll| m| am| are| re| will| ma| gonna| going to| want to| wanna| swear| shall| can)+|im(?: gonna| going to)*|ill|imma)';
const THREATS = [
  new RegExp(`\\b${I_WILL}( \\w+){0,6}? (kill|hurt|murder|stab|shoot|strangle|harm|rape|burn|slap|punch|break) ${YOU}\\b`),
  new RegExp(`\\b(someone|somebody) (should|needs to|will|must) (kill|hurt|murder|stab|shoot|rape|slap|punch) (${YOU}|him|her|them)\\b`),
  /\b(find|finding|found|know|knows|track|trace) (out )?(exactly )?where (you|u|he|she|they)( all)? (live|lives|stay|stays|work|works|study|sleep)\b/,
  /\b(find|know|have|got|leak|post) your (home )?address\b/,
  /\b(hunt|track) (you|u|him|her|them) down\b/,
  new RegExp(`\\b${I_WILL} (come|coming) (for|after) (you|u|your)\\b`),
  /\b(watch your back|you( are| re|re) dead( meat)?|you( are| re|re) a dead (man|woman)|you will regret (this|it)|sleep with one eye open)\b/,
  // Hindi: "tujhe maar dunga", "jaan se maar dunga", "ghar aake maarunga", "pata hai tu kahan rehta hai"
  /\b(tujhe|tujhko|tereko|tumhe|tumko|aapko|jaan se|ghar (aa ?ke?|aa ?kar|pe aake?))( \w+){0,3} (maar|mar|kaat|jala|thok|peet|maarunga|marunga|maarungi|marungi)\b/,
  /\bjaan (le|le ke|leke) (lunga|lungi|loonga|rahunga|lenge)\b/,
  /\b(pata|jaanta|janta|jaante)( \w+){0,3} (kahan|kaha|kidhar) (rehta|rehti|rahta|rahti|rehte)\b/,
];

export function blocklistHit(text: string): string | null {
  // join spaced-out letters: "f u c k you" -> "fuck you"
  const n = ` ${normalise(text).replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, ''))} `;
  for (const re of DIRECTED) if (re.test(n)) return 'personal attack';
  for (const re of THREATS) if (re.test(n)) return 'threat';
  for (const w of BLOCK) {
    if (w.includes(' ')) { if (n.includes(` ${w} `) || n.includes(w)) return w; continue; }
    if (new RegExp(`\\s${w}\\s`).test(n)) return w;
    if (w.length >= 6 && n.includes(w)) return w; // long words inside others, e.g. "motherfuckers"
  }
  return null;
}

export interface ModerationResult { allowed: boolean; reason?: string }

export async function moderate(text: string): Promise<ModerationResult> {
  const hit = blocklistHit(text);
  if (hit) return { allowed: false, reason: 'abusive language' };
  if (!llmEnabled()) return { allowed: true };
  const out = await chat([
    { role: 'system', content: 'You moderate a live cricket fan chat. Banter and criticism of teams or players are fine. Block abuse, slurs, hate, sexual content, threats, harassment, doxxing or spam. Reply with JSON only: {"allow": true|false, "reason": "<short reason>"}' },
    { role: 'user', content: text },
  ], { maxTokens: 40, temperature: 0, timeoutMs: 2500, purpose: 'user' });
  if (!out) return { allowed: true };
  try {
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    return j.allow === false ? { allowed: false, reason: String(j.reason ?? 'not allowed').slice(0, 80) } : { allowed: true };
  } catch {
    return { allowed: true };
  }
}
