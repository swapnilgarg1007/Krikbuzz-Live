import { useCallback, useEffect, useState } from 'react';
import { api, type User } from '../../api';
import type { BoardRow } from '../../cricket';
import { useList, type ListState } from '../../hooks/useList';
import type { Board } from '../../hooks/useLiveMatch';
import { plural } from '../../utils/cricket';
import { IconTrophy } from '../ui/Icons';
import { Avatar, EmptyState, NotHere } from '../ui/Primitives';

function Row({ r, me }: { r: BoardRow; me: boolean }) {
  return (
    <li className={`board-row${me ? ' me' : ''}`}>
      <span className={`board-rank${r.rank <= 3 ? ` r${r.rank}` : ''}`}>#{r.rank}</span>
      <Avatar name={r.name} me={me} size="sm" />
      <div className="board-who">
        <div className="board-name">
          {r.name}
          {me && <span className="xs accent"> You</span>}
        </div>
        <div className="xs muted mono">
          {r.exact} exact · {plural(r.predictions, 'pick')}
        </div>
      </div>
      <div className="board-pts">
        {r.points} <span className="xs muted">pts</span>
      </div>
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

/**
 * The ranking of the match being played. It is asked for while somebody looks at it, and again when points are given
 * (`news` changes then), not by everybody at the same moment.
 */
function useThisMatch(matchId: string, cycle: number, userId: number | undefined, on: boolean, news: unknown) {
  const [got, setGot] = useState<{ cycle: number; board: Board } | null>(null);
  const list = useList(
    useCallback(
      () =>
        api(`/matches/${encodeURIComponent(matchId)}/leaderboard?match=this`).then((r) =>
          setGot({ cycle, board: { rows: r.leaderboard ?? [], me: r.me ?? null, fans: r.fans ?? 0 } }),
        ),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [matchId, cycle, userId],
    ),
  );
  const { asked, retry } = list,
    first = asked !== 'here';
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(retry, first ? 0 : 300 + Math.random() * 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, retry, news]);
  return { board: got?.cycle === cycle ? got.board : { rows: [], me: null, fans: 0 }, state: list };
}

export function LeaderboardPanel({
  board: all,
  state: allState,
  user,
  compact = false,
  match,
}: {
  board: Board;
  state: ListState;
  user: User | null;
  compact?: boolean;
  /** With it the fan can also see the match being played by itself, where everybody starts from nothing. */
  match?: { id: string; cycle: number };
}) {
  const [only, setOnly] = useState(false);
  const now = useThisMatch(match?.id ?? '', match?.cycle ?? 0, user?.id, only && !!match, all.rows);
  const { rows, me, fans } = only ? now.board : all,
    state = only ? now.state : allState;
  const podium = !compact && rows.length >= 3 ? rows.slice(0, 3) : [];
  const list = compact ? rows.slice(0, 5) : rows.slice(podium.length); // the podium already shows the top three
  const meShown = !user || !me || [...podium, ...list].some((r) => r.userId === user.id);

  return (
    <section className={compact ? 'card compact' : 'card'} aria-label="Prediction leaderboard">
      <div className="card-head">
        <h2 className="card-title">Leaderboard</h2>
        {rows.length + Number(state.asked === 'here') > 0 && (
          <span className="xs muted mono">{plural(Math.max(fans, rows.length), 'fan')}</span>
        )}
      </div>
      {match && (
        <div className="rail-tabs" role="group" aria-label="Which matches count">
          {[false, true].map((x) => (
            <button
              key={String(x)}
              type="button"
              aria-pressed={only === x}
              className={`tab${only === x ? ' active' : ''}`}
              onClick={() => setOnly(x)}
            >
              {x ? 'This match' : 'All matches'}
            </button>
          ))}
        </div>
      )}

      {rows.length === 0 && state.asked !== 'here' ? (
        <NotHere what="leaderboard" state={state} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<IconTrophy size={18} />}
          title={only ? 'Nobody has picked in this match yet' : 'No rankings yet'}
          description="Predict an over to claim the first spot."
        />
      ) : (
        <>
          {podium.length > 0 && (
            <ol className="podium" aria-label="Top three fans">
              {podium.map((r) => (
                <Row key={r.userId} r={r} me={user?.id === r.userId} />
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
