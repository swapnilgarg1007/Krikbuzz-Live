/** The first question after a start must not be slow: on a tenth of a CPU it held the next ball up for two seconds. */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/** Processor time (ms) of the first question and the first message in a new process, with or without the warm-up. */
function first(warm: boolean) {
  const code = `
    import { MatchSimulator, SQUADS } from './src/cricket/simulator.ts';
    import { buildMatchState } from './src/cricket/scorecard.ts';
    import { askMatch, readAnswer } from './src/ai/ask.ts';
    import { blocklistHit, personal } from './src/ai/moderation-rules.ts';
    import { aiCounts } from './src/ai/report.ts';
    import { warmUp } from './src/warmup.ts';
    const teams = Object.keys(SQUADS), sim = new MatchSimulator(teams, 10), balls = [];
    for (let b = sim.next(); b && balls.length < 80; b = sim.next()) balls.push({ matchId: 'demo', seq: balls.length + 1, cycle: 1, ...b, commentary: null });
    const s = buildMatchState('demo', 1, teams, 10, balls, balls.length);
    if (${warm}) warmUp();
    const before = process.cpuUsage();
    readAnswer('Who is the best bowler?', s, balls);
    blocklistHit('Great over, Mumbai'); personal('Great over, Mumbai');
    const { user, system } = process.cpuUsage(before);
    console.log(JSON.stringify({ ms: (user + system) / 1000, ask: aiCounts.ask, chat: aiCounts.chat }));
  `;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  });
  return JSON.parse(out.trim().split('\n').at(-1)!) as { ms: number; ask: Record<string, number>; chat: Record<string, number> };
}

describe('the warm-up at the start', () => {
  it('takes the work out of the first question and the first message, and counts as neither', () => {
    const cold = first(false),
      warm = first(true);
    expect(warm.ms, `${cold.ms} ms without it`).toBeLessThan(cold.ms / 3);
    expect(Object.values({ ...warm.ask, ...warm.chat }).every((n) => n === 0)).toBe(true);
  });
});
