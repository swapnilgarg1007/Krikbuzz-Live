import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type User } from '../api';
import { inningsOver, overOutcome, predictionPoints, type MatchState } from '../cricket';
import { useList, type ListState } from './useList';
import type { OverScored } from '../cricket';

export type Bucket = '0-5' | '6-10' | '11+';
export interface Prediction {
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  voided: boolean;
}
/** How a pick turned out, shown when its over ends. */
export interface Outcome {
  over: number;
  runs: number;
  bucket: Bucket;
  points: number;
}

export interface Predictions {
  mine: Prediction[];
  state: ListState;
  busy: Bucket | null;
  error: string;
  outcome: Outcome | null;
  submit: (t: { cycle: number; innings: number; over: number }, bucket: Bucket) => Promise<void>;
  /** How the fan's pick on this over turned out, if there was one. */
  scored: (e: OverScored) => Outcome | null;
}

/**
 * The picks with their points, worked out from the overs themselves by the server's own rule.
 * So a pick is settled the moment its over is on the scorecard, also when that over ended
 * while the fan was offline and nobody told this page.
 */
export function settle(picks: Prediction[], s: MatchState | undefined): Prediction[] {
  return picks.map((p) => {
    const o = !s || p.points !== null || p.voided || p.cycle !== s.cycle ? null : overOutcome(s, p.innings, p.over);
    return o === null ? p : o === 'not bowled' ? { ...p, voided: true } : { ...p, points: predictionPoints(p.bucket, o.runs) };
  });
}

/** How the pick on the over that ended last turned out, until the next one ends. */
export function lastOutcome(picks: Prediction[], s: MatchState | undefined): Outcome | null {
  for (const i of [...(s?.innings ?? [])].reverse())
    for (const { over } of [...i.overRuns].reverse()) {
      const o = overOutcome(s!, i.innings, over);
      if (!o || o === 'not bowled') continue; // still being bowled
      const p = picks.find((x) => x.cycle === s!.cycle && x.innings === i.innings && x.over === over);
      return p && p.points !== null ? { over, runs: o.runs, bucket: p.bucket, points: p.points } : null;
    }
  return null;
}

/** The fan's own picks. It takes no request per over. */
export function usePredictions(matchId: string, user: User | null, state: MatchState | undefined): Predictions {
  const [saved, setMine] = useState<Prediction[]>([]);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const userId = user?.id ?? null;
  const fresh = useRef<Prediction[]>([]); // saved while the list was on its way, so perhaps not in it

  const read = useCallback(() => {
    if (userId === null) {
      setMine([]);
      return Promise.resolve();
    }
    fresh.current = [];
    return api(`/matches/${encodeURIComponent(matchId)}/predictions/me`, { quiet: true }).then((r) => {
      const all: Prediction[] = r.predictions ?? [];
      setMine([
        ...all,
        ...fresh.current.filter((f) => !all.some((p) => p.cycle === f.cycle && p.innings === f.innings && p.over === f.over)),
      ]);
    });
  }, [matchId, userId]);
  const list = useList(read),
    load = list.retry;
  // Read again when an innings or a match ends: that is when picks on overs never bowled are voided.
  useEffect(() => {
    const t = setTimeout(load, state?.cycle ? Math.random() * 1500 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, state?.cycle, state?.currentInnings]);

  // And when the fan comes back to this page: they may have picked in another tab, or on their phone.
  const readAt = useRef(0);
  useEffect(() => {
    if (userId === null) return;
    const on = () => {
      if (document.visibilityState !== 'visible' || Date.now() - readAt.current < 3_000) return;
      readAt.current = Date.now();
      load();
    };
    window.addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener('focus', on);
      document.removeEventListener('visibilitychange', on);
    };
  }, [load, userId]);

  const submit = useCallback(
    async (t: { cycle: number; innings: number; over: number }, bucket: Bucket) => {
      setBusy(bucket);
      setError('');
      try {
        await api(`/matches/${encodeURIComponent(matchId)}/predictions`, {
          body: { innings: t.innings, over: t.over, bucket, cycle: t.cycle },
        });
        const pick = { ...t, bucket, points: null, voided: false };
        fresh.current.push(pick);
        setMine((m) => [...m, pick]);
      } catch (e) {
        setError((e as Error).message || 'Could not save your pick.');
        load();
      } finally {
        setBusy(null);
      }
    },
    [matchId, load],
  );

  const mine = useMemo(() => settle(saved, state), [saved, state]);
  const outcome = useMemo(() => lastOutcome(mine, state), [mine, state]);
  const scored = useCallback(
    (e: OverScored) => {
      const pick = saved.find((p) => p.cycle === e.cycle && p.innings === e.innings && p.over === e.over);
      return pick && !pick.voided
        ? { over: e.over, runs: e.runs, bucket: pick.bucket, points: predictionPoints(pick.bucket, e.runs) }
        : null;
    },
    [saved],
  );

  const { asked, retry } = list;
  return useMemo(
    () => ({ mine, state: { asked, retry }, busy, error, outcome, submit, scored }),
    [mine, asked, retry, busy, error, outcome, submit, scored],
  );
}

/**
 * Legal balls still to come before the next over starts: 0 means its first ball is next. During the
 * last over of the first innings that is the first over of the second one, which waits for it too.
 */
export function ballsUntilLock(state: MatchState): number {
  const cur = state.innings[state.innings.length - 1];
  const now = cur.overRuns[cur.overRuns.length - 1];
  return !now || now.complete || inningsOver(cur, state.oversPerInnings) ? 0 : 6 - (cur.legalBalls % 6);
}
