/**
 * npm run learn: what commentary sounds like, from the lines that were read and judged.
 * Reads the lines marked "ok" among those the real model wrote (test/fixtures) and writes
 * src/ai/commentary-heard.ts. Run it after judging new lines; a test fails if it was forgotten.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { skeleton } from '../src/ai/commentary-familiar.js';

/** The files with lines by the real model. commentary-lines.txt was written by hand to test the rules, so it doesn't count. */
export const JUDGED = ['nova-lines.txt', 'live-lines.txt', 'live-lines-2.txt', 'live-lines-3.txt', 'live-lines-4.txt', 'live-lines-5.txt', 'live-lines-6.txt', 'live-lines-7.txt', 'live-lines-8.txt', 'live-lines-9.txt', 'live-lines-10.txt', 'live-lines-11.txt', 'live-lines-12.txt'];

export function heard(): string[] {
  const lines = JUDGED.flatMap((f) => readFileSync(new URL(`../test/fixtures/${f}`, import.meta.url), 'utf8').split('\n')).filter((l) => l.startsWith('ok | '));
  return [...new Set(lines.map((l) => {
    const [, , result, batter, bowler, ...line] = l.split(' | ');
    return skeleton(line.join(' | '), { batter, bowler, fielder: result.split(' ').slice(1).join(' ') }).slice(1, -1).join(' ');
  }))].sort();
}

export const render = (lines: string[]) => `/**
 * How ${lines.length} approved lines of commentary are put together (commentary-familiar.ts explains the words in
 * capitals). Made by \`npm run learn\` from the lines judged in test/fixtures: don't edit it by hand.
 */
export const HEARD = \`
${lines.join('\n')}
\`.trim().split('\\n');
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = heard();
  writeFileSync(new URL('../src/ai/commentary-heard.ts', import.meta.url), render(lines));
  console.log(`${lines.length} different ways to put a line together`);
}
