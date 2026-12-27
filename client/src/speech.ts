/**
 * Answers read aloud. A question that was spoken is answered aloud too (and on screen);
 * a typed one only on screen. The browser's own voice does it, so it costs nothing.
 */
const synth = () => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);
/** The answer being read. Only this one may report, and keeping hold of it matters: Chrome forgets to say that a forgotten one is over. */
let current: SpeechSynthesisUtterance | null = null;

const NAME = "((?:\\p{Lu}[\\p{L}'-]+ ?){1,3})";
/** An answer as a commentator would say it: "83/2" is "83 for 2", "c Rao b Khan" is "caught Rao, bowled Khan". */
export const spoken = (answer: string) =>
  answer
    .replace(new RegExp(`\\bc ${NAME}b (?=\\p{Lu})`, 'gu'), (_, who: string) => `caught ${who.trim()}, bowled `)
    .replace(new RegExp(`\\bst ${NAME}b (?=\\p{Lu})`, 'gu'), (_, who: string) => `stumped ${who.trim()}, bowled `)
    .replace(/\bc & b (?=\p{Lu})/gu, 'caught and bowled ')
    .replace(/\blbw b (?=\p{Lu})/gu, 'l b w, bowled ')
    .replace(/(?<=[,;(] ?)b (?=\p{Lu})/gu, 'bowled ')
    .replace(/\b(\d+)\/(\d+)\b/g, '$1 for $2')
    .replace(/\*/g, ', not out')
    .replace(/>(?=\d)/g, 'more than ')
    .replace(/\bov\b/g, 'overs');

/** Reads it out, if this browser can. `onChange` says when the voice really starts and when it is over: some phones refuse without a word. */
export function readAloud(answer: string, onChange: (reading: boolean) => void) {
  const s = synth();
  if (!s) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(spoken(answer));
  u.lang = 'en-IN'; // answers are in English, whatever language the question was in
  const voices = s.getVoices();
  u.voice = voices.find((v) => v.lang.replace('_', '-') === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en')) ?? null;
  u.onstart = () => {
    if (current === u) onChange(true);
  };
  u.onend = u.onerror = () => {
    if (current === u) {
      current = null;
      onChange(false);
    }
  };
  current = u;
  s.speak(u);
}
export function stopReading() {
  current = null;
  synth()?.cancel();
}
