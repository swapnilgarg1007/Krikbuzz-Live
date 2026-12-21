import type { NavTab } from './TopNav';

/** Footer with real destinations only: app sections, the source and the API. */
export function SiteFooter({ onOpen, onHome, hideOnMobile = false }: { onOpen: (tab: NavTab) => void; onHome: () => void; hideOnMobile?: boolean }) {
  return (
    <footer className={`site-footer${hideOnMobile ? ' hide-mobile' : ''}`}>
      <div>
        <h4>Krikbuzz Live</h4>
        <p style={{ margin: 0, lineHeight: 1.6 }}>
          A real-time cricket match centre. Every ball reaches every fan in under a second, and a fan who
          drops off the network catches up without missing one.
        </p>
      </div>
      <div>
        <h4>Match centre</h4>
        <ul>
          <li><button type="button" className="link" onClick={onHome}>Home</button></li>
          <li><button type="button" className="link" onClick={() => onOpen('live')}>Live</button></li>
          <li><button type="button" className="link" onClick={() => onOpen('scorecard')}>Scorecard</button></li>
          <li><button type="button" className="link" onClick={() => onOpen('predict')}>Predictions</button></li>
          <li><button type="button" className="link" onClick={() => onOpen('leaderboard')}>Leaderboard</button></li>
          <li><button type="button" className="link" onClick={() => onOpen('ask')}>Ask the match</button></li>
        </ul>
      </div>
      <div>
        <h4>Project</h4>
        <ul>
          <li><a href="https://github.com/swapnilgarg1007/Krikbuzz-Live" target="_blank" rel="noreferrer">Source on GitHub</a></li>
          <li><a href="/api/health" target="_blank" rel="noreferrer">API health</a></li>
          <li className="mono">WebSocket /ws?matchId=demo&amp;since=&lt;seq&gt;</li>
        </ul>
      </div>
    </footer>
  );
}
