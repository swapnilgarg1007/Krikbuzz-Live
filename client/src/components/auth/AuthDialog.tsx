import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, ApiError, session, type User } from '../../api';
import { easyToGuess } from '../../utils/password';
import { IconAlert, IconClose, IconEye, IconEyeOff } from '../ui/Icons';

export function AuthDialog({
  notice = '',
  join = false,
  onClose,
  onAuth,
}: {
  /** Why the dialog opened by itself, e.g. an expired login. */
  notice?: string;
  /** Start with the form for a new account. */
  join?: boolean;
  onClose: () => void;
  onAuth: (u: User) => void;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>(join ? 'signup' : 'login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);

  // showModal() makes the page behind inert and handles Escape. React has taken the dialog off the page by
  // the time this cleans up, so it can't return the focus itself: a keyboard user would start again at the top.
  useEffect(() => {
    const d = dialogRef.current!,
      opener = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus();
    };
  }, []);
  useEffect(() => {
    firstRef.current?.focus();
  }, [mode]);

  /** Tab goes round inside the dialog instead of out to the browser's own buttons. */
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const all = [...dialogRef.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
    const first = all[0],
      last = all[all.length - 1];
    if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      const body = mode === 'signup' ? form : { email: form.email, password: form.password };
      const r = await api<{ token: string; user: User }>(`/auth/${mode}`, { body });
      session.save(r.token, r.user);
      onAuth(r.user);
    } catch (e) {
      const a = e as ApiError;
      setErr(a.body?.details?.join(', ') || a.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="overlay"
      aria-labelledby="auth-dialog-title"
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <form className="dialog" onSubmit={submit}>
        <div className="row-between dialog-top">
          <div>
            <h2 id="auth-dialog-title">{mode === 'login' ? 'Welcome back' : 'Join Krikbuzz Live'}</h2>
            <p className="xs muted mt-1">
              {mode === 'login' ? 'Sign in to predict overs, climb the leaderboard and chat live.' : 'Create your fan account in seconds.'}
            </p>
          </div>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close dialog">
            <IconClose size={18} />
          </button>
        </div>

        {notice && !err && (
          <div className="alert warn" role="status">
            <IconAlert size={14} />
            <span>{notice}</span>
          </div>
        )}

        {mode === 'signup' && (
          <label className="field">
            Name
            <input
              ref={firstRef}
              required
              maxLength={50}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoComplete="name"
              placeholder="Your display name"
              aria-describedby="name-hint"
            />
            <span id="name-hint" className="xs muted">
              Other fans see it in chat and on the leaderboard.
            </span>
          </label>
        )}

        <label className="field">
          Email
          <input
            ref={mode === 'login' ? firstRef : undefined}
            type="email"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </label>

        <label className="field">
          <span id="password-name">Password</span>
          <div className="input-wrap">
            <input
              type={showPw ? 'text' : 'password'}
              required
              minLength={6}
              aria-labelledby="password-name" // the label also holds the button that shows it
              maxLength={mode === 'signup' ? 72 : undefined}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="At least 6 characters"
              aria-describedby={mode === 'signup' ? 'password-hint' : undefined}
            />
            <button
              type="button"
              className="input-eye"
              onClick={() => setShowPw((s) => !s)}
              aria-label={showPw ? 'Hide password' : 'Show password'}
            >
              {showPw ? <IconEyeOff size={16} /> : <IconEye size={16} />}
            </button>
          </div>
          {mode === 'signup' && (
            <span id="password-hint" className="xs muted" aria-live="polite">
              {form.password.length >= 6 && easyToGuess(form.password, form.name, form.email)
                ? 'This one is easy to guess. Add a word or two.'
                : 'It can’t be reset, so pick one you will remember. Longer is safer.'}
            </span>
          )}
        </label>

        {err && (
          <div className="alert danger" role="alert">
            <IconAlert size={14} />
            <span>{err}</span>
          </div>
        )}

        <button type="submit" className="btn lg mt-1" aria-disabled={busy || undefined}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
        </button>

        <button
          type="button"
          className="btn ghost lg"
          onClick={() => {
            setMode(mode === 'login' ? 'signup' : 'login');
            setErr('');
          }}
        >
          {mode === 'login' ? 'New here? Create a fan account' : 'Already have an account? Log in'}
        </button>
      </form>
    </dialog>
  );
}
