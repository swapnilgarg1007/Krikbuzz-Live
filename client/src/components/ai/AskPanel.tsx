import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MatchState } from '../../cricket';
import type { Asked, AskThread } from '../../hooks/useAsk';
import { readAloud, stopReading } from '../../speech';
import { IconAlert, IconMic, IconSend, IconSparkles } from '../ui/Icons';
import { SourcePill } from './SourcePill';
import { examples, suggestions } from './questions';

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
const savedLang = (): VoiceLang => {
  try {
    return localStorage.getItem('kb_voice') === 'hi-IN' ? 'hi-IN' : 'en-IN';
  } catch {
    return 'en-IN';
  }
};

/** The browser's own speech recognition, as far as it is used here. TypeScript doesn't know it: not every browser has it. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: { [i: number]: { [i: number]: { transcript: string } } } }) => void;
  onnomatch: () => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}
declare global {
  interface Window {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  }
}

export function AskPanel({ state, thread }: { state: MatchState; thread: AskThread }) {
  const { items, busy } = thread;
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceMsg, setVoiceMsg] = useState('');
  const [lang, setLang] = useState<VoiceLang>(savedLang);
  const [reading, setReading] = useState(false);
  const recRef = useRef<Recognition | null>(null);
  const here = useRef(true);
  // Leaving the page turns the microphone off, and the voice.
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      const r = recRef.current;
      recRef.current = null;
      r?.abort();
      stopReading();
    };
  }, []);

  const SpeechRec = window.SpeechRecognition ?? window.webkitSpeechRecognition;

  const quiet = () => {
    stopReading();
    setReading(false);
  };
  const ask = async (question: string, aloud = false) => {
    if (!question.trim() || busy) return;
    quiet();
    setText('');
    const answer = await thread.ask(question);
    if (answer && aloud && here.current) readAloud(answer, setReading);
  };

  // Newest answer at the bottom, like a chat: keep it in view.
  const threadRef = useRef<HTMLDivElement>(null);
  const asksAgain = useRef(false);
  useEffect(() => {
    const newest = threadRef.current?.lastElementChild as HTMLElement | null | undefined;
    newest?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // "Try again" goes away when it is pressed, so the keyboard goes on from the question.
    if (asksAgain.current) newest?.focus({ preventScroll: true });
    asksAgain.current = false;
  }, [items]);
  const askAgain = (it: Asked) => {
    if (busy) return;
    quiet();
    asksAgain.current = true;
    void thread.ask(it.q, it.id); // what the fan is typing meanwhile stays in the box
  };

  const startVoice = () => {
    if (!SpeechRec || busy) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    quiet(); // or it would hear itself
    const rec = new SpeechRec();
    recRef.current = rec;
    rec.lang = lang;
    rec.interimResults = false;
    let done = false; // a question was heard, or a reason given
    const say = (m: string) => {
      done = true;
      setVoiceMsg(m);
    };
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript.trim();
      if (transcript) {
        say('');
        ask(transcript, true);
      }
    };
    rec.onnomatch = () => say(NOT_HEARD);
    rec.onerror = (e) => {
      if (e.error !== 'aborted') say(VOICE_FAILED[e.error] ?? NOT_HEARD);
    };
    rec.onend = () => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      setListening(false);
      if (!done) setVoiceMsg(NOT_HEARD);
    };
    setVoiceMsg('');
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      setVoiceMsg(NOT_HEARD);
    }
  };
  const switchLang = () => {
    const next = lang === 'en-IN' ? 'hi-IN' : 'en-IN';
    setLang(next);
    try {
      localStorage.setItem('kb_voice', next);
    } catch {
      /* private window: it lasts until the page is closed */
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    ask(text);
  };

  return (
    <section className="card stack-md" aria-label="Ask the match">
      <div className="row-between">
        <div>
          <h2 className="card-title">
            <IconSparkles size={17} />
            Ask the match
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
            <div key={it.id} className="stack-xs" tabIndex={-1}>
              <div className="ai-msg-user">{it.q}</div>
              <div className="ai-msg-bot">
                <div className="row-between">
                  <span className="row-center xs fw-700 accent">
                    <IconSparkles size={12} /> Krikbuzz AI
                  </span>
                  <SourcePill source={it.source} />
                </div>
                {it.err ? (
                  <div className="alert danger">
                    <IconAlert size={14} />
                    <span>{it.err}</span>
                    {it.again && (
                      <button type="button" className="text-link ask-again" aria-disabled={busy || undefined} onClick={() => askAgain(it)}>
                        Try again
                      </button>
                    )}
                  </div>
                ) : it.a ? (
                  <>
                    <p className="small secondary">{it.a}</p>
                    {it.basis && <p className="xs muted">Worked out from: {it.basis}</p>}
                  </>
                ) : (
                  <div className="typing-dots" aria-label="Thinking">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <form className="input-row" onSubmit={onSubmit}>
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input id="ask-input" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Ask about this match" />
        {SpeechRec && (
          <button
            type="button"
            className={`btn secondary icon-only${listening ? ' danger' : ''}`}
            onClick={startVoice}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            aria-pressed={listening}
            title={listening ? 'Stop listening' : 'Ask by voice'}
            aria-disabled={busy || undefined}
          >
            <IconMic size={16} />
          </button>
        )}
        <button type="submit" className="btn" aria-disabled={busy || !text.trim() || undefined}>
          <IconSend size={14} />
          <span>Ask</span>
        </button>
      </form>
      {SpeechRec && (
        <div className="voice-row">
          <span className="xs muted" role="status">
            {listening ? (lang === 'hi-IN' ? 'सुन रहा हूँ… अपना सवाल पूछिए' : 'Listening… ask your question') : voiceMsg}
          </span>
          {reading && (
            <button type="button" className="text-link xs" onClick={quiet}>
              Stop reading
            </button>
          )}
          <button
            type="button"
            className="text-link xs"
            onClick={switchLang}
            disabled={listening}
            aria-label={lang === 'hi-IN' ? 'Voice: हिंदी (Hindi), switch to English' : 'Voice: English, switch to Hindi'}
          >
            Voice: {lang === 'hi-IN' ? 'हिंदी' : 'English'}
          </button>
        </div>
      )}

      <div className="stack-xs">
        <span className="card-kicker">Suggested questions</span>
        <div className="chips-wrap">
          {suggestions(state).map((s) => (
            <button key={s} type="button" className="prompt-chip" aria-disabled={busy || undefined} onClick={() => ask(s)}>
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
                <div className="row-between">
                  <span className="small fw-600">{x.q}</span>
                  <SourcePill source={x.known ? 'data' : 'refused'} />
                </div>
                <p className="small secondary">{x.a}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
