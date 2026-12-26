/**
 * npm run learn: what commentary sounds like, from the lines that were read and judged.
 * Reads the lines marked "ok" among those the real model wrote (test/fixtures) and writes
 * data/commentary-parts.json. Run it after judging new lines; a test fails if it was forgotten.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Ball } from '../src/cricket/types.js';
import { partsOf, skeleton } from '../src/ai/commentary-familiar.js';
import { tidy } from '../src/ai/commentary.js';
import { kindOf } from '../src/ai/commentary-voice.js';

/** The files with lines by the real model. commentary-lines.txt was made up to test the rules, so it doesn't count. */
export const JUDGED = [
  'nova-lines.txt',
  'live-lines.txt',
  'live-lines-2.txt',
  'live-lines-3.txt',
  'live-lines-4.txt',
  'live-lines-5.txt',
  'live-lines-6.txt',
  'live-lines-7.txt',
  'live-lines-8.txt',
  'live-lines-9.txt',
  'live-lines-10.txt',
  'live-lines-11.txt',
  'live-lines-12.txt',
  'live-lines-13.txt',
  'live-lines-14.txt',
  'live-lines-15.txt',
  'live-lines-16.txt',
  'live-lines-17.txt',
];

/** A judged line: "ok | ball in over | result | batter | bowler | line", where the result is "4", "wd", "caught Neel Patil"... */
export function readJudged(file: string): { mark: string; ball: Partial<Ball>; line: string }[] {
  return readFileSync(new URL(`../test/fixtures/${file}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const [mark, inOver, result, batter, bowler, ...line] = l.split(' | '),
        [kind, ...fielder] = result.split(' ');
      const of = (p: Partial<Ball>) => ({ batter, bowler, ballInOver: Number(inOver), ...p });
      const ball = /^\d$/.test(kind)
        ? of({ runsBat: Number(kind) })
        : kind === 'wd'
          ? of({ extraType: 'wd', extras: 1, legal: false })
          : kind.startsWith('nb')
            ? of({ extraType: 'nb', extras: 1, runsBat: Number(kind.split('+')[1] ?? 0), legal: false })
            : kind === 'lb' || kind === 'b'
              ? of({ extraType: kind, extras: 1 })
              : of({ wicket: true, wicketKind: kind.replace('-', ' '), dismissed: batter, fielder: fielder.join(' ') || null });
      return { mark, ball, line: line.join(' | ') };
    });
}

/** The parts of the approved lines, by the kind of ball they were about. */
export function heard(): Record<string, string[]> {
  const parts: Record<string, Set<string>> = {};
  for (const { mark, ball, line } of JUDGED.flatMap(readJudged)) {
    if (mark !== 'ok') continue;
    const set = (parts[kindOf(ball as Ball)] ??= new Set());
    // As the model wrote it, and as fans see it: small slips are put right before a line is shown.
    for (const l of [line, tidy(line, { seq: 1, runsBat: 0, extras: 0, ...ball } as Ball)])
      for (const p of partsOf(skeleton(l, { batter: ball.batter!, bowler: ball.bowler!, fielder: ball.fielder }))) set.add(p);
  }
  return Object.fromEntries(
    Object.entries(parts)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([kind, set]) => [kind, [...set].sort()]),
  );
}

/** data/commentary-parts.json: one part on a row. */
export const render = (parts: Record<string, string[]>) => `${JSON.stringify(parts, null, 1)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parts = heard();
  writeFileSync(new URL('../data/commentary-parts.json', import.meta.url), render(parts));
  console.log(`${Object.values(parts).flat().length} parts of approved lines`);
}
