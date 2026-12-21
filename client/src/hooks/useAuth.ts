import { useCallback, useState } from 'react';
import { session, type User } from '../api';

export function useAuth() {
  const [user, setUser] = useState<User | null>(session.user);
  const [authOpen, setAuthOpen] = useState(false);

  const loginSuccess = useCallback((u: User) => {
    setUser(u);
    setAuthOpen(false);
  }, []);

  const logout = useCallback(() => {
    session.clear();
    setUser(null);
  }, []);

  return {
    user,
    authOpen,
    openAuth: () => setAuthOpen(true),
    closeAuth: () => setAuthOpen(false),
    loginSuccess,
    logout,
  };
}
