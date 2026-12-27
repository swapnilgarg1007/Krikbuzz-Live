import { blocklistHit, normalise } from '../ai/moderation-rules.js';

/**
 * Display names. They stand next to every chat message and on the leaderboard, so they
 * follow the rules chat follows. They are checked by rules only, not by the AI: a small
 * model takes real names ("Lund", "Dikshit", "Randi") for abuse, and somebody who can't
 * sign up under their own name is worse than a rude name that slips through.
 */

/** Characters nobody can see, and the ones that turn the text around them back to front. */
const INVISIBLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb]|[\u{e0000}-\u{e0fff}]/gu;
/** Joiners are part of the spelling in Hindi, Tamil and other scripts, and inside some emoji. Anywhere else they are invisible. */
const STRAY_JOINER =
  /(?<![\p{M}\p{Extended_Pictographic}\ufe0f\u{1f3fb}-\u{1f3ff}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Sinhala}])[\u200c\u200d]|[\u200c\u200d](?![\p{L}\p{Extended_Pictographic}])/gu;
/** Accents piled on one letter until they cover the lines around it. */
const PILED_UP = /(\p{M}{4})\p{M}+/gu;

/** The name as we store it: one line, nothing invisible. */
export const cleanName = (name: string) =>
  name.replace(/\s+/g, ' ').replace(INVISIBLE, '').replace(STRAY_JOINER, '').replace(PILED_UP, '$1').replace(/\s+/g, ' ').trim();

/** Real first names and surnames that are also on the list of rude words. They pass next to another name. */
const ALSO_NAMES = /^(randi|lauda|negro|chamar|jhantu)$/;
/** Said to or about somebody, so what stands next to it is no surname: "randi ka", "tu loda". */
const NO_NAME = /^(k[aeio]|baaz|le|teri?|tera|mera|tu|tum|you|u|your|my)$/;
/** Words that no name contains, even run together: "xXfuckyouXx", "madarchod99". */
const INSIDE =
  /fuck|fcuk|nigg(er|a)|faggot|asshole|bitch(?!am|ell)|whore|(?<!the)rapist|m(a+|o)(d|dh|th)(a|e)?r?cho+d|(b|bh)(e|eh|ai|ehe)n+cho+d(?!ankar)|bh?osd(i|a)|chutiy[ae]|pornstar/;

/** Harmless in a chat message (a dog did run onto the field), an insult as somebody's whole name. */
const AS_A_NAME = /^(hijr[ae]|kutt[ae]|gadh[ae]|suw?ar|idiot|moron)s?$|\bterrorists?\b/;

/** Why nobody may be called this, or null if it's fine. */
export function whyNameRejected(name: string): string | null {
  if (!/[\p{L}\p{N}]/u.test(name)) return 'it needs at least one letter';
  // "fuck_you", "FuckYou" and "madar.chod" are read as separate words, and again with nothing in between
  const plain = normalise(name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/[_.-]+/g, ' ')),
    words = plain.split(' ');
  if ([plain, normalise(name)].some((t) => INSIDE.test(t.replace(/ /g, '')))) return 'abusive language';
  if (AS_A_NAME.test(plain)) return 'abusive language';
  if (words.length > 1 && !words.some((w) => NO_NAME.test(w)) && words.some((w) => ALSO_NAMES.test(w))) {
    const rest = words.filter((w) => !ALSO_NAMES.test(w)).join(' ');
    return rest ? blocklistHit(rest) : 'abusive language';
  }
  return blocklistHit(name) ?? blocklistHit(plain);
}

/** Names that read as if the site itself were speaking. */
const OFFICIAL =
  /^(the )?(krik ?buzz|admin(istrator)?s?|mod(erator)?s?|official|support|system|server|staff|owner|host|bot|ai|commentator|umpire)( (krik ?buzz|live|ai|admin(istrator)?|mod(erator)?|team|support|official|bot|staff|chat|assistant|desk|app))*$/;

/**
 * The name other people see. An account from before these rules may have an abusive name:
 * it is shown as "Fan 108". A fan called "Admin" is allowed, but shown as a fan. The admin's
 * login stands in the README, so anybody may be speaking under that name: it says so.
 */
export function shownName(u: { id: number; name: string; role?: string }): string {
  if (u.role === 'admin') return `${u.name} (public login)`;
  const name = cleanName(u.name);
  if (whyNameRejected(name)) return `Fan ${u.id}`;
  return OFFICIAL.test(normalise(name)) ? `${name} (fan)` : name;
}
