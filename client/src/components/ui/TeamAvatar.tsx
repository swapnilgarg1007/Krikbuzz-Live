import { teamColour, teamInitials } from '../../utils/cricket';

const SIZES = { sm: 28, md: 40, xl: 76 } as const;
const SHIELD = 'M20 2 36 7v13c0 9.6-6.6 15.4-16 18.4C10.6 35.4 4 29.6 4 20V7Z';

/**
 * Team badges, drawn for this app (the teams are invented): a shield in the team's colour with its initial and a
 * sign, M over the waves of the sea for Mumbai, C around a bolt for the Chargers. Any other team has its letters.
 * Decorative: the team's name always stands beside it.
 */
export function TeamAvatar({ name, size = 'md', className = '' }: { name: string; size?: keyof typeof SIZES; className?: string }) {
  const px = SIZES[size],
    colour = teamColour(name);
  const stroke = { fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg className={`team-avatar ${className}`} width={px} height={px} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <path d={SHIELD} fill={colour} />
      <path d={SHIELD} {...stroke} stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" transform="translate(2.4 2.3) scale(.88)" />
      {name === 'Mumbai Mavericks' ? (
        <>
          <path d="M12.5 21V10.500l7.5 7 7.5-7V21" {...stroke} stroke="#fff" strokeWidth="3.2" />
          <path
            d="M11 26.500c2.2-1.8 3.8-1.8 6 0s3.8 1.8 6 0 3.8-1.8 6 0M15 31c1.8-1.5 3.2-1.5 5 0s3.2 1.5 5 0"
            {...stroke}
            stroke="#fff"
            strokeWidth="2"
          />
        </>
      ) : name === 'Chennai Chargers' ? (
        <>
          <path d="M27.5 12.200a10 10 0 1 0 0 14.6" {...stroke} stroke="#10151c" strokeWidth="3.2" />
          <path d="m22.8 11.5-6.3 8.700h4.800l-2.2 7.3 6.9-9h-4.800Z" fill="#10151c" />
        </>
      ) : (
        <text x="20" y="24.5" textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff">
          {teamInitials(name)}
        </text>
      )}
    </svg>
  );
}
