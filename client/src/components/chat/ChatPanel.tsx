import { memo, useEffect, useRef, type FormEvent } from 'react';
import type { User } from '../../api';
import type { ChatBox, Unsent } from '../../hooks/useChatBox';
import type { ChatMessage } from '../../cricket';
import type { ListState } from '../../hooks/useList';
import { dayLabel, formatClock, plural } from '../../utils/cricket';
import { IconChat, IconSend } from '../ui/Icons';
import { Avatar, EmptyState, NotHere } from '../ui/Primitives';

/** One tap for the moments when nobody has time to type. */
const REACTIONS = ['Six!', 'What a ball!', 'Great shot!', 'Come on!', 'Big wicket!'];

/** On phones the box is fixed over the page: how far the newest message is below its top edge. */
function belowTheBox(list: HTMLElement): number {
  const box = list.parentElement?.querySelector<HTMLElement>('.chat-composer'),
    last = list.lastElementChild;
  if (!box || !last) return 0;
  const css = getComputedStyle(box);
  // Worked out from the window, not measured: while the page slides in, the box isn't in its place yet.
  return css.position === 'fixed'
    ? last.getBoundingClientRect().bottom - (window.innerHeight - parseFloat(css.bottom) - box.offsetHeight)
    : 0;
}

/** Several messages of one fan within so long go together, under one name. */
const TOGETHER_MS = 5 * 60_000;

/** One message, under the heading of a new day if there is one. Drawn once, not again at every ball. */
const Message = memo(function Message({
  name,
  text,
  sentAt,
  mine,
  day,
  goesOn,
}: {
  name: string;
  text: string;
  sentAt?: string;
  mine: boolean;
  day: string;
  /** Right after another one by the same fan. */
  goesOn: boolean;
}) {
  return (
    <>
      {day && (
        <div className="chat-day">
          <span>{day}</span>
        </div>
      )}
      <div className={`chat-msg${mine ? ' mine' : ''}${goesOn ? ' goes-on' : ''}`}>
        {!mine && (goesOn ? <span /> : <Avatar name={name} size="sm" />)}
        <div className="chat-bubble">
          <div className={goesOn ? 'sr-only' : 'chat-meta'}>
            <span className="chat-author">{mine ? 'You' : name}</span>
            {sentAt && <span className="chat-time">{formatClock(sentAt)}</span>}
          </div>
          <div className="small">{text}</div>
        </div>
      </div>
    </>
  );
});

/** Your own message until the server has taken it, or the reason why it didn't. */
function Pending({ u, box, onEdit }: { u: Unsent; box: ChatBox; onEdit: () => void }) {
  return (
    <div className={`chat-msg mine ${u.refused ? 'refused' : 'pending'}`}>
      <div className="chat-bubble">
        <div className="chat-meta">
          <span className="chat-author">You</span>
          <span className="chat-time">{u.refused ? 'Not sent' : 'Checking…'}</span>
        </div>
        <div className="small">{u.text}</div>
        {u.refused && (
          <div className="chat-why">
            <span>{u.refused.why}</span>
            {u.refused.retry ? (
              <button type="button" className="text-link" onClick={() => box.retry(u)}>
                Try again
              </button>
            ) : (
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  box.edit(u);
                  onEdit();
                }}
              >
                Edit
              </button>
            )}
            <button type="button" className="text-link" onClick={() => box.remove(u)}>
              Remove
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatPanel({
  chat,
  state,
  box,
  user,
  requireLogin,
  compact = false,
}: {
  chat: ChatMessage[];
  state: ListState;
  box: ChatBox;
  user: User | null;
  requireLogin: () => void;
  compact?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const mineBelow = box.unsent.map((u) => u.key + (u.refused?.why ?? '')).join();

  /**
   * Open on the newest message, and stay there as more arrive, unless the fan has scrolled
   * up to read. On a computer the list scrolls; on a phone the whole page does, and the
   * newest message belongs just above the box you type in.
   */
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !stickRef.current) return;
    if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    else if (!compact) {
      const hidden = belowTheBox(el);
      if (hidden > 0) window.scrollBy({ top: hidden + 12, behavior: 'instant' });
    }
  }, [chat.length, mineBelow, compact]);
  // A turned tablet or a wider window gives the list another height: the newest message stays in view.
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !window.ResizeObserver) return;
    const seen = new ResizeObserver(() => {
      if (stickRef.current && el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (compact) return;
    const on = () => {
      const el = streamRef.current;
      if (el && el.scrollHeight <= el.clientHeight + 1) stickRef.current = belowTheBox(el) < 120;
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [compact]);

  const onScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  };

  const send = (message: string) => {
    if (!user) {
      requireLogin();
      return false;
    }
    stickRef.current = true; // you want to see what you say
    box.send(message);
    return true;
  };

  const days = chat.map((m) => dayLabel(m.createdAt));

  return (
    <section className={compact ? 'card compact chat-shell' : 'card chat-shell'} aria-label="Live fan chat">
      <div className="row-between">
        <h2 className="card-title">
          <IconChat size={16} />
          Fan chat
        </h2>
        {chat.length + Number(state.asked === 'here') > 0 && <span className="xs muted mono">{plural(chat.length, 'message')}</span>}
      </div>

      <div
        ref={streamRef}
        onScroll={onScroll}
        className={`chat-stream${compact ? ' compact' : ''}`}
        aria-live="polite"
        aria-label="Fan messages"
        tabIndex={0}
      >
        {chat.length + box.unsent.length === 0 && state.asked !== 'here' ? (
          <NotHere what="chat" state={state} />
        ) : chat.length + box.unsent.length === 0 ? (
          <EmptyState
            icon={<IconChat size={18} />}
            title="Start the match discussion"
            description="Messages are moderated in real time. Max 5 per 10 seconds."
          />
        ) : (
          <>
            {chat.map((m, i) => {
              // A new day gets a heading, so 6:01 AM under 10:33 AM reads as the next morning.
              const day = days[i],
                before = i > 0 ? days[i - 1] : 'Today',
                last = chat[i - 1];
              const goesOn =
                last?.userId === m.userId &&
                last.name === m.name &&
                day === before &&
                Date.parse(m.createdAt ?? '') - Date.parse(last.createdAt ?? '') < TOGETHER_MS;
              return (
                <Message
                  key={m.id}
                  name={m.name}
                  text={m.text}
                  sentAt={m.createdAt}
                  mine={user?.id === m.userId}
                  day={day !== before ? day : ''}
                  goesOn={goesOn}
                />
              );
            })}
            {box.unsent.map((u) => (
              <Pending key={u.key} u={u} box={box} onEdit={() => inputRef.current?.focus()} />
            ))}
          </>
        )}
      </div>

      <form
        className={`stack-xs${compact ? '' : ' chat-composer'}`}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (send(box.draft)) box.setDraft('');
        }}
      >
        <div className="reactions" role="group" aria-label="Quick reactions">
          {REACTIONS.map((r) => (
            <button key={r} type="button" className="reaction" onClick={() => send(r)}>
              {r}
            </button>
          ))}
        </div>
        <div className="input-row">
          <label htmlFor={compact ? 'chat-rail-input' : 'chat-input'} className="sr-only">
            Chat message
          </label>
          <input
            ref={inputRef}
            id={compact ? 'chat-rail-input' : 'chat-input'}
            value={box.draft}
            maxLength={280}
            onChange={(e) => box.setDraft(e.target.value)}
            placeholder={user ? 'Say something…' : 'Log in to join the chat'}
          />
          <button type="submit" className="btn sm" aria-disabled={(!!user && !box.draft.trim()) || undefined} aria-label="Send message">
            <IconSend size={14} />
            {!compact && <span>Send</span>}
          </button>
        </div>
        {user && (
          <div className="row-between xs muted">
            <span>Moderated · up to 5 messages in 10 seconds</span>
            <span className="mono">{box.draft.length}/280</span>
          </div>
        )}
      </form>
    </section>
  );
}
