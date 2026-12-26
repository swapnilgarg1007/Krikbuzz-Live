import { readAnswer } from './ai/ask.js';
import { whyRejected } from './ai/commentary-check.js';
import { proven } from './ai/commentary-familiar.js';
import { clumsy } from './ai/commentary.js';
import { blocklistHit, personal } from './ai/moderation-rules.js';
import { buildMatchState } from './cricket/scorecard.js';
import { MatchSimulator, SQUADS } from './cricket/simulator.js';
import type { Ball } from './cricket/types.js';
import { whyNameRejected } from './services/names.js';

/**
 * Ask, the chat rules and the commentary check are hundreds of regular expressions, and the engine
 * prepares each one when it is first used. That takes 0.4 s of processor time, which is 4 s on the free
 * host's tenth of a CPU: the first question after a start held the next ball up (4.4 s between two balls
 * on 26 December). So they are all used here, on a made-up match, before the server lets anybody in.
 * Twice: the engine only turns a pattern into fast code when it sees it again.
 */
export function warmUp() {
  const teams = Object.keys(SQUADS) as [string, string],
    sim = new MatchSimulator(teams, 10),
    balls: Ball[] = [];
  for (let b = sim.next(); b && balls.length < 90; b = sim.next())
    balls.push({ matchId: 'demo', seq: balls.length + 1, cycle: 1, ...b, commentary: null } as Ball);
  const state = buildMatchState('demo', 1, teams, 10, balls, balls.length);
  for (let i = 0; i < 2; i++) {
    // one that is known, one that is refused, one in Hindi, and one that nothing fits, so every rule is tried
    for (const q of ['Who is the top scorer?', 'How many runs did Virat Kohli score?', 'स्कोर क्या है?', 'which bloke has looked the part'])
      readAnswer(q, state, balls);
    for (const text of ['What a shot!', 'Come on you beauty']) {
      blocklistHit(text);
      personal(text);
    }
    whyNameRejected('Asha Verma');
    for (const b of balls.slice(-6)) {
      const line = `${b.batter.split(' ')[1]} plays it to cover.`;
      whyRejected(line, b);
      proven(line, b);
      clumsy(line, b);
    }
  }
}
