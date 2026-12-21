import { chat, llmEnabled } from './llm.js';

/**
 * Chat moderation in two layers:
 *  1. A fast local blocklist (English + common Hindi abuse, with leetspeak
 *     normalisation). Catches the obvious cases instantly and works offline.
 *  2. An LLM classifier for abuse the list misses (threats, slurs, harassment).
 *     If the LLM times out we fail OPEN for messages the blocklist passed,
 *     so chat stays usable; the blocklist is the safety net.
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
 * Insults aimed at a person ("you are an idiot", "ur a loser") and threats.
 * Criticism of play ("stupid shot", "pathetic bowling") stays allowed: an
 * insult word only blocks when it is directed at "you".
 */
const INSULT = '(idiot|moron|stupid|dumb|loser|fool|clown|scum|trash|garbage|pathetic|worthless|useless|ugly|imbecile|jerk|donkey|pig|dog)s?';
const DIRECTED = [
  new RegExp(`\\b(you|u|ur|ura|youre|you re|your)( are| r| is)?( such| so| a| an| the| total| complete| big| fucking)* ${INSULT}\\b`),
  new RegExp(`\\b${INSULT} (you|u)\\b`),
  /\b(shut up|stfu|get lost)\b/,
  /\b(i ?ll|i will|gonna|going to|will) (kill|hurt|beat|find|rape) (you|u|him|her|them)\b/,
  /\b(go|hope you|you should|u should) (die|kill yourself|hang yourself)\b/,
];

export function blocklistHit(text: string): string | null {
  // join spaced-out letters: "f u c k you" -> "fuck you"
  const n = ` ${normalise(text).replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, ''))} `;
  for (const re of DIRECTED) if (re.test(n)) return 'personal attack';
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
