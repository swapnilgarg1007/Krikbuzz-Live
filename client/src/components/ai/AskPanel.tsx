import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api';
import type { MatchState } from '../../cricket';
import { IconAlert, IconMic, IconSend, IconSparkles } from '../ui/Icons';

/** Only questions that make sense at this point of the match. */
export function suggestions(s: MatchState): string[] {
  const cur = s.innings[s.innings.length - 1], chasing = cur.innings === 2 && !s.result;
  const out = cur.fallOfWickets[cur.fallOfWickets.length - 1]?.batter;
  return [
    s.result ? 'Who won?' : chasing ? 'How many runs are needed to win?' : 'What is the projected score?',
    'Who is the top scorer?',
    'What happened in the last over?',
    out ? `Who took the wicket of ${out}?` : 'Who is batting right now?',
    'Which over had the most runs?',
    s.innings.length > 1 ? 'Which team has hit more sixes?' : 'Who is the best bowler?',
    'Give me a quick summary',
  ];
}

interface QAItem {
  id: number;
  q: string;
  a?: string;
  source?: 'data' | 'ai' | 'refused';
  basis?: string;
  err?: string;
}

export function AskPanel({ matchId, state, initialQuestion }: { matchId: string; state: MatchState; initialQuestion?: string }) {
  const [items, setItems] = useState<QAItem[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [nextId, setNextId] = useState(1);

  const SpeechRec: any =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;

  const ask = async (raw: string) => {
    const question = raw.trim();
    if (!question || busy) return;
    const id = nextId;
    setNextId((n) => n + 1);
    setBusy(true);
    setText('');
    setItems((prev) => [...prev, { id, q: question }]);
    try {
      const r = await api<{ answer: string; source?: 'data' | 'ai' | 'refused'; basis?: string }>(
        `/matches/${matchId}/ask`,
        { body: { question } },
      );
      setItems((prev) =>
        prev.map((it) => (it.id === id ? { ...it, a: r.answer, source: r.source, basis: r.basis } : it)),
      );
    } catch (e: any) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === id ? { ...it, err: e?.message ?? 'Unable to answer right now.' } : it,
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  // A question picked on the home page is asked as soon as the panel opens.
  const asked = useRef(false);
  // Newest answer at the bottom, like a chat: keep it in view.
  const threadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    threadRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [items]);
  useEffect(() => {
    if (initialQuestion && !asked.current) { asked.current = true; ask(initialQuestion); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ask once per question, not when ask() is recreated
  }, [initialQuestion]);

  const startVoice = () => {
    if (!SpeechRec) return;
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e: any) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) ask(transcript);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    ask(text);
  };

  return (
    <section className="card stack-md" aria-label="Ask the Match AI assistant">
      <div className="row-between">
        <div>
          <h2 className="card-title">
            <IconSparkles size={17} style={{ color: 'var(--accent)' }} />
            Ask the Match AI
          </h2>
          <p className="xs muted mt-1">
            Answers come only from this match&apos;s stored ball-by-ball data. If the data can&apos;t answer, it says so.
          </p>
        </div>
        <span className="ai-tag ask-tag">From match data</span>
      </div>

      {items.length > 0 && (
        <div className="ai-thread" aria-live="polite" ref={threadRef}>
          {items.map((it) => (
            <div key={it.id} className="stack-xs">
              <div className="ai-msg-user">{it.q}</div>
              <div className="ai-msg-bot">
                <div className="row-between">
                  <span className="row-center xs fw-700" style={{ color: 'var(--accent)' }}>
                    <IconSparkles size={12} /> Krikbuzz AI
                  </span>
                  {it.source === 'data' && <span className="pill lime">Match data</span>}
                  {it.source === 'ai' && <span className="pill lime" title="The AI worked out what was asked; the answer itself comes from the data">AI + match data</span>}
                  {it.source === 'refused' && <span className="pill warn">Not in the data</span>}
                </div>
                {it.err ? (
                  <div className="alert danger">
                    <IconAlert size={14} />
                    <span>{it.err}</span>
                  </div>
                ) : it.a ? (
                  <>
                    <p className="small secondary" style={{ lineHeight: 1.55 }}>{it.a}</p>
                    {it.basis && <p className="xs muted">Worked out from: {it.basis}</p>}
                  </>
                ) : (
                  <div className="typing-dots" aria-label="Thinking">
                    <span /><span /><span />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <form className="input-row" onSubmit={onSubmit}>
        <label htmlFor="ask-input" className="sr-only">Ask a question about this match</label>
        <input
          id="ask-input"
          value={text}
          maxLength={300}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask about batters, bowlers, overs, run rate…"
        />
        {SpeechRec && (
          <button
            type="button"
            className={`btn secondary icon-only${listening ? ' danger' : ''}`}
            onClick={startVoice}
            aria-label="Ask by voice"
            aria-pressed={listening}
            title="Ask by voice"
          >
            <IconMic size={16} />
          </button>
        )}
        <button type="submit" className="btn" disabled={busy || !text.trim()}>
          <IconSend size={14} />
          <span>Ask</span>
        </button>
      </form>

      <div className="stack-xs">
        <span className="card-kicker">Suggested questions</span>
        <div className="chips-wrap">
          {suggestions(state).map((s) => (
            <button
              key={s}
              type="button"
              className="prompt-chip"
              disabled={busy}
              onClick={() => ask(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

    </section>
  );
}
