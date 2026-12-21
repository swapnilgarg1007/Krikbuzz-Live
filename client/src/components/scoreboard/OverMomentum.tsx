export function OverMomentum({
  overRuns,
}: {
  overRuns: { over: number; runs: number; wickets: number; complete: boolean }[];
}) {
  if (!overRuns || overRuns.length === 0) return null;
  const max = Math.max(10, ...overRuns.map((o) => o.runs));
  const recent = overRuns.slice(-10);

  return (
    <div className="momentum" aria-label="Runs per over momentum chart">
      <div className="row-between">
        <span className="card-kicker">Over momentum</span>
        <span className="xs muted mono">
          {recent.length} ov{recent.length > 1 ? 's' : ''}
        </span>
      </div>
      <div className="momentum-bars">
        {recent.map((o, i) => {
          const pct = Math.max(10, Math.round((o.runs / max) * 100));
          const isCurrent = i === recent.length - 1 && !o.complete;
          const cls = o.wickets > 0
            ? 'wicket'
            : isCurrent
              ? 'current'
              : o.runs >= 11
                ? 'high'
                : '';
          return (
            <div
              key={o.over}
              className="momentum-col"
              title={`Over ${o.over + 1}: ${o.runs} runs${o.wickets ? `, ${o.wickets} wicket${o.wickets > 1 ? 's' : ''}` : ''}`}
            >
              <div className={`momentum-bar ${cls}`} style={{ height: `${pct}%` }} />
              <span className="momentum-lbl">{o.over + 1}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
