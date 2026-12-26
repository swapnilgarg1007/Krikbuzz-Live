import { useEffect, useRef, useState } from 'react';
import type { User } from '../../api';
import { IconHome, IconLogout, IconTrophy, IconUser } from '../ui/Icons';
import { Avatar } from '../ui/Primitives';
import { ADMIN_NAV_ITEM, PRIMARY_NAV, type LinkTo, type NavTab } from './nav';

/** One slip on a small icon shouldn't log anyone out in the middle of an over: it asks first. */
function LogoutButton({ onLogout }: { onLogout: () => void }) {
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setAsking(false);
    opener.current?.focus();
  };
  useEffect(() => {
    if (!asking) return;
    box.current?.querySelector<HTMLElement>('button')?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !opener.current?.contains(e.target as Node)) setAsking(false);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [asking]);
  return (
    <span className="logout">
      <button
        ref={opener}
        type="button"
        className="logout-btn"
        onClick={() => setAsking((v) => !v)}
        aria-label="Log out"
        aria-expanded={asking}
        title="Log out"
      >
        <IconLogout size={16} />
      </button>
      {asking && (
        <div
          ref={box}
          className="logout-ask"
          role="group"
          aria-label="Log out?"
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <span className="small">Log out?</span>
          <button type="button" className="btn sm" onClick={onLogout}>
            Log out
          </button>
          <button type="button" className="btn ghost sm" onClick={close}>
            Stay
          </button>
        </div>
      )}
    </span>
  );
}

export function TopNav({
  activeTab,
  linkTo,
  user,
  onOpenAuth,
  onLogout,
  unreadChat,
}: {
  activeTab: NavTab | 'home' | 'ai';
  linkTo: LinkTo;
  user: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  unreadChat: number;
}) {
  const navItems = user?.role === 'admin' ? [...PRIMARY_NAV, ADMIN_NAV_ITEM] : PRIMARY_NAV;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a className="brand" href={linkTo('home')} aria-label="Krikbuzz Live home">
          <img src="/logo-64.png" alt="" width="144" height="32" className="brand-logo" />
        </a>

        <nav className="desktop-nav" aria-label="Primary navigation">
          <a
            className={`nav-link${activeTab === 'home' ? ' active' : ''}`}
            aria-current={activeTab === 'home' ? 'page' : undefined}
            href={linkTo('home')}
          >
            <IconHome size={14} />
            <span>Home</span>
          </a>
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <a
                key={item.id}
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
                href={linkTo(item.id)}
              >
                {item.icon({ size: 14 })}
                <span>{item.label}</span>
                {item.id === 'chat' && unreadChat > 0 && activeTab !== 'chat' && (
                  <span className="count-badge" aria-label={`${unreadChat} unread messages`}>
                    {unreadChat > 9 ? '9+' : unreadChat}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        <div className="topbar-right">
          {/* Phones: the bar at the bottom has no room for it */}
          <a
            className="board-btn"
            aria-label="Leaderboard"
            title="Leaderboard"
            aria-current={activeTab === 'leaderboard' ? 'page' : undefined}
            href={linkTo('leaderboard')}
          >
            <IconTrophy size={18} />
          </a>
          {user?.role === 'admin' && (
            <a
              className="board-btn"
              aria-label="Admin"
              title="Admin"
              aria-current={activeTab === 'admin' ? 'page' : undefined}
              href={linkTo('admin')}
            >
              <ADMIN_NAV_ITEM.icon size={18} />
            </a>
          )}
          {user ? (
            <div className="user-chip" title={user.name}>
              <Avatar name={user.name} me size="sm" />
              <span className="user-chip-name">
                {user.name}
                {user.role === 'admin' && user.name !== 'Admin' ? ' · Admin' : ''}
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
