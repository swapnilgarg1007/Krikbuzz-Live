export type ExtraType = 'wd' | 'nb' | 'b' | 'lb' | null;
export type Bucket = '0-5' | '6-10' | '11+';

/** A delivery as stored and as sent to clients (camelCase). */
export interface Ball {
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number; // 0-based
  ballInOver: number; // legal balls in this over after this delivery (0..6)
  legal: boolean;
  battingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  wicket: boolean;
  wicketKind: string | null;
  dismissed: string | null;
  fielder?: string | null; // catcher, keeper (stumped) or run-out fielder
  commentary?: string | null;
  commentarySource?: 'ai' | 'template' | null;
  createdAt?: string;
}

/** Scorer's ball number: an illegal delivery takes the number of the next legal ball (4.4nb, then 4.4). */
export const ballNumber = (b: { over: number; ballInOver: number; legal: boolean }) =>
  `${b.over}.${b.legal ? b.ballInOver : Math.min(6, b.ballInOver + 1)}`;

/**
 * The runs the batters ran, or could have: an odd number of them brings the other one on strike. Off a wide and
 * a no-ball, the one that is given for it isn't run. Five wides are the wide and a four.
 */
export const runsRun = (b: { runsBat: number; extras: number; extraType: ExtraType }) =>
  b.runsBat + (b.extraType === 'wd' || b.extraType === 'nb' ? b.extras - 1 : b.extras);

/** Dismissal in scorecard style: "c Fielder b Bowler", "lbw b Bowler", "st Keeper b Bowler", "run out (Fielder)". */
export function howOut(b: { wicketKind: string | null; bowler: string; fielder?: string | null }) {
  const f = b.fielder ?? null;
  switch (b.wicketKind) {
    case 'bowled':
      return `b ${b.bowler}`;
    case 'lbw':
      return `lbw b ${b.bowler}`;
    case 'caught':
      return f && f !== b.bowler ? `c ${f} b ${b.bowler}` : `c & b ${b.bowler}`;
    case 'stumped':
      return f ? `st ${f} b ${b.bowler}` : `st b ${b.bowler}`;
    case 'run out':
      return f ? `run out (${f})` : 'run out';
    default:
      return `${b.wicketKind ?? 'out'} b ${b.bowler}`;
  }
}

export const rowToBall = (r: any): Ball => ({
  matchId: r.match_id,
  seq: Number(r.seq),
  cycle: r.cycle,
  innings: r.innings,
  over: r.over,
  ballInOver: r.ball_in_over,
  legal: r.legal,
  battingTeam: r.batting_team,
  batter: r.batter,
  nonStriker: r.non_striker,
  bowler: r.bowler,
  runsBat: r.runs_bat,
  extras: r.extras,
  extraType: r.extra_type,
  wicket: r.wicket,
  wicketKind: r.wicket_kind,
  dismissed: r.dismissed,
  fielder: r.fielder ?? null,
  commentary: r.commentary,
  commentarySource: r.commentary_source ?? null,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
});
