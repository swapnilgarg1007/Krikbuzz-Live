import { PRIMARY_NAV, type LinkTo, type NavTab } from './nav';
import { IconHome } from '../ui/Icons';

const BOTTOM_ITEMS: NavTab[] = ['live', 'scorecard', 'predict', 'ask', 'chat'];

export function MobileBottomNav({
  activeTab,
  linkTo,
  unreadChat,
}: {
  activeTab: NavTab | 'home' | 'ai';
  linkTo: LinkTo;
  unreadChat: number;
}) {
  const items = BOTTOM_ITEMS.map((id) => PRIMARY_NAV.find((n) => n.id === id)!);

  return (
    <nav className="bottom-nav" aria-label="Mobile navigation">
      <a
        className={`bottom-nav-btn${activeTab === 'home' ? ' active' : ''}`}
        aria-current={activeTab === 'home' ? 'page' : undefined}
        href={linkTo('home')}
      >
        <IconHome size={18} />
        <span>Home</span>
      </a>
      {items.map((item) => {
        const active = activeTab === item.id;
        return (
          <a
            key={item.id}
            className={`bottom-nav-btn${active ? ' active' : ''}`}
            aria-current={active ? 'page' : undefined}
            href={linkTo(item.id)}
          >
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              {item.icon({ size: 18 })}
              {item.id === 'chat' && unreadChat > 0 && activeTab !== 'chat' && (
                <span className="count-badge" style={{ position: 'absolute', top: -6, right: -10 }} aria-label={`${unreadChat} new`}>
                  {unreadChat > 9 ? '9+' : unreadChat}
                </span>
              )}
            </span>
            <span>{item.shortLabel}</span>
          </a>
        );
      })}
    </nav>
  );
}
