import { TEAM_PAINT, teamColour, teamInitials } from '../../utils/cricket';

const SIZES = { sm: 28, md: 40, xl: 76 } as const;
/** The letter on the shirt, as a line, so it needs no font. */
const LETTER: Record<string, string> = {
  'Mumbai Mavericks': 'M16.8 37.2V31l3.2 3.3 3.2-3.3v6.2',
  'Chennai Chargers': 'M22.9 32.1a3.5 3.5 0 1 0 0 4.2',
};

/**
 * A team is a batter in its colours, drawn for this app (the teams are invented): helmet, shirt, and the bat over the
 * shoulder. Chennai holds it on the other side, so it isn't the colour alone that tells the two apart. The large one
 * has the grille and the letter, which would only be specks in a list. Decorative: the name always stands beside it.
 */
export function TeamAvatar({ name, size = 'md', className = '' }: { name: string; size?: keyof typeof SIZES; className?: string }) {
  const px = SIZES[size],
    shirt = teamColour(name),
    { ink, deep } = TEAM_PAINT[shirt],
    large = size === 'xl';
  return (
    <svg className={`team-avatar ${className}`} width={px} height={px} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <g transform={name === 'Chennai Chargers' ? 'matrix(-1 0 0 1 40 0)' : undefined}>
        <g transform="rotate(36 28 18)">
          <rect x="24.8" y=".2" width="6.4" height="17.6" rx="2.1" fill="#ebd7a8" />
          {large && <path d="M28 2.6v12.8" stroke="#c6a565" strokeLinecap="round" />}
          <rect x="26.7" y="17" width="2.6" height="10" rx="1.2" fill="#8896a6" />
        </g>
      </g>
      <path
        d="M4 37.5c0-7.2 3-11.3 8.6-12.9l3.7-1.1h7.4l3.7 1.1C33 26.2 36 30.3 36 37.5c0 1-.7 1.7-1.7 1.7H5.7c-1 0-1.7-.7-1.7-1.7Z"
        fill={shirt}
      />
      <path d="M16.7 19h6.6v5.6L20 28l-3.3-3.4Z" fill="#a9734a" />
      <path d="M14.3 12h11.4v5.3c0 3.4-2.5 5.9-5.7 5.9s-5.7-2.5-5.7-5.9Z" fill="#c98f62" />
      <path
        d="M12.3 17.2v-4C12.3 8.3 15.5 4.8 20 4.8s7.7 3.5 7.7 8.4v4c0 .7-.5 1.2-1.2 1.2h-.6c-.6 0-1-.4-1-1v-3.7h-9.8v3.7c0 .6-.4 1-1 1h-.6c-.7 0-1.2-.5-1.2-1.2Z"
        fill={shirt}
      />
      <path d="M11.9 11.5h16.2c.9 0 1.3 1 .7 1.7l-.9 1c-.3.3-.6.4-1 .400H13.1c-.4 0-.7-.1-1-.4l-.9-1c-.6-.7-.2-1.7.7-1.7Z" fill={deep} />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
        <path d="m15.7 23.9 4.3 5.1 4.3-5.1" stroke={ink} />
        {large && <path d="M20 4.9v6.4" stroke={deep} strokeWidth="1.1" />}
        {large && <path d="M13.9 17.3h12.2M14.3 20h11.4M17.6 15v7.5M22.4 15v7.5" stroke="#e4e9ee" strokeWidth=".9" />}
        {large && LETTER[name] && <path d={LETTER[name]} stroke={ink} />}
      </g>
      {large && !LETTER[name] && (
        <text x="20" y="37.3" textAnchor="middle" fontSize="8" fontWeight="800" fill={ink}>
          {teamInitials(name)}
        </text>
      )}
    </svg>
  );
}
