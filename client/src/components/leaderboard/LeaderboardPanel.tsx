import type { User } from '../../api';
import type { ListState } from '../../hooks/useList';
import type { Board } from '../../hooks/useLiveMatch';
import { plural } from '../../utils/cricket';
import { IconTrophy } from '../ui/Icons';
import { Avatar, EmptyState, NotHere } from '../ui/Primitives';

function Row({ r, me }: { r: any; me: boolean }) {
  return (
    <li className={`board-row${me ? ' me' : ''}`}>
      <span className={`board-rank${r.rank <= 3 ? ` r${r.rank}` : ''}`}>#{r.rank}</span>
      <Avatar name={r.name} me={me} size="sm" />
      <div style={{ minWidth: 0 }}>
        <div className="small fw-600 truncate">
          {r.name}
          {me && (
            <span className="xs accent" style={{ marginLeft: 6 }}>
              You
            </span>
          )}
        </div>
        <div className="xs muted mono">
          {r.exact ?? 0} exact · {plural(r.predictions ?? 0, 'pick')}
        </div>
      </div>
      <div className="mono fw-700 small">{r.points}</div>
    </li>
  );
}

/** The rules, next to the ranking they lead to. */
function HowPointsWork() {
  return (
    <section className="points" aria-labelledby="points-title">
      <h3 id="points-title" className="card-kicker">
        How points work
      </h3>
      <dl className="points-row">
        <div>
          <dt>10</dt>
          <dd>Right range</dd>
        </div>
        <div>
          <dt>3</dt>
          <dd>The one next to it</dd>
        </div>
        <div>
          <dt>0</dt>
          <dd>Two ranges out</dd>
        </div>
      </dl>
      <p className="xs muted">
        Pick 0–5, 6–10 or 11+ runs for the next over: one pick each, locked at its first ball. Level on points, more exact picks goes first.
      </p>
    </section>
  );
}

export function LeaderboardPanel({
  board,
  state,
  user,
  compact = false,
}: {
  board: Board;
  state: ListState;
  user: User | null;
  compact?: boolean;
}) {
  const { rows, me, fans } = board;
  const podium = !compact && rows.length >= 3 ? rows.slice(0, 3) : [];
  const list = compact ? rows.slice(0, 5) : rows.slice(podium.length); // the podium already shows the top three
  const meShown = !user || !me || [...podium, ...list].some((r) => r.userId === user.id);

  return (
    <section className={compact ? 'card compact' : 'card'} aria-label="Prediction leaderboard">
      <div className="card-head">
        <h2 className="card-title">
          <IconTrophy size={16} style={{ color: 'var(--accent)' }} /> Leaderboard
        </h2>
        {rows.length + Number(state.asked === 'here') > 0 && (
          <span className="xs muted mono">{plural(Math.max(fans, rows.length), 'fan')}</span>
        )}
      </div>

      {rows.length === 0 && state.asked !== 'here' ? (
        <NotHere what="leaderboard" state={state} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<IconTrophy size={18} />} title="No rankings yet" description="Predict an over to claim the first spot." />
      ) : (
        <>
          {podium.length > 0 && (
            <ol className="podium" aria-label="Top three fans">
              {podium.map((r, i) => (
                <li key={r.userId} className={`podium-card${i === 0 ? ' first' : ''}`}>
                  <span className="board-rank">#{r.rank}</span>
                  <Avatar name={r.name} me={user?.id === r.userId} />
                  <div className="podium-name">
                    {r.name}
                    {user?.id === r.userId && <span className="xs accent"> You</span>}
                  </div>
                  <div className="podium-pts">
                    {r.points} <span className="xs muted">pts</span>
                  </div>
                  <div className="xs muted mono">{r.exact ?? 0} exact</div>
                </li>
              ))}
            </ol>
          )}
          {list.length > 0 && (
            <ol className="board-list" start={podium.length + 1}>
              {list.map((r) => (
                <Row key={r.userId} r={r} me={user?.id === r.userId} />
              ))}
            </ol>
          )}
          {!meShown && (
            <ol className="board-list board-mine" aria-label="Your place" start={me.rank}>
              <Row r={me} me />
            </ol>
          )}
          {user && !me && <p className="xs muted mt-2">You&apos;re not on the board yet: predict an over to join it.</p>}
        </>
      )}
      {!compact && <HowPointsWork />}
    </section>
  );
}
