import { useState } from 'react';
import type { User } from '../../api';
import type { NavTab } from '../layout/TopNav';
import { IconChevronRight, IconSparkles } from '../ui/Icons';
import { PredictionsPanel } from '../predictions/PredictionsPanel';
import { LeaderboardPanel } from '../leaderboard/LeaderboardPanel';
import { ChatPanel } from '../chat/ChatPanel';

export function SideRail({
  matchId,
  state,
  user,
  board,
  chat,
  requireLogin,
  onNavigate,
}: {
  matchId: string;
  state: any;
  user: User | null;
  board: any[];
  chat: any[];
  requireLogin: () => void;
  onNavigate: (tab: NavTab) => void;
}) {
  const [railTab, setRailTab] = useState<'chat' | 'board'>('chat');

  return (
    <aside className="centre-rail" aria-label="Match companion panel">
      <PredictionsPanel
        matchId={matchId}
        state={state}
        user={user}
        requireLogin={requireLogin}
        compact
      />

      <button
        type="button"
        className="card compact"
        style={{
          cursor: 'pointer',
          textAlign: 'left',
          display: 'grid',
          gap: 6,
          borderColor: 'var(--accent-border)',
          background: 'linear-gradient(135deg, rgba(52, 120, 246, 0.14), var(--bg-card))',
        }}
        onClick={() => onNavigate('ask')}
      >
        <div className="row-between">
          <span className="row-center small fw-700" style={{ color: 'var(--accent-text)' }}>
            <IconSparkles size={15} /> Ask the Match AI
          </span>
          <IconChevronRight size={15} style={{ color: 'var(--accent-text)' }} />
        </div>
        <span className="xs muted">
          Instant grounded stats, player figures, and innings summaries from stored balls.
        </span>
      </button>

      <div className="stack-xs">
        <div className="rail-tabs" role="tablist" aria-label="Companion view">
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'chat'}
            className={`tab${railTab === 'chat' ? ' active' : ''}`}
            onClick={() => setRailTab('chat')}
          >
            Fan Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'board'}
            className={`tab${railTab === 'board' ? ' active' : ''}`}
            onClick={() => setRailTab('board')}
          >
            Leaderboard
          </button>
        </div>
        {railTab === 'chat' ? (
          <ChatPanel
            matchId={matchId}
            chat={chat}
            user={user}
            requireLogin={requireLogin}
            compact
          />
        ) : (
          <LeaderboardPanel board={board} user={user} compact />
        )}
      </div>
    </aside>
  );
}
