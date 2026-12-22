import { useCallback, useEffect, useState } from 'react';
import { api, type User } from '../../api';
import { IconAlert, IconCheck, IconLock, IconTarget } from '../ui/Icons';
import { EmptyState } from '../ui/Primitives';

const BUCKETS = [
  { id: '0-5', label: '0–5', hint: 'Tight over' },
  { id: '6-10', label: '6–10', hint: 'Steady flow' },
  { id: '11+', label: '11+', hint: 'Big over' },
];

interface Target { cycle: number; innings: number; over: number; nextMatch: boolean }

export function PredictionsPanel({
  matchId,
  state,
  user,
  requireLogin,
  compact = false,
}: {
  matchId: string;
  state: any;
  user: User | null;
  requireLogin: () => void;
  compact?: boolean;
}) {
  const [mine, setMine] = useState<any[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // The next over of this match, and, during the second innings, the first over of the
  // next one (it starts seconds after this match ends, too fast to pick in between).
  const cycle = state?.cycle;
  const next = state?.nextOver ? { ...state.nextOver, cycle, nextMatch: false } : null;
  const opener = state?.nextMatchOver ? { ...state.nextMatchOver, nextMatch: true } : null;

  const loadMine = useCallback(() => {
    if (!user) { setMine([]); return; }
    setLoadingMine(true);
    api(`/matches/${matchId}/predictions/me`)
      .then((r) => setMine(r.predictions ?? []))
      .catch(() => {})
      .finally(() => setLoadingMine(false));
  }, [matchId, user]);

  useEffect(() => {
    loadMine();
  }, [loadMine, state?.cycle, state?.lastSeq ? Math.floor(state.lastSeq / 6) : 0]);

  const pickFor = (t: Target) => mine.find((p) => p.cycle === t.cycle && p.innings === t.innings && p.over === t.over);
  const nameOf = (t: { innings: number; over: number; nextMatch?: boolean }) =>
    t.nextMatch ? 'the first over of the next match' : `Innings ${t.innings}, Over ${t.over + 1}`;

  const submit = async (t: Target, bucket: string) => {
    if (!user) { requireLogin(); return; }
    if (pickFor(t)) return;
    setBusy(true);
    setErr('');
    try {
      await api(`/matches/${matchId}/predictions`, {
        body: { innings: t.innings, over: t.over, bucket, cycle: t.cycle },
      });
      loadMine();
    } catch (e: any) {
      setErr(e?.message ?? 'Could not submit prediction.');
      loadMine();
    } finally {
      setBusy(false);
    }
  };

  const picker = (t: Target) => {
    const pick = pickFor(t);
    return pick ? (
      <div className="alert ok mt-1" role="status">
        <IconCheck size={15} />
        <span>
          Submitted: <strong>{pick.bucket} runs</strong> — locked for {t.nextMatch ? 'the next match' : `Over ${t.over + 1}`}.
        </span>
      </div>
    ) : (
      <div className="bucket-grid mt-1" role="group" aria-label={`Predicted runs for ${nameOf(t)}`}>
        {BUCKETS.map((b) => (
          <button key={b.id} type="button" className="bucket-card" disabled={busy} onClick={() => submit(t, b.id)}>
            <span className="bucket-num">{b.label}</span>
            <span className="xs muted">{b.hint}</span>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="stack-md">
      <section className={compact ? 'card compact' : 'card'} aria-label="Over prediction">
        <div className="card-head">
          <h2 className="card-title">
            <IconTarget size={16} style={{ color: 'var(--accent)' }} />
            Predict Next Over
          </h2>
          {next ? (
            <span className="pill blue">
              Inns {next.innings} · Ov {next.over + 1}
            </span>
          ) : opener ? null : (
            <span className="pill">
              <IconLock size={11} /> Closed
            </span>
          )}
        </div>

        {!next && !opener ? (
          <div className="alert warn">
            <IconLock size={14} />
            <span>No overs left to predict in this match. A fresh match cycle starts automatically.</span>
          </div>
        ) : next && (
          <div className="stack-sm">
            <p className="small secondary">
              How many runs will be scored in <strong>Innings {next.innings}, Over {next.over + 1}</strong>?
            </p>
            <p className="xs muted">
              {(() => {
                const cur = state?.innings?.[state.innings.length - 1];
                const inOver = cur && cur.innings === next.innings && cur.legalBalls % 6 > 0 ? Math.floor(cur.legalBalls / 6) + 1 : null;
                return inOver
                  ? <><IconLock size={11} /> Over {inOver} is being bowled and is locked. Picks for over {next.over + 1} close at its first ball.</>
                  : <>Picks close when the first ball of over {next.over + 1} is bowled.</>;
              })()}{' '}
              10 pts for the right bucket, 3 for the next one.
            </p>

            {picker(next)}
          </div>
        )}

        {opener && (
          <div className={`stack-sm${next ? ' mt-3' : ''}`}>
            <p className="small secondary">
              <strong>Next match, Over 1:</strong> how many runs? Picks close at its first ball.
            </p>
            {picker(opener)}
          </div>
        )}

            {!user && (
              <div className="row-between mt-1">
                <span className="xs muted">Sign in to save predictions and earn points.</span>
                <button type="button" className="link-btn" onClick={requireLogin}>Log in</button>
              </div>
            )}

        {err && (
          <div className="alert danger mt-3" role="status">
            <IconAlert size={14} />
            <span>{err}</span>
          </div>
        )}
      </section>

      {!compact && user && (
        <section className="card" aria-label="Your prediction history">
          <div className="card-head">
            <h2 className="card-title">Your Predictions</h2>
            <span className="xs muted mono">{mine.length} total</span>
          </div>
          {loadingMine && mine.length === 0 ? (
            <div className="skel" style={{ height: 64 }} />
          ) : mine.length === 0 ? (
            <EmptyState
              icon={<IconTarget size={18} />}
              title="No predictions yet"
              description="Lock in your pick for the upcoming over above."
            />
          ) : (
            <ul className="pred-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
              {[...mine].reverse().map((p) => (
                <li key={`${p.cycle}-${p.innings}-${p.over}`} className="pred-row">
                  <div>
                    <div className="fw-600 small">
                      {p.cycle > cycle ? 'Next match · ' : ''}Innings {p.innings} · Over {p.over + 1}
                    </div>
                    <div className="xs muted">
                      Picked <span className="mono">{p.bucket}</span> runs
                    </div>
                  </div>
                  {p.voided ? (
                    <span className="pill">Voided</span>
                  ) : p.points === null ? (
                    <span className="pill warn">Pending</span>
                  ) : p.points === 10 ? (
                    <span className="pill orange">Exact · +10 pts</span>
                  ) : p.points === 3 ? (
                    <span className="pill blue">Close · +3 pts</span>
                  ) : (
                    <span className="pill">0 pts</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
