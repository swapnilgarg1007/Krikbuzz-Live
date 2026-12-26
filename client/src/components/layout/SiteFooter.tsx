import type { NavTab } from './nav';

/** Footer with real destinations only: app sections, the source and the API. */
export function SiteFooter({
  onOpen,
  onHome,
  hideOnMobile = false,
}: {
  onOpen: (tab: NavTab) => void;
  onHome: () => void;
  hideOnMobile?: boolean;
}) {
  return (
    <footer className={`site-footer${hideOnMobile ? ' hide-mobile' : ''}`}>
      <div>
        <h2>Krikbuzz Live</h2>
        <p style={{ margin: 0, lineHeight: 1.6 }}>
          A real-time cricket match centre. Follow every ball as it is bowled; if your connection drops, you catch up without missing one.
          The match is simulated, and its teams and players are invented.
        </p>
      </div>
      <div>
        <h2>Match centre</h2>
        <ul>
          <li>
            <button type="button" className="link" onClick={onHome}>
              Home
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('live')}>
              Live
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('scorecard')}>
              Scorecard
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('predict')}>
              Predictions
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('leaderboard')}>
              Leaderboard
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('ask')}>
              Ask the match
            </button>
          </li>
          <li>
            <button type="button" className="link" onClick={() => onOpen('chat')}>
              Fan chat
            </button>
          </li>
        </ul>
      </div>
      <div>
        <h2>Project</h2>
        <ul>
          <li>
            <a href="#/ai">How the AI is checked</a>
          </li>
          <li>
            <a href="https://github.com/swapnilgarg1007/Krikbuzz-Live" target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
          </li>
          <li>
            <a href="https://github.com/swapnilgarg1007/Krikbuzz-Live#api-contract" target="_blank" rel="noreferrer">
              API and live feed docs
            </a>
          </li>
          <li>
            <a href="/api/health" target="_blank" rel="noreferrer">
              API health
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
}
