import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, session, type User } from '../../api';
import { IconAlert, IconClose, IconEye, IconEyeOff } from '../ui/Icons';

export function AuthDialog({
  onClose,
  onAuth,
}: {
  onClose: () => void;
  onAuth: (u: User) => void;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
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
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title" onClick={onClose}>
      <form className="dialog" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div>
            <h2 id="auth-dialog-title" style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem', fontWeight: 800 }}>
              {mode === 'login' ? 'Welcome back' : 'Join Krikbuzz Live'}
            </h2>
            <p className="xs muted mt-1">
              {mode === 'login'
                ? 'Sign in to predict overs, climb the leaderboard and chat live.'
                : 'Create your fan account in seconds.'}
            </p>
          </div>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close dialog">
            <IconClose size={18} />
          </button>
        </div>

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
            />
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
          Password
          <div className="input-wrap">
            <input
              type={showPw ? 'text' : 'password'}
              required
              minLength={6}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="At least 6 characters"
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
        </label>

        {err && (
          <div className="alert danger" role="alert">
            <IconAlert size={14} />
            <span>{err}</span>
          </div>
        )}

        <button type="submit" className="btn lg mt-1" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
        </button>

        <button
          type="button"
          className="link-btn"
          style={{ justifySelf: 'center', marginTop: 4 }}
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setErr(''); }}
        >
          {mode === 'login' ? 'New here? Create a fan account' : 'Already have an account? Log in'}
        </button>
      </form>
    </div>
  );
}
