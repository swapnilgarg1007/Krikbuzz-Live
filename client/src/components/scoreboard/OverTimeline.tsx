import { BallChip } from '../ui/Primitives';
import { getCurrentOverTimeline, plural } from '../../utils/cricket';

export function OverTimeline({
  balls,
  curInnings,
}: {
  balls: any[];
  curInnings: any;
}) {
  const tl = getCurrentOverTimeline(balls, curInnings);
  if (!tl) {
    return (
      <div className="over-timeline">
        <span className="card-kicker">This over</span>
        <span className="xs muted">Waiting for the first delivery</span>
      </div>
    );
  }

  return (
    <div className="over-timeline" aria-label={`Over ${tl.overIndex + 1} timeline`}>
      <span className="card-kicker" style={{ whiteSpace: 'nowrap' }}>
        {tl.complete ? `Over ${tl.overIndex + 1}` : `Over ${tl.overIndex + 1}`}
      </span>
      <div className="over-timeline-balls">
        {tl.balls.length > 0 ? (
          tl.balls.map((b, idx) => (
            <BallChip
              key={b.seq}
              ball={b}
              size="sm"
              latest={idx === tl.balls.length - 1}
            />
          ))
        ) : (
          <span className="xs muted">In progress</span>
        )}
        {Array.from({ length: tl.remainingLegal }).map((_, idx) => (
          <span key={`slot-${idx}`} className="ball-chip sm slot" aria-hidden="true" />
        ))}
      </div>
      <div className="over-timeline-sum">
        <strong style={{ color: 'var(--text-primary)' }}>{tl.runs}</strong> {tl.runs === 1 ? 'run' : 'runs'}{' '}
        {tl.wickets > 0 && (
          <span className="danger" style={{ marginLeft: 6 }}>
            {plural(tl.wickets, 'wicket')}
          </span>
        )}
      </div>
    </div>
  );
}
