import { useEffect, useState } from 'react';
import { api } from '../../api';
import { plural } from '../../utils/cricket';
import type { NavTab } from '../layout/nav';
import { IconChevronRight } from '../ui/Icons';

interface Report {
  since: string;
  commentary: { ai: number; written: Record<string, number>; turnedDown: { result: string; line: string; why: string }[] };
  ask: { data: number; ai: number; refused: number; unclear: number };
  chat: { rule: number; ai: number; held: number; allowed: number };
  summaries: { ai: number; template: number };
}

function Part({ title, ai, code, children }: { title: string; ai: string; code: string; children: React.ReactNode }) {
  return (
    <section className="ai-part" aria-label={title}>
      <h2>{title}</h2>
      <dl>
        <div>
          <dt>The AI</dt>
          <dd>{ai}</dd>
        </div>
        <div>
          <dt>The code</dt>
          <dd>{code}</dd>
        </div>
      </dl>
      <div className="ai-now">{children}</div>
    </section>
  );
}

/** What the AI may do, what the code checks, and what both did since the server started. */
export function AiPage({ onOpen }: { onOpen: (tab: NavTab) => void }) {
  const [r, setR] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const load = () => {
      if (document.visibilityState === 'visible')
        api<Report>('/ai')
          .then((x) => {
            setR(x);
            setFailed(false);
          })
          .catch(() => setFailed(true)); // asked again in ten seconds
    };
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);
  const { notWatched = 0, ...instead } = r?.commentary.written ?? {},
    written = Object.values(instead).reduce((a, b) => a + b, 0),
    lines = (r?.commentary.ai ?? 0) + written;
  const time = r && new Date(r.since).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="ai-page">
      <h1>How the AI is checked</h1>
      <p className="home-lede">
        The AI finds words. It never works out a number: runs, wickets, names and answers come from the stored balls, and code checks what
        the AI wrote before anyone reads it.
      </p>
      <p className="xs muted" role="status">
        {r
          ? `The figures below are live. They count from the last restart of the server, ${time}.`
          : failed
            ? "The live figures didn't load. This page keeps trying by itself."
            : 'Loading the live figures…'}
      </p>

      <Part
        title="Commentary on every ball"
        ai="Gets the ball and seven approved lines, nearly all of them its own from other days. It says each again in other words."
        code="Throws out every line that the ball doesn't prove: a wrong run or name, a shot that can't go there, a milestone, another ball. The best one left is shown, and one fact from the scorecard is added."
      >
        {lines > 0 && (
          <p>
            <b>{Math.round((100 * r!.commentary.ai) / lines)}%</b> of the {plural(lines, 'ball')} that somebody watched have a line by the
            AI, marked “AI”.{written > 0 && ' The others have a line written in advance, without the mark.'}
          </p>
        )}
        {r && lines === 0 && <p>No ball has been watched yet since the restart.</p>}
        {notWatched > 0 && <p className="muted">While nobody watches, the AI isn&apos;t asked: {plural(notWatched, 'ball')} so far.</p>}
        {!!r?.commentary.turnedDown.length && (
          <details>
            <summary>Lines that were turned down just now, and why</summary>
            <ul className="summary-highlights">
              {r.commentary.turnedDown.map((x, i) => (
                <li key={i}>
                  &ldquo;{x.line}&rdquo;{' '}
                  <span className="muted">
                    ({x.result}): {x.why}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="muted">Its tests hold over 6,000 lines that the AI really wrote, each marked as true or false for its ball.</p>
        <button type="button" className="text-link" onClick={() => onOpen('live')}>
          Watch it happen <IconChevronRight size={14} />
        </button>
      </Part>

      <Part
        title="Ask the match"
        ai="Is asked only when the code doesn't know the wording. It picks the question that is meant from a fixed list, or says that none fits."
        code="Works out every answer from the stored balls and names the overs it used. A question the data can't answer is refused, with the reason."
      >
        {r && r.ask.data + r.ask.ai + r.ask.refused + r.ask.unclear === 0 && <p>Nobody has asked anything yet since the restart.</p>}
        {r && r.ask.data + r.ask.ai + r.ask.refused + r.ask.unclear > 0 && (
          <p>
            <b>{r.ask.data}</b> answered by code alone, <b>{r.ask.ai}</b> read by the AI and answered by code, <b>{r.ask.refused}</b>{' '}
            refused because the data doesn&apos;t have it, <b>{r.ask.unclear}</b> not understood.
          </p>
        )}
        <p className="muted">Its tests ask over 700 fair questions, and trick questions that must get no answer.</p>
        <button type="button" className="text-link" onClick={() => onOpen('ask')}>
          Try to trick it <IconChevronRight size={14} />
        </button>
      </Part>

      <Part
        title="Chat moderation"
        ai="Reads what the rules let through: hints, new insults, and what is written in Hindi, Hinglish and other Indian languages."
        code="Blocks clear abuse at once. If the AI gives no answer, a message that may be aimed at somebody is held and the fan is asked to send it again; cricket talk goes through."
      >
        {r && r.chat.allowed + r.chat.rule + r.chat.ai + r.chat.held === 0 && <p>Nobody has written yet since the restart.</p>}
        {r && r.chat.allowed + r.chat.rule + r.chat.ai + r.chat.held > 0 && (
          <p>
            <b>{r.chat.allowed}</b> let through, <b>{r.chat.rule}</b> blocked by a rule, <b>{r.chat.ai}</b> blocked by the AI,{' '}
            <b>{r.chat.held}</b> held.
          </p>
        )}
        <p className="muted">
          Its tests hold over 1,900 messages, abusive and friendly, in English, Hinglish, Hindi and other Indian languages.
        </p>
      </Part>

      <Part
        title="Innings summaries"
        ai="Says the facts of the innings again in its own words, in two sentences."
        code="Writes those facts, then reads every number and claim in what comes back. After three tries that don't pass, fans get the facts as code wrote them. The three highlights are always worked out by code."
      >
        {r && r.summaries.ai + r.summaries.template === 0 && <p>No innings has ended yet since the restart.</p>}
        {r && r.summaries.ai + r.summaries.template > 0 && (
          <p>
            <b>{r.summaries.ai}</b> by the AI, <b>{r.summaries.template}</b> by code.
          </p>
        )}
      </Part>

      <Part
        title="When the AI is slow or down"
        ai="Has 3.5 seconds for a line, and a budget for each day."
        code="Never waits for it: the ball is with the fans before the AI is asked. After that a line written in advance is shown, questions are answered by code alone, and the chat rules go on working."
      >
        <p>The score, picks, points and chat don&apos;t need the AI.</p>
      </Part>
    </div>
  );
}
