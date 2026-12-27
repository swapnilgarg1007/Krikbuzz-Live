import { MatchSimulator, type SimBall } from '../../src/cricket/simulator.js';
import kept from './matches.json' with { type: 'json' };

/** The same number always gives the same match. */
export function draw(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

/**
 * The match of a number, 10 overs a side. Three of them are kept ball by ball (matches.json): many tests know the
 * exact answers for those, whatever the simulator bowls today. All others are bowled here.
 */
export function deliveries(teams: [string, string], seed: number, overs = 10): SimBall[] {
  const rows = overs === 10 ? (kept as Record<string, unknown[][]>)[seed] : undefined;
  if (rows)
    return rows.map(
      ([innings, over, ballInOver, battingTeam, batter, nonStriker, bowler, runsBat, extras, extraType, wicketKind, dismissed, fielder]) =>
        ({
          ...{
            innings,
            over,
            ballInOver,
            battingTeam,
            batter,
            nonStriker,
            bowler,
            runsBat,
            extras,
            extraType,
            wicketKind,
            dismissed,
            fielder,
          },
          legal: extraType !== 'wd' && extraType !== 'nb',
          wicket: wicketKind !== null,
        }) as SimBall,
    );
  const sim = new MatchSimulator(teams, overs, draw(seed)),
    balls: SimBall[] = [];
  for (let b = sim.next(); b; b = sim.next()) balls.push(b);
  return balls;
}
