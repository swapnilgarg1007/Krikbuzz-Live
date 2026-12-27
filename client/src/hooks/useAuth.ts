import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { endSession, LOGIN_EXPIRED, onOtherTab, session, type User } from '../api';

const EXPIRED = 'Your login has expired. Please log in again.';

export function useAuth() {
  const [user, setUser] = useState<User | null>(session.token ? session.user : null);
  const [authOpen, setAuthOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [join, setJoin] = useState(false); // the form for a new account, not the one for an old one
  const expired = useRef(false);

  // The server no longer accepts this login: say so, and ask for it again on the spot.
  useEffect(() => {
    const on = (e: Event) => {
      setUser(null);
      expired.current = true;
      if ((e as CustomEvent).detail?.quiet) return; // nobody clicked anything: no dialog out of the blue, it says so when they next open it
      setNotice(EXPIRED);
      setJoin(false);
      setAuthOpen(true);
    };
    window.addEventListener(LOGIN_EXPIRED, on);
    return () => window.removeEventListener(LOGIN_EXPIRED, on);
  }, []);

  useEffect(
    () =>
      onOtherTab(() => {
        const u = session.token ? session.user : null;
        setUser((was) => (was && u && was.id === u.id ? was : u));
        if (u) setAuthOpen(false);
      }),
    [],
  );

  const loginSuccess = useCallback((u: User) => {
    expired.current = false;
    setUser(u);
    setAuthOpen(false);
    setNotice('');
  }, []);
  const logout = useCallback(() => {
    expired.current = false;
    endSession();
    setUser(null);
  }, []);
  const openAuth = useCallback(() => {
    setNotice(expired.current ? EXPIRED : '');
    setJoin(false);
    setAuthOpen(true);
  }, []);
  /** Somebody wants to pick or to write. Who has never signed in here most likely has no account yet. */
  const askToJoin = useCallback(() => {
    setNotice(expired.current ? EXPIRED : '');
    setJoin(!expired.current && !session.known);
    setAuthOpen(true);
  }, []);
  const closeAuth = useCallback(() => {
    setAuthOpen(false);
    setNotice('');
  }, []);
  return useMemo(
    () => ({ user, authOpen, notice, join, openAuth, askToJoin, closeAuth, loginSuccess, logout }),
    [user, authOpen, notice, join, openAuth, askToJoin, closeAuth, loginSuccess, logout],
  );
}
