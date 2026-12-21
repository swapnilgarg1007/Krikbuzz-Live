import { teamShortCode } from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { StatusPill } from '../ui/Primitives';

export function StickyMiniScore({
  state,
  status,
  visible,
}: {
  state: any;
  status: ConnStatus;
  visible: boolean;
}) {
  if (!visible || !state) return null;
  const cur = state.innings[state.innings.length - 1];
  return (
    <div className="mini-scoreboard" role="region" aria-label="Sticky live score">
      <div className="row-center">
        <span className="fw-700 small">{teamShortCode(cur.battingTeam)}</span>
        <span className="mono fw-700" style={{ fontSize: '1rem', color: 'var(--accent-2)' }}>
          {cur.runs}/{cur.wickets}
        </span>
        <span className="mono xs muted">({cur.overs})</span>
      </div>
      <StatusPill status={status} />
    </div>
  );
}
