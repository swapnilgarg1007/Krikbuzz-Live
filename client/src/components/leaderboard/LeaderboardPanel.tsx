import type { User } from '../../api';
import { IconTrophy } from '../ui/Icons';
import { Avatar, EmptyState } from '../ui/Primitives';

export function LeaderboardPanel({
  board,
  user,
  compact = false,
}: {
  board: any[];
  user: User | null;
  compact?: boolean;
}) {
  const top3 = board.slice(0, 3);
  const shown = compact ? board.slice(0, 6) : board;

  return (
    <section className={compact ? 'card compact' : 'card'} aria-label="Prediction leaderboard">
      <div className="card-head">
        <h2 className="card-title">
          <IconTrophy size={16} style={{ color: 'var(--accent)' }} />
          Leaderboard
        </h2>
        <span className="xs muted mono">{board.length} fans</span>
      </div>

      {board.length === 0 ? (
        <EmptyState
          icon={<IconTrophy size={18} />}
          title="No rankings yet"
          description="Submit an over prediction to claim the #1 spot."
        />
      ) : (
        <>
          {!compact && top3.length >= 2 && (
            <div className="podium" aria-label="Top three fans">
              {top3.map((r, i) => (
                <div key={r.userId} className={`podium-card${i === 0 ? ' first' : ''}`}>
                  <span className={`pill ${i === 0 ? 'orange' : i === 2 ? 'blue' : ''}`} style={{ minHeight: 20, fontSize: 10 }}>
                    #{r.rank}
                  </span>
                  <Avatar name={r.name} me={user?.id === r.userId} />
                  <div className="podium-name">{r.name}</div>
                  <div className="podium-pts">{r.points} pts</div>
                  <div className="xs muted mono">{r.exact ?? 0} exact</div>
                </div>
              ))}
            </div>
          )}

          <ol className="board-list">
            {shown.map((r) => {
              const isMe = user?.id === r.userId;
              return (
                <li key={r.userId} className={`board-row${isMe ? ' me' : ''}`}>
                  <span className={`board-rank${r.rank <= 3 ? ` r${r.rank}` : ''}`}>
                    #{r.rank}
                  </span>
                  <Avatar name={r.name} me={isMe} size="sm" />
                  <div style={{ minWidth: 0 }}>
                    <div className="small fw-600" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.name}
                      {isMe && <span className="xs accent" style={{ marginLeft: 6 }}>You</span>}
                    </div>
                    <div className="xs muted mono">
                      {r.exact ?? 0} exact · {r.predictions ?? 0} picks
                    </div>
                  </div>
                  <div className="mono fw-700 small" style={{ color: r.rank === 1 ? 'var(--accent-2)' : 'var(--text-primary)' }}>
                    {r.points}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
