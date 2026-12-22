import { useEffect, useRef, useState } from 'react';
import type { User } from '../../api';
import {
  IconActivity,
  IconChat,
  IconHome,
  IconLogout,
  IconScorecard,
  IconShield,
  IconSparkles,
  IconTarget,
  IconTrophy,
  IconUser,
} from '../ui/Icons';
import { Avatar } from '../ui/Primitives';

export type NavTab = 'live' | 'scorecard' | 'predict' | 'leaderboard' | 'ask' | 'chat' | 'admin';

export const PRIMARY_NAV: { id: NavTab; label: string; shortLabel: string; icon: (props: { size?: number }) => React.ReactNode }[] = [
  { id: 'live', label: 'Match Centre', shortLabel: 'Live', icon: IconActivity },
  { id: 'scorecard', label: 'Scorecard', shortLabel: 'Card', icon: IconScorecard },
  { id: 'predict', label: 'Predictions', shortLabel: 'Predict', icon: IconTarget },
  { id: 'leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', icon: IconTrophy },
  { id: 'ask', label: 'Ask AI', shortLabel: 'Ask AI', icon: IconSparkles },
  { id: 'chat', label: 'Fan Chat', shortLabel: 'Chat', icon: IconChat },
];

export const ADMIN_NAV_ITEM = {
  id: 'admin' as const,
  label: 'Admin',
  shortLabel: 'Admin',
  icon: IconShield,
};

/** One slip on a small icon shouldn't log anyone out in the middle of an over: it asks first. */
function LogoutButton({ onLogout }: { onLogout: () => void }) {
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null);
  const close = () => { setAsking(false); opener.current?.focus(); };
  useEffect(() => {
    if (!asking) return;
    box.current?.querySelector<HTMLElement>('button')?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !opener.current?.contains(e.target as Node)) setAsking(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [asking]);
  return (
    <span className="logout">
      <button ref={opener} type="button" className="logout-btn" onClick={() => setAsking((v) => !v)} aria-label="Log out" aria-expanded={asking} title="Log out"><IconLogout size={16} /></button>
      {asking && (
        <div ref={box} className="logout-ask" role="group" aria-label="Log out?" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
          <span className="small">Log out?</span>
          <button type="button" className="btn sm" onClick={onLogout}>Log out</button>
          <button type="button" className="btn ghost sm" onClick={close}>Stay</button>
        </div>
      )}
    </span>
  );
}

export function TopNav({
  activeTab,
  onSelectTab,
  onHome,
  user,
  onOpenAuth,
  onLogout,
  unreadChat,
}: {
  activeTab: NavTab | 'home';
  onSelectTab: (tab: NavTab) => void;
  onHome: () => void;
  user: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  unreadChat: number;
}) {
  const navItems = user?.role === 'admin' ? [...PRIMARY_NAV, ADMIN_NAV_ITEM] : PRIMARY_NAV;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button type="button" className="brand" onClick={onHome} aria-label="Krikbuzz Live home">
          <img src="/logo-64.png" alt="" width="144" height="32" className="brand-logo" />
        </button>

        <nav className="desktop-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={`nav-link${activeTab === 'home' ? ' active' : ''}`}
            aria-current={activeTab === 'home' ? 'page' : undefined}
            onClick={onHome}
          >
            <IconHome size={14} />
            <span>Home</span>
          </button>
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(item.id)}
              >
                {item.icon({ size: 14 })}
                <span>{item.label}</span>
                {item.id === 'chat' && unreadChat > 0 && activeTab !== 'chat' && (
                  <span className="count-badge" aria-label={`${unreadChat} unread messages`}>
                    {unreadChat > 9 ? '9+' : unreadChat}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="topbar-right">

          {user ? (
            <div className="user-chip">
              <Avatar name={user.name} me size="sm" />
              <span className="user-chip-name">
                {user.name}
                {user.role === 'admin' ? ' · Admin' : ''}
              </span>
              <LogoutButton onLogout={onLogout} />
            </div>
          ) : (
            <button type="button" className="btn sm" onClick={onOpenAuth}>
              <IconUser size={14} />
              <span>Log in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
