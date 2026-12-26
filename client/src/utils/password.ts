/** What people type most, and so what is tried first on somebody else's account. */
const COMMON =
  /^(?:password|passw0rd|p@ssw0rd|pass|qwerty|asdf(?:gh)?|zxcvbn|letmein|welcome|admin|login|test(?:ing)?|demo|user|guest|secret|iloveyou|monkey|dragon|sunshine|princess|football|cricket|krikbuzz|india|bharat|mumbai|chennai|sachin|dhoni|virat|kohli|rohit|msd|abc)[\d@#!$*._-]*$/;
const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', '09876543210', 'qwertyuiopasdfghjklzxcvbnm'];

/** Would somebody guess this quickly? Only a hint on the form: the server takes any password of 6 characters or more. */
export function easyToGuess(password: string, ...about: string[]): boolean {
  const p = password.toLowerCase();
  if (COMMON.test(p) || new Set(p).size < 3 || (/^\d+$/.test(p) && p.length < 12) || ROWS.some((r) => r.includes(p))) return true;
  // Your own name or address with a number behind it
  const words = about.flatMap((a) => a.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 2);
  return words.some((w) => p.includes(w) && p.length - w.length < 5);
}
