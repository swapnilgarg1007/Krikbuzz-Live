import { useRef } from 'react';
import type { MatchState } from '../../cricket';
import type { AskThread } from '../../hooks/useAsk';
import { IconChevronRight, IconSparkles } from '../ui/Icons';
import { SourcePill } from './SourcePill';
import { suggestions } from './questions';

/** The questions a fan has at this moment, next to the match: one tap, and the answer is there, with the overs it comes from. */
export function AskStrip({ state, thread, onMore }: { state: MatchState; thread: AskThread; onMore: () => void }) {
  const last = thread.items.at(-1),
    list = suggestions(state);
  const answer = useRef<HTMLDivElement>(null);
  return (
    <section className="ask-strip" aria-label="Ask about this match">
      <div className="row-between">
        <h2 className="card-kicker">
          <IconSparkles size={12} /> Ask the match
        </h2>
        <button type="button" className="text-link xs" onClick={onMore}>
          Your own question <IconChevronRight size={13} />
        </button>
      </div>
      <div className="chips-wrap">
        {[list[0], list[2], list[3]].map((q) => (
          <button key={q} type="button" className="prompt-chip" aria-disabled={thread.busy || undefined} onClick={() => void thread.ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {last && (
          <div className="ai-msg-bot" ref={answer} tabIndex={-1}>
            <div className="row-between">
              <span className="fw-600">{last.q}</span>
              <SourcePill source={last.source} />
            </div>
            {last.err ?? last.a ?? 'Reading the balls…'}
            {last.again && (
              <button
                type="button"
                className="text-link ask-again"
                onClick={() => {
                  answer.current?.focus({ preventScroll: true }); // this button goes away: the keyboard goes on from the answer
                  void thread.ask(last.q, last.id);
                }}
              >
                Try again
              </button>
            )}
            {last.basis && <span className="xs muted">Worked out from: {last.basis}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
