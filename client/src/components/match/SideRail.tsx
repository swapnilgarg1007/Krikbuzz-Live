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
  showPredictions = true,
}: {
  matchId: string;
  state: any;
  user: User | null;
  board: any[];
  chat: any[];
  requireLogin: () => void;
  onNavigate: (tab: NavTab) => void;
  /** Off on the Predictions tab, which already has the full panel. */
  showPredictions?: boolean;
}) {
  const [railTab, setRailTab] = useState<'chat' | 'board'>('chat');

  return (
    <aside className="centre-rail" aria-label="Match companion panel">
      {showPredictions && (
        <PredictionsPanel matchId={matchId} state={state} user={user} requireLogin={requireLogin} compact />
      )}

      <button type="button" className="rail-link" onClick={() => onNavigate('ask')}>
        <span className="rail-link-title">
          <IconSparkles size={15} /> Ask the match
          <IconChevronRight size={15} />
        </span>
        <span className="xs muted">Scores, players and overs, answered only from this match&apos;s stored balls.</span>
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
