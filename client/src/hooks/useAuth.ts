import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LOGIN_EXPIRED, session, type User } from '../api';

const EXPIRED = 'Your login has expired. Please log in again.';

export function useAuth() {
  const [user, setUser] = useState<User | null>(session.token ? session.user : null);
  const [authOpen, setAuthOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const expired = useRef(false);

  // The server no longer accepts this login: say so, and ask for it again on the spot.
  useEffect(() => {
    const on = (e: Event) => {
      setUser(null); expired.current = true;
      if ((e as CustomEvent).detail?.quiet) return; // nobody clicked anything: no dialog out of the blue, it says so when they next open it
      setNotice(EXPIRED); setAuthOpen(true);
    };
    window.addEventListener(LOGIN_EXPIRED, on);
    return () => window.removeEventListener(LOGIN_EXPIRED, on);
  }, []);

  const loginSuccess = useCallback((u: User) => { expired.current = false; setUser(u); setAuthOpen(false); setNotice(''); }, []);
  const logout = useCallback(() => { expired.current = false; session.clear(); setUser(null); }, []);
  const openAuth = useCallback(() => { setNotice(expired.current ? EXPIRED : ''); setAuthOpen(true); }, []);
  const closeAuth = useCallback(() => { setAuthOpen(false); setNotice(''); }, []);
  return useMemo(() => ({ user, authOpen, notice, openAuth, closeAuth, loginSuccess, logout }), [user, authOpen, notice, openAuth, closeAuth, loginSuccess, logout]);
}
