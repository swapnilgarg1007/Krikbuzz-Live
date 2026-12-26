import { describe, it, expect } from 'vitest';
import { wordsToDigits } from '../src/ai/grounding.js';

describe('number words', () => {
  it('become digits', () => {
    const cases: [string, string][] = [
      ['seven hundred runs', '700 runs'],
      ['forty-five runs', '45 runs'],
      ['one hundred and five', '105'],
      ['two thousand', '2000'],
      ['six sixes', '6 sixes'],
      ['a half-century', 'a 50'],
      ['a dozen fours', 'a 12 fours'],
      ['twenty runs, thirty balls', '20 runs, 30 balls'],
    ];
    for (const [a, b] of cases) expect(wordsToDigits(a), a).toBe(b);
  });
  it('leave ordinary words alone', () => {
    for (const t of ['one of the best', 'a mighty six over long-on', 'cut away for four', 'the first innings', 'no one moved'])
      expect(wordsToDigits(t)).toBe(t);
  });
});
