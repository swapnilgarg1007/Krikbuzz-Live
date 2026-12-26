const UNITS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100_000, million: 1_000_000, crore: 10_000_000 };
const NAMED: Record<string, number> = {
  nil: 0,
  duck: 0,
  couple: 2,
  pair: 2,
  brace: 2,
  twice: 2,
  thrice: 3,
  'hat-trick': 3,
  hattrick: 3,
  dozen: 12,
  'half-century': 50,
  century: 100,
  ton: 100,
};
const COUNTABLE = /^(runs?|wickets?|sixes|fours|balls?|overs|boundaries|deliveries|dots?|extras|sixers?)$/;

/**
 * Every number written in words becomes digits: "seven hundred and five" -> "705". What the AI
 * writes is checked against the data after that, so "seven hundred runs" is a figure like 700.
 */
export function wordsToDigits(text: string): string {
  const parts = text.replace(/(\p{L})-(?=(one|two|three|four|five|six|seven|eight|nine)\b)/giu, '$1 ').split(/(\s+|[.,;:!?()]+)/);
  const word = (i: number) => (parts[i] ?? '').toLowerCase();
  const value = (w: string) => {
    const u = UNITS.indexOf(w);
    if (u >= 0) return u;
    const t = TENS.indexOf(w);
    return t >= 0 ? (t + 2) * 10 : null;
  };
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = word(i);
    if (w in NAMED) {
      out.push(String(NAMED[w]));
      continue;
    }
    const startsScale = w in SCALE;
    if (value(w) === null && !startsScale) {
      out.push(parts[i]);
      continue;
    }
    let total = 0,
      cur = 0,
      j = i,
      end = i;
    while (j < parts.length) {
      const x = word(j),
        v = value(x);
      if (v !== null) {
        if (cur % 100 !== 0 && !(cur % 100 >= 20 && cur % 10 === 0 && v < 10)) break;
        cur += v;
        end = j;
      } else if (x in SCALE) {
        if (SCALE[x] === 100) cur = (cur || 1) * 100;
        else {
          total += (cur || 1) * SCALE[x];
          cur = 0;
        }
        end = j;
      } else if (!(x === 'and' && cur + total > 0 && value(word(j + 2)) !== null)) break;
      if (!/^\s+$/.test(parts[j + 1] ?? '')) break;
      j += 2;
    }
    const n = total + cur,
      single = end === i;
    const next = word(end + 2);
    // "one of the best", "a mighty six", "hit for four": not a count unless something countable follows.
    if (single && !startsScale && ['one', 'four', 'six'].includes(w) && !COUNTABLE.test(next)) {
      out.push(parts[i]);
      continue;
    }
    out.push(String(n));
    i = end;
  }
  return out.join('');
}
