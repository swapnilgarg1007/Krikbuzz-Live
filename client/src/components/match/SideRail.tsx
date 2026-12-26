import { useState } from 'react';
import type { User } from '../../api';
import type { MatchState } from '../../cricket';
import type { ChatBox } from '../../hooks/useChatBox';
import type { LiveMatch } from '../../hooks/useLiveMatch';
import type { Predictions } from '../../hooks/usePredictions';
import type { NavTab } from '../layout/nav';
import { IconChevronRight, IconSparkles } from '../ui/Icons';
import { PredictionsPanel } from '../predictions/PredictionsPanel';
import { LeaderboardPanel } from '../leaderboard/LeaderboardPanel';
import { ChatPanel } from '../chat/ChatPanel';

/** Desktop companion column. It never repeats what the open tab already shows. */
export function SideRail({
  tab,
  state,
  user,
  live,
  chatBox,
  predictions,
  requireLogin,
  onNavigate,
}: {
  tab: NavTab;
  state: MatchState;
  user: User | null;
  live: LiveMatch;
  chatBox: ChatBox;
  predictions: Predictions;
  requireLogin: () => void;
  onNavigate: (tab: NavTab) => void;
}) {
  const [picked, setPicked] = useState<'chat' | 'board'>('chat');
  const views = (
    [
      ['chat', 'Fan chat'],
      ['board', 'Leaderboard'],
    ] as const
  ).filter(([id]) => !(id === 'chat' && tab === 'chat') && !(id === 'board' && (tab === 'leaderboard' || tab === 'predict')));
  const view = views.find(([id]) => id === picked)?.[0] ?? views[0][0];

  return (
    <aside className="centre-rail" aria-label="Match companion panel">
      {tab !== 'predict' && <PredictionsPanel state={state} user={user} requireLogin={requireLogin} predictions={predictions} compact />}

      {tab !== 'ask' && tab !== 'live' && (
        <button type="button" className="rail-link" onClick={() => onNavigate('ask')}>
          <span className="rail-link-title">
            <IconSparkles size={15} /> Ask the match
            <IconChevronRight size={15} />
          </span>
          <span className="xs muted">Scores, players and overs, answered only from this match&apos;s stored balls.</span>
        </button>
      )}

      <div className="stack-xs">
        {views.length > 1 && (
          <div className="rail-tabs" role="group" aria-label="Companion view">
            {views.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                className={`tab${view === id ? ' active' : ''}`}
                onClick={() => setPicked(id)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {view === 'chat' ? (
          <ChatPanel chat={live.chat} state={live.chatState} box={chatBox} user={user} requireLogin={requireLogin} compact />
        ) : (
          <LeaderboardPanel board={live.board} state={live.boardState} user={user} compact />
        )}
      </div>
    </aside>
  );
}
