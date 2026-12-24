import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api';
import type { MatchState } from '../../cricket';
import { readAloud, stopReading } from '../../speech';
import { IconAlert, IconMic, IconSend, IconSparkles } from '../ui/Icons';
import { examples, suggestions } from './questions';

type Source = 'data' | 'ai' | 'refused' | 'unclear';
function SourcePill({ source }: { source?: Source }) {
  if (source === 'data') return <span className="pill lime">Match data</span>;
  if (source === 'ai') return <span className="pill lime" title="The AI worked out what was asked; the answer itself comes from the data">AI + match data</span>;
  if (source === 'refused') return <span className="pill warn">Not in the data</span>;
  if (source === 'unclear') return <span className="pill warn">Not understood</span>;
  return null;
}

/** What to tell a fan when the browser's speech recognition gives up. */
const VOICE_FAILED: Record<string, string> = {
  'not-allowed': 'The microphone is blocked for this site. Allow it from the lock icon in the address bar, or type your question.',
  'service-not-allowed': 'This browser has voice input turned off. Type your question instead.',
  'audio-capture': 'No microphone was found. Type your question instead.',
  'no-speech': "I didn't hear anything. Tap the microphone and speak straight away.",
  network: "Voice input needs the internet, and it couldn't be reached. Type your question instead.",
  'language-not-supported': "This browser can't listen in that language. Try the other one, or type your question.",
};
const NOT_HEARD = "I couldn't make that out. Try again, or type your question.";
type VoiceLang = 'en-IN' | 'hi-IN';
const savedLang = (): VoiceLang => { try { return localStorage.getItem('kb_voice') === 'hi-IN' ? 'hi-IN' : 'en-IN'; } catch { return 'en-IN'; } };

interface QAItem {
  id: number;
  q: string;
  a?: string;
  source?: Source;
  basis?: string;
  err?: string;
}

export function AskPanel({ matchId, state, initialQuestion }: { matchId: string; state: MatchState; initialQuestion?: string }) {
  const [items, setItems] = useState<QAItem[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [nextId, setNextId] = useState(1);
  const [voiceMsg, setVoiceMsg] = useState('');
  const [lang, setLang] = useState<VoiceLang>(savedLang);
  const [reading, setReading] = useState(false);
  const recRef = useRef<any>(null);
  const here = useRef(true);
  // Leaving the page turns the microphone off, and the voice.
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; const r = recRef.current; recRef.current = null; r?.abort?.(); stopReading(); };
  }, []);

  const SpeechRec: any =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;

  const quiet = () => { stopReading(); setReading(false); };
  const ask = async (raw: string, aloud = false) => {
    const question = raw.trim();
    if (!question || busy) return;
    const id = nextId;
    setNextId((n) => n + 1);
    setBusy(true);
    quiet();
    setText('');
    setItems((prev) => [...prev, { id, q: question }]);
    try {
      const r = await api<{ answer: string; source?: Source; basis?: string }>(
        `/matches/${matchId}/ask`,
        { body: { question } },
      );
      setItems((prev) =>
        prev.map((it) => (it.id === id ? { ...it, a: r.answer, source: r.source, basis: r.basis } : it)),
      );
      if (aloud && here.current) readAloud(r.answer, setReading);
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
    if (listening) { recRef.current?.stop(); return; }
    quiet(); // or it would hear itself
    const rec = new SpeechRec();
    recRef.current = rec;
    rec.lang = lang;
    rec.interimResults = false;
    let done = false; // a question was heard, or a reason given
    const say = (m: string) => { done = true; setVoiceMsg(m); };
    rec.onresult = (e: any) => {
      const transcript = e.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) { say(''); ask(transcript, true); }
    };
    rec.onnomatch = () => say(NOT_HEARD);
    rec.onerror = (e: any) => { if (e?.error !== 'aborted') say(VOICE_FAILED[e?.error] ?? NOT_HEARD); };
    rec.onend = () => { if (recRef.current !== rec) return; recRef.current = null; setListening(false); if (!done) setVoiceMsg(NOT_HEARD); };
    setVoiceMsg('');
    try { rec.start(); setListening(true); } catch { recRef.current = null; setVoiceMsg(NOT_HEARD); }
  };
  const switchLang = () => {
    const next = lang === 'en-IN' ? 'hi-IN' : 'en-IN';
    setLang(next);
    try { localStorage.setItem('kb_voice', next); } catch { /* private window: it lasts until the page is closed */ }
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
                  <SourcePill source={it.source} />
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
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            aria-pressed={listening}
            title={listening ? 'Stop listening' : 'Ask by voice'}
            disabled={busy}
          >
            <IconMic size={16} />
          </button>
        )}
        <button type="submit" className="btn" disabled={busy || !text.trim()}>
          <IconSend size={14} />
          <span>Ask</span>
        </button>
      </form>
      {SpeechRec && (
        <div className="voice-row">
          <span className="xs muted" role="status">{listening ? (lang === 'hi-IN' ? 'सुन रहा हूँ… अपना सवाल पूछिए' : 'Listening… ask your question') : voiceMsg}</span>
          {reading && <button type="button" className="text-link xs" onClick={quiet}>Stop reading</button>}
          <button type="button" className="text-link xs" onClick={switchLang} disabled={listening} aria-label={lang === 'hi-IN' ? 'Voice: हिंदी (Hindi), switch to English' : 'Voice: English, switch to Hindi'}>
            Voice: {lang === 'hi-IN' ? 'हिंदी' : 'English'}
          </button>
        </div>
      )}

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

      {items.length === 0 && (
        <div className="stack-xs mt-3">
          <h3 className="card-kicker">{examples(state).length > 1 ? 'Two examples, answered from this match' : 'An example'}</h3>
          <div className="ask-examples">
            {examples(state).map((x) => (
              <div key={x.q} className="ask-example">
                <div className="row-between"><span className="small fw-600">{x.q}</span><SourcePill source={x.known ? 'data' : 'refused'} /></div>
                <p className="small secondary">{x.a}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
