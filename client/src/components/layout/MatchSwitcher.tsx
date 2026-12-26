import { IconActivity } from '../ui/Icons';

export function MatchSwitcher({ matches, matchId, onSelect }: { matches: any[]; matchId: string; onSelect: (id: string) => void }) {
  if (matches.length <= 1) return null;
  return (
    <div className="match-switcher" role="group" aria-label="Matches (admin)">
      <span className="card-kicker" style={{ flexShrink: 0, marginRight: 4 }}>
        Matches
      </span>
      {matches.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`match-pill${m.id === matchId ? ' active' : ''}`}
          aria-pressed={m.id === matchId}
          onClick={() => onSelect(m.id)}
        >
          <IconActivity size={12} />
          <span>{m.id === 'demo' ? 'Live demo match' : `Test match · ${m.oversPerInnings} ov · ${m.lastSeq} balls`}</span>
        </button>
      ))}
    </div>
  );
}
