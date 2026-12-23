/**
 * The scorecard code the server runs, used here as it is. The browser works the score out
 * from the balls it receives, so a new ball needs no extra request, and the numbers can't
 * differ from the server's because it is the same code.
 */
export { buildMatchState, bucketFor, overOutcome, predictionPoints } from '../../server/src/cricket/scorecard';
export { battingOrder } from '../../server/src/cricket/squads';
export { leaders, strangerRefusal, topScorerLine } from '../../server/src/ai/ask-facts';
export type { BatterLine, BowlerLine, InningsCard, MatchState } from '../../server/src/cricket/scorecard';
import type { Ball as StoredBall } from '../../server/src/cricket/types';
import type { MatchState } from '../../server/src/cricket/scorecard';

/** A ball as it arrives: live ones also carry the score after them, which we check ours against. */
export interface Ball extends StoredBall {
  score?: { innings: number; runs: number; wickets: number; overs: string; runRate: number } | null;
  sentAt?: number;
  replay?: boolean;
  polled?: boolean;
}
export interface Summary { innings: number; text: string; highlights: string[]; source: 'ai' | 'template' }
export interface LastMatch {
  cycle: number; result: string;
  innings: { team: string; runs: number; wickets: number; overs: string }[];
  topScorer: { name: string; team: string; runs: number; balls: number } | null;
  bestBowler: { name: string; team: string; wickets: number; runs: number; overs: string } | null;
  summaries: Summary[];
}
export interface MatchData {
  match: { id: string; title: string; teams: [string, string]; oversPerInnings: number; cycle: number };
  state: MatchState;
  summaries: Summary[];
  lastMatch: LastMatch | null;
  viewers: number;
  balls?: Ball[];
  /** Set when this is the copy saved for offline use: when it was saved. */
  offlineSince?: number;
}
