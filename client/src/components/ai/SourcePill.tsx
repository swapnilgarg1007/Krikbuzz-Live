import type { AnswerSource } from '../../hooks/useAsk';

/** Where an answer comes from, or why there is none. */
export function SourcePill({ source }: { source?: AnswerSource }) {
  if (source === 'data') return <span className="pill lime">Match data</span>;
  if (source === 'ai')
    return (
      <span className="pill lime" title="The AI worked out what was asked; the answer itself comes from the data">
        AI + match data
      </span>
    );
  if (source === 'refused') return <span className="pill warn">Not in the data</span>;
  if (source === 'unclear') return <span className="pill warn">Not understood</span>;
  return null;
}
