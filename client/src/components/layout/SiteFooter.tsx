import { PRIMARY_NAV, type LinkTo } from './nav';

const REPO = 'https://github.com/swapnilgarg1007/Krikbuzz-Live';
const PROJECT = [
  ['Source on GitHub', REPO],
  ['API and live feed docs', `${REPO}#api-contract`],
  ['API health', '/api/health'],
];

/** Footer with real destinations only: the pages, the source and the API. */
export function SiteFooter({ linkTo, hideOnMobile = false }: { linkTo: LinkTo; hideOnMobile?: boolean }) {
  return (
    <footer className={`site-footer${hideOnMobile ? ' hide-mobile' : ''}`}>
      <div>
        <h2>Krikbuzz Live</h2>
        <p>
          A real-time cricket match centre. Follow every ball as it is bowled; if your connection drops, you catch up without missing one.
          The match is simulated, and its teams and players are invented.
        </p>
      </div>
      <nav aria-labelledby="footer-pages">
        <h2 id="footer-pages">Pages</h2>
        <ul>
          <li>
            <a href={linkTo('home')}>Home</a>
          </li>
          {PRIMARY_NAV.map((item) => (
            <li key={item.id}>
              <a href={linkTo(item.id)}>{item.id === 'ask' ? 'Ask the match' : item.label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <div>
        <h2>Project</h2>
        <ul>
          <li>
            <a href="#/ai">How the AI is checked</a>
          </li>
          {PROJECT.map(([label, href]) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noreferrer">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
