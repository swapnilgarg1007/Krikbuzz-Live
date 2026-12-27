/**
 * The scorecard code the server runs, used here as it is. The browser works the score out
 * from the balls it receives, so a new ball needs no extra request, and the numbers can't
 * differ from the server's because it is the same code.
 */
export { buildMatchState, inningsOver, neededRate, overOutcome, predictionPoints } from '../../server/src/cricket/scorecard';
export { battingOrder } from '../../server/src/cricket/squads';
export { howOut } from '../../server/src/cricket/types';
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
/** A match in the admin's list. */
export interface MatchRow {
  id: string;
  oversPerInnings: number;
  lastSeq: number;
}
/** A line of the leaderboard. */
export interface BoardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  predictions: number;
  exact: number;
}
export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt?: string;
}
/** An over that somebody predicted is complete. */
export interface OverScored {
  cycle: number;
  innings: number;
  over: number;
  runs: number;
  bucket: string;
}
/** What the page uses of the live feed, over the socket or with a polled reply. All of it: docs/API.md. */
export type ServerMessage =
  | ({ type: 'ball' } & Ball)
  | { type: 'commentary'; seq: number; text: string; source: 'ai' | 'template' | null }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: BoardRow[] }
  | { type: 'viewers'; viewers: number }
  | ({ type: 'over_scored' } & OverScored)
  | ({ type: 'innings_summary'; cycle: number } & Summary)
  | { type: 'new_match'; cycle: number }
  | { type: 'pong'; t: number; now?: number }
  /** The missed balls have all been sent. `chat` is the newest message; the page adds `again` after a break and `polled`. */
  | { type: 'synced'; lastSeq?: number; chat?: number; again?: boolean; polled?: boolean }
  /** Made by the page itself: all the balls of a break. */
  | { type: 'missed'; balls: Ball[] };
export interface Summary {
  innings: number;
  text: string;
  highlights: string[];
  source: 'ai' | 'template';
}
export interface LastMatch {
  cycle: number;
  result: string;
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
