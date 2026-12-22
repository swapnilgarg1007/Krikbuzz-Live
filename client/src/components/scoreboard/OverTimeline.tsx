import { useLayoutEffect, useRef } from 'react';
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
  const row = useRef<HTMLDivElement>(null);
  const count = tl?.balls.length ?? 0;
  // An over with wides can be wider than a phone: keep the newest ball in view.
  useLayoutEffect(() => {
    const el = row.current, last = count ? (el?.children[count - 1] as HTMLElement | undefined) : undefined;
    if (!el || !last) return;
    el.scrollLeft = 0;
    el.scrollLeft = Math.max(0, last.getBoundingClientRect().right + 4 - el.getBoundingClientRect().right);
  }, [count, tl?.overIndex, tl?.runs]);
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
        Over {tl.overIndex + 1}
      </span>
      <div ref={row} className="over-timeline-balls" tabIndex={0} role="group" aria-label="Balls in this over">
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
