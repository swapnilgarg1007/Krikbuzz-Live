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
  commentary?: string | null;
  commentarySource?: 'ai' | 'template' | null;
  createdAt?: string;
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
  commentary: r.commentary,
  commentarySource: r.commentary_source ?? null,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
});
