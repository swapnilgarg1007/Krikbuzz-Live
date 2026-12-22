import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type User } from '../api';
import { predictionPoints, type MatchState } from '../cricket';
import type { OverScored } from './useLiveMatch';

export type Bucket = '0-5' | '6-10' | '11+';
export interface Prediction { cycle: number; innings: number; over: number; bucket: Bucket; points: number | null; voided: boolean }
/** How a pick turned out, shown when its over ends. */
export interface Outcome { over: number; runs: number; bucket: Bucket; points: number }

export interface Predictions {
  mine: Prediction[];
  loading: boolean;
  busy: Bucket | null;
  error: string;
  outcome: Outcome | null;
  submit: (t: { cycle: number; innings: number; over: number }, bucket: Bucket) => Promise<void>;
  /** An over has ended: fill in the points of a pick on it. */
  scored: (e: OverScored) => Outcome | null;
}

/** The fan's own picks. Points are filled in from the over's result, so it takes no request per over. */
export function usePredictions(matchId: string, user: User | null, state: MatchState | undefined): Predictions {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const userId = user?.id ?? null;

  const load = useCallback(() => {
    if (userId === null) { setMine([]); setOutcome(null); return Promise.resolve(); }
    setLoading(true);
    return api(`/matches/${matchId}/predictions/me`, { quiet: true }).then((r) => setMine(r.predictions ?? [])).catch(() => {}).finally(() => setLoading(false));
  }, [matchId, userId]);
  // Read again when an innings or a match ends: that is when picks on overs never bowled are voided.
  useEffect(() => {
    const t = setTimeout(load, state?.cycle ? Math.random() * 1500 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, state?.cycle, state?.currentInnings]);

  const submit = useCallback(async (t: { cycle: number; innings: number; over: number }, bucket: Bucket) => {
    setBusy(bucket); setError('');
    try {
      await api(`/matches/${matchId}/predictions`, { body: { innings: t.innings, over: t.over, bucket, cycle: t.cycle } });
      setMine((m) => [...m, { ...t, bucket, points: null, voided: false }]);
    } catch (e: any) {
      setError(e?.message ?? 'Could not save your pick.');
      load();
    } finally { setBusy(null); }
  }, [matchId, load]);

  const scored = useCallback((e: OverScored) => {
    const pick = mine.find((p) => p.cycle === e.cycle && p.innings === e.innings && p.over === e.over);
    if (!pick || pick.voided) return null;
    const points = predictionPoints(pick.bucket, e.runs);
    setMine((m) => m.map((p) => (p === pick ? { ...p, points } : p)));
    const o = { over: e.over, runs: e.runs, bucket: pick.bucket, points };
    setOutcome(o);
    return o;
  }, [mine]);

  return useMemo(() => ({ mine, loading, busy, error, outcome, submit, scored }), [mine, loading, busy, error, outcome, submit, scored]);
}

/** Legal balls still to come before the next over starts: 0 means its first ball is next. */
export function ballsUntilLock(state: MatchState): number {
  const cur = state.innings[state.innings.length - 1];
  const now = cur.overRuns[cur.overRuns.length - 1];
  return !now || now.complete || state.nextOver?.innings !== cur.innings ? 0 : 6 - (cur.legalBalls % 6);
}
