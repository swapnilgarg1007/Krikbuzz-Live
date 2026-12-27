import type { MatchState } from '../../cricket';
import { sideVars, teamShortCode } from '../../utils/cricket';
import type { ConnStatus } from '../../useMatchSocket';
import { StatusPill } from '../ui/Primitives';

export function StickyMiniScore({ state, status, visible }: { state: MatchState | undefined; status: ConnStatus; visible: boolean }) {
  if (!visible || !state) return null;
  const cur = state.innings[state.innings.length - 1];
  return (
    <div className="mini-scoreboard" role="region" aria-label="Live score">
      <div className="mini-inner">
        <div className="row-center">
          <span className="mini-plate" style={sideVars(cur.battingTeam)}>
            {teamShortCode(cur.battingTeam)}{' '}
            <span className="mini-runs">
              {cur.runs}/{cur.wickets}
            </span>
          </span>
          <span className="mono xs muted">({cur.overs})</span>
          {state.result && <span className="xs secondary truncate">· {state.result}</span>}
          {state.target !== null && !state.result && (
            <span className="xs secondary">
              · need {Math.max(0, state.target - cur.runs)} off {Math.max(0, state.oversPerInnings * 6 - cur.legalBalls)}
            </span>
          )}
        </div>
        <StatusPill status={status} finished={!!state.result} />
      </div>
    </div>
  );
}
