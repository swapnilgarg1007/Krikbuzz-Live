import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type User } from '../../api';
import { dayLabel, formatClock, plural } from '../../utils/cricket';
import { IconAlert, IconChat, IconSend } from '../ui/Icons';
import { Avatar, EmptyState } from '../ui/Primitives';

/** One tap for the moments when nobody has time to type. */
const REACTIONS = ['Six!', 'What a ball!', 'Great shot!', 'Come on!', 'Big wicket!'];

/** On phones the box is fixed over the page: how far the newest message is below its top edge. */
function belowTheBox(list: HTMLElement): number {
  const box = list.parentElement?.querySelector<HTMLElement>('.chat-composer'), last = list.lastElementChild;
  if (!box || !last) return 0;
  const css = getComputedStyle(box);
  // Worked out from the window, not measured: while the page slides in, the box isn't in its place yet.
  return css.position === 'fixed' ? last.getBoundingClientRect().bottom - (window.innerHeight - parseFloat(css.bottom) - box.offsetHeight) : 0;
}

/** One message, under the heading of a new day if there is one. Drawn once, not again at every ball. */
const Message = memo(function Message({ name, text, sentAt, mine, day }: { name: string; text: string; sentAt?: string; mine: boolean; day: string }) {
  return (
    <>
      {day && <div className="chat-day"><span>{day}</span></div>}
      <div className={`chat-msg${mine ? ' mine' : ''}`}>
        {!mine && <Avatar name={name} size="sm" />}
        <div className="chat-bubble">
          <div className="chat-meta">
            <span className="chat-author">{mine ? 'You' : name}</span>
            {sentAt && <span className="chat-time">{formatClock(sentAt)}</span>}
          </div>
          <div className="small">{text}</div>
        </div>
      </div>
    </>
  );
});

export function ChatPanel({
  matchId,
  chat,
  user,
  requireLogin,
  compact = false,
}: {
  matchId: string;
  chat: any[];
  user: User | null;
  requireLogin: () => void;
  compact?: boolean;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<{ kind: 'mod' | 'rate' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  /**
   * Open on the newest message, and stay there as more arrive, unless the fan has scrolled
   * up to read. On a computer the list scrolls; on a phone the whole page does, and the
   * newest message belongs just above the box you type in.
   */
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !stickRef.current) return;
    if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    else if (!compact) { const hidden = belowTheBox(el); if (hidden > 0) window.scrollBy({ top: hidden + 12, behavior: 'instant' }); }
  }, [chat.length, compact]);
  useEffect(() => {
    if (compact) return;
    const on = () => { const el = streamRef.current; if (el && el.scrollHeight <= el.clientHeight + 1) stickRef.current = belowTheBox(el) < 120; };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [compact]);

  const onScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  };

  const send = async (message: string, typed: boolean) => {
    if (!user) { requireLogin(); return; }
    const clean = message.trim();
    if (!clean || busy) return;
    setBusy(true);
    setErr(null);
    stickRef.current = true; // you want to see what you say
    try {
      await api(`/matches/${matchId}/chat`, { body: { text: clean } });
      if (typed) setText('');
    } catch (e) {
      const a = e as ApiError;
      if (a.status === 422) {
        setErr({
          kind: 'mod',
          text: `Message blocked by moderation${a.body?.reason ? ` (${a.body.reason})` : ''}. Keep the banter friendly!`,
        });
      } else if (a.status === 429) {
        const wait = a.body?.retryAfterMs ? ` Try again in ${Math.ceil(a.body.retryAfterMs / 1000)}s.` : '';
        setErr({
          kind: 'rate',
          text: `Rate limit reached: max 5 messages per 10 seconds.${wait}`,
        });
      } else {
        setErr({ kind: a.body?.held ? 'rate' : 'err', text: a.message || 'Could not send message.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const days = chat.map((m) => dayLabel(m.createdAt));

  return (
    <section className={compact ? 'card compact chat-shell' : 'card chat-shell'} aria-label="Live fan chat">
      <div className="row-between">
        <h2 className="card-title">
          <IconChat size={16} style={{ color: 'var(--accent-2)' }} />
          Fan Chat
        </h2>
        <span className="xs muted mono">{plural(chat.length, 'message')}</span>
      </div>

      <div
        ref={streamRef}
        onScroll={onScroll}
        className={`chat-stream${compact ? ' compact' : ''}`}
        aria-live="polite"
        aria-label="Fan messages"
        tabIndex={0}
      >
        {chat.length === 0 ? (
          <EmptyState
            icon={<IconChat size={18} />}
            title="Start the match discussion"
            description="Messages are moderated in real time. Max 5 per 10 seconds."
          />
        ) : (
          chat.map((m, i) => {
            // A new day gets a heading, so 6:01 AM under 10:33 AM reads as the next morning.
            const day = days[i], before = i > 0 ? days[i - 1] : 'Today';
            return <Message key={m.id} name={m.name} text={m.text} sentAt={m.createdAt} mine={user?.id === m.userId} day={day !== before ? day : ''} />;
          })
        )}
      </div>

      <form className={`stack-xs${compact ? '' : ' chat-composer'}`} onSubmit={(e: FormEvent) => { e.preventDefault(); send(text, true); }}>
        <div className="reactions" role="group" aria-label="Quick reactions">
          {REACTIONS.map((r) => <button key={r} type="button" className="reaction" disabled={busy} onClick={() => send(r, false)}>{r}</button>)}
        </div>
        <div className="input-row">
          <label htmlFor={compact ? 'chat-rail-input' : 'chat-input'} className="sr-only">
            Chat message
          </label>
          <input
            id={compact ? 'chat-rail-input' : 'chat-input'}
            value={text}
            maxLength={280}
            onChange={(e) => setText(e.target.value)}
            placeholder={user ? 'Say something about the match…' : 'Log in to join the chat'}
          />
          <button type="submit" className="btn sm" disabled={busy || (!!user && !text.trim())} aria-label="Send message">
            <IconSend size={14} />
            {!compact && <span>Send</span>}
          </button>
        </div>
        {user && (
          <div className="row-between xs muted">
            <span>Moderated · up to 5 messages in 10 seconds</span>
            <span className="mono">{text.length}/280</span>
          </div>
        )}
      </form>

      {err && (
        <div className={`alert ${err.kind === 'rate' ? 'warn' : 'danger'}`} role="alert">
          <IconAlert size={14} />
          <span>{err.text}</span>
        </div>
      )}
    </section>
  );
}
