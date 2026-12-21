import { useCallback, useEffect, useState } from 'react';
import { api, type User } from '../../api';
import { IconAlert, IconCheck, IconLock, IconTarget } from '../ui/Icons';
import { EmptyState } from '../ui/Primitives';

const BUCKETS = [
  { id: '0-5', label: '0–5', hint: 'Tight over' },
  { id: '6-10', label: '6–10', hint: 'Steady flow' },
  { id: '11+', label: '11+', hint: 'Big over' },
];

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
  const [msg, setMsg] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const next = state?.nextOver ?? null;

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
  }, [loadMine, state?.lastSeq ? Math.floor(state.lastSeq / 6) : 0]);

  const currentPick = next
    ? mine.find((p) => p.innings === next.innings && p.over === next.over)
    : null;

  const submit = async (bucket: string) => {
    if (!user) { requireLogin(); return; }
    if (!next || currentPick) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/matches/${matchId}/predictions`, {
        body: { innings: next.innings, over: next.over, bucket },
      });
      setMsg({ tone: 'ok', text: `Locked in ${bucket} runs for Innings ${next.innings}, Over ${next.over + 1}.` });
      loadMine();
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e?.message ?? 'Could not submit prediction.' });
      loadMine();
    } finally {
      setBusy(false);
    }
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
          ) : (
            <span className="pill">
              <IconLock size={11} /> Closed
            </span>
          )}
        </div>

        {!next ? (
          <div className="alert warn">
            <IconLock size={14} />
            <span>No overs left to predict in this match. A fresh match cycle starts automatically.</span>
          </div>
        ) : (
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

            {currentPick ? (
              <div className="alert ok mt-1" role="status">
                <IconCheck size={15} />
                <span>
                  Submitted: <strong>{currentPick.bucket} runs</strong> — locked for Over {next.over + 1}.
                </span>
              </div>
            ) : (
              <div className="bucket-grid mt-1" role="group" aria-label="Select predicted run bucket">
                {BUCKETS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="bucket-card"
                    disabled={busy}
                    onClick={() => submit(b.id)}
                  >
                    <span className="bucket-num">{b.label}</span>
                    <span className="xs muted">{b.hint}</span>
                  </button>
                ))}
              </div>
            )}

            {!user && (
              <div className="row-between mt-1">
                <span className="xs muted">Sign in to save predictions and earn points.</span>
                <button type="button" className="link-btn" onClick={requireLogin}>Log in</button>
              </div>
            )}
          </div>
        )}

        {msg && (
          <div className={`alert ${msg.tone} mt-3`} role="status">
            {msg.tone === 'ok' ? <IconCheck size={14} /> : <IconAlert size={14} />}
            <span>{msg.text}</span>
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
                <li key={`${p.innings}-${p.over}`} className="pred-row">
                  <div>
                    <div className="fw-600 small">
                      Innings {p.innings} · Over {p.over + 1}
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
