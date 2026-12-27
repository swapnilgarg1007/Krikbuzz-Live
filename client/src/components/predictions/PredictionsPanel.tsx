import { useEffect, useState } from 'react';
import type { User } from '../../api';
import type { MatchState } from '../../cricket';
import { ballsUntilLock, type Bucket, type Predictions } from '../../hooks/usePredictions';
import { plural } from '../../utils/cricket';
import { IconAlert, IconCheck, IconLock, IconTarget } from '../ui/Icons';
import { EmptyState, NotHere } from '../ui/Primitives';

const BUCKETS: { id: Bucket; label: string; hint: string }[] = [
  { id: '0-5', label: '0–5', hint: 'Tight over' },
  { id: '6-10', label: '6–10', hint: 'Steady flow' },
  { id: '11+', label: '11+', hint: 'Big over' },
];
interface Target {
  cycle: number;
  innings: number;
  over: number;
  nextMatch: boolean;
}
const range = (b: Bucket) => b.replace('-', '–');

export function PredictionsPanel({
  state,
  user,
  requireLogin,
  predictions,
  compact = false,
}: {
  state: MatchState;
  user: User | null;
  requireLogin: () => void;
  predictions: Predictions;
  compact?: boolean;
}) {
  const { mine, state: picks, busy, error, outcome, submit } = predictions;
  // The next over of this match, and, during the second innings, the first over of the
  // next one (it starts seconds after this match ends, too fast to pick in between).
  const next: Target | null = state.nextOver ? { ...state.nextOver, cycle: state.cycle, nextMatch: false } : null;
  const opener: Target | null = state.nextMatchOver ? { ...state.nextMatchOver, nextMatch: true } : null;
  const offered = next ?? opener;
  const left = ballsUntilLock(state);

  const pickFor = (t: Target) => mine.find((p) => p.cycle === t.cycle && p.innings === t.innings && p.over === t.over)?.bucket;
  const openerPick = opener && pickFor(opener);
  /** The runs so far, while the over of a pick is being bowled. */
  const soFar = (p: { cycle: number; innings: number; over: number }) =>
    p.cycle === state.cycle
      ? state.innings.find((i) => i.innings === p.innings)?.overRuns.find((o) => o.over === p.over && !o.complete)?.runs
      : undefined;
  /** What a finished over of this match brought. */
  const madeIn = (p: { cycle: number; innings: number; over: number }) =>
    p.cycle === state.cycle ? state.innings.find((i) => i.innings === p.innings)?.overRuns.find((o) => o.over === p.over)?.runs : undefined;
  const inPlay = mine.find((p) => soFar(p) !== undefined);
  /** Tapped before signing in: saved right after, for the over that is next by then. */
  const [wanted, setWanted] = useState<{ bucket: Bucket; nextMatch: boolean } | null>(null);
  useEffect(() => {
    if (!user || !wanted) return;
    const t = wanted.nextMatch ? opener : next;
    void (t ? submit({ cycle: t.cycle, innings: t.innings, over: t.over }, wanted.bucket) : Promise.resolve()).finally(() =>
      setWanted(null),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when somebody has signed in
  }, [user]);
  const picker = (t: Target) => {
    const pick = pickFor(t);
    const name = t.nextMatch ? 'the first over of the next match' : `innings ${t.innings}, over ${t.over + 1}`;
    return (
      <>
        <div className="bucket-grid mt-1" role="group" aria-label={`Predicted runs for ${name}`}>
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`bucket-card${pick === b.id ? ' selected' : ''}`}
              aria-pressed={pick === b.id}
              disabled={!!pick && pick !== b.id}
              aria-disabled={!!busy || undefined} // not `disabled` while it is being saved: a button that is loses the keyboard's place
              onClick={() => {
                if (busy) return;
                if (!user) {
                  setWanted({ bucket: b.id, nextMatch: t.nextMatch });
                  requireLogin();
                } else if (!pick) submit(t, b.id);
              }}
            >
              <span className="bucket-num">{b.label}</span>
              <span className="xs">{pick === b.id ? 'Your pick' : busy === b.id ? 'Saving…' : b.hint}</span>
            </button>
          ))}
        </div>
        {pick && (
          <p className="xs muted" role="status">
            <IconCheck size={12} /> Saved. One pick per over, so it can&apos;t be changed.
          </p>
        )}
      </>
    );
  };

  return (
    <div className="sections">
      <section className={compact ? 'card compact' : 'card'} aria-label="Over prediction">
        <div className="card-head">
          <h2 className="card-title">Predict the next over</h2>
          {next ? (
            <span className="lock-count">
              <IconLock size={11} /> {left ? `Locks after ${plural(left, 'ball')}` : 'Locks at the next ball'}
            </span>
          ) : (
            !opener && (
              <span className="pill">
                <IconLock size={11} /> Closed
              </span>
            )
          )}
        </div>

        {outcome && (
          <p className={`pred-outcome${outcome.points ? ' won' : ''}`} role="status">
            <strong>{outcome.points ? `+${outcome.points} points` : 'No points'}</strong>
            <span>
              Over {outcome.over + 1} went for {plural(outcome.runs, 'run')}; you picked {range(outcome.bucket)}.
            </span>
          </p>
        )}

        {/* One place for both, so the buttons stay the same ones, with the keyboard still at them, when a match changes */}
        {offered ? (
          <div className="stack-sm">
            <p className="small secondary">
              {offered.nextMatch ? (
                <>
                  <strong>Next match, over 1:</strong> how many runs? Locks at its first ball.
                </>
              ) : (
                <>
                  How many runs in <strong>over {offered.over + 1}</strong> of innings {offered.innings}?
                </>
              )}
            </p>
            {picker(offered)}
          </div>
        ) : (
          <div className="alert warn">
            <IconLock size={14} />
            <span>No overs left to predict in this match. The next one starts in a moment.</span>
          </div>
        )}
        {/* Below the buttons, so that they never move under a finger. The full page has it in its list. */}
        {compact && inPlay && (
          <p className="small secondary mt-3">
            Over {inPlay.over + 1} is on: <strong>{plural(soFar(inPlay)!, 'run')}</strong> so far, and you picked {range(inPlay.bucket)}.
          </p>
        )}
        {opener && next && (
          <details className="next-match">
            <summary>
              {openerPick ? (
                <>
                  Next match, over 1: you picked <span className="mono">{range(openerPick)}</span>
                </>
              ) : (
                'Next match opens: pick over 1'
              )}
            </summary>
            <div className="stack-sm">
              <p className="small secondary">
                How many runs in <strong>over 1</strong> of the next match? Locks at its first ball.
              </p>
              {picker(opener)}
            </div>
          </details>
        )}
        {!compact && <p className="xs muted mt-3">10 points for the right range, 3 for the one next to it.</p>}

        {!user && offered && (
          <div className="row-between mt-1">
            <span className="xs muted">
              {wanted
                ? `Sign up, and ${range(wanted.bucket)} is saved for ${wanted.nextMatch ? 'the first over of the next match' : 'the next over'}.`
                : 'Pick a range, then make an account to save it.'}
            </span>
            <button type="button" className="link-btn" onClick={requireLogin}>
              Sign up
            </button>
          </div>
        )}
        {error && (
          <div className="alert danger mt-3" role="alert">
            <IconAlert size={14} />
            <span>{error}</span>
          </div>
        )}
      </section>

      {!compact && user && (
        <section className="card" aria-label="Your predictions">
          <div className="card-head">
            <h2 className="card-title">Your predictions</h2>
            {picks.asked === 'here' && (
              <span className="xs muted mono">{mine.reduce((n, p) => n + (p.points ?? 0), 0)} pts this match</span>
            )}
          </div>
          {mine.length === 0 && picks.asked !== 'here' ? (
            <NotHere what="list of your picks" state={picks} />
          ) : mine.length === 0 ? (
            <EmptyState icon={<IconTarget size={18} />} title="No predictions yet" description="Pick a range for the next over above." />
          ) : (
            <ul className="pred-list">
              {[...mine].reverse().map((p) => (
                <li key={`${p.cycle}-${p.innings}-${p.over}`} className="pred-row">
                  <div>
                    <div className="fw-600 small">
                      {p.cycle > state.cycle ? 'Next match · ' : ''}Innings {p.innings} · Over {p.over + 1}
                    </div>
                    <div className="xs muted">
                      Picked <span className="mono">{range(p.bucket)}</span>
                      {p.points === null || madeIn(p) === undefined ? (
                        ' runs'
                      ) : (
                        <>
                          , the over made <span className="mono">{madeIn(p)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {p.voided ? (
                    <span className="pill">Not bowled</span>
                  ) : p.points === null ? (
                    <span className={`pill${soFar(p) === undefined ? '' : ' lime'}`}>
                      {soFar(p) === undefined ? 'Waiting' : `Now ${plural(soFar(p)!, 'run')}`}
                    </span>
                  ) : (
                    <span className={`pill${p.points === 10 ? ' lime' : p.points ? ' warn' : ''}`}>
                      {p.points === 10 ? 'Exact · +10' : p.points === 3 ? 'Close · +3' : '0 pts'}
                    </span>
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
