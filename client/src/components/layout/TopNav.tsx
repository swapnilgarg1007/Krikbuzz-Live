import type { User } from '../../api';
import type { ConnStatus } from '../../useMatchSocket';
import {
  IconActivity,
  IconBrandMark,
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
import { Avatar, StatusPill } from '../ui/Primitives';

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

export function TopNav({
  activeTab,
  onSelectTab,
  onHome,
  user,
  onOpenAuth,
  onLogout,
  status,
  latencyMs,
  unreadChat,
}: {
  activeTab: NavTab | 'home';
  onSelectTab: (tab: NavTab) => void;
  onHome: () => void;
  user: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  status?: ConnStatus;
  latencyMs?: number | null;
  unreadChat: number;
}) {
  const navItems = user?.role === 'admin' ? [...PRIMARY_NAV, ADMIN_NAV_ITEM] : PRIMARY_NAV;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button type="button" className="brand" onClick={onHome} aria-label="Krikbuzz Live home">
          <span className="brand-mark" aria-hidden="true">
            <IconBrandMark size={18} />
          </span>
          <span>
            Krikbuzz <span className="brand-accent">Live</span>
          </span>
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
          {status && <StatusPill status={status} latencyMs={latencyMs} />}
          {user ? (
            <div className="user-chip">
              <Avatar name={user.name} me size="sm" />
              <span className="user-chip-name">
                {user.name}
                {user.role === 'admin' ? ' · Admin' : ''}
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={onLogout}
                aria-label="Log out"
                title="Log out"
                style={{ padding: '4px', display: 'inline-flex', color: 'var(--text-muted)' }}
              >
                <IconLogout size={14} />
              </button>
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
