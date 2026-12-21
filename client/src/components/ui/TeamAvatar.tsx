import { teamColour } from '../../utils/cricket';

const SIZES = { sm: 28, md: 40, lg: 52 } as const;

/** Mix a #rrggbb colour toward black (amount < 0) or white (amount > 0). */
function shade(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount),
  );
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Team identity: a neutral head-and-shoulders silhouette wearing the team's
 * jersey colour (from teamColour). It is an identity mark, not a portrait of
 * any real player. Decorative: the team name is always written next to it.
 */
export function TeamAvatar({
  name,
  size = 'md',
  className = '',
}: {
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const px = SIZES[size];
  const jersey = teamColour(name);
  const dark = shade(jersey, -0.38);
  const light = shade(jersey, 0.28);
  return (
    <svg
      className={`team-avatar ${className}`}
      width={px}
      height={px}
      viewBox="0 0 40 40"
      aria-hidden="true"
      focusable="false"
    >
      {/* neck */}
      <rect x="17.2" y="18" width="5.6" height="8" rx="2.4" fill="#7E8996" />
      {/* jersey: shoulders and chest, with a V collar */}
      <path d="M3 40c0-8.6 5-13.6 12.2-15.2L20 29.4l4.8-4.6C32 26.4 37 31.4 37 40Z" fill={jersey} />
      {/* lower shading for depth */}
      <path d="M3 40c0-3 .6-5.6 1.8-7.8C10 35 30 35 35.2 32.2 36.4 34.4 37 37 37 40Z" fill={dark} opacity="0.45" />
      {/* collar trim and shoulder seams */}
      <path d="M15.2 24.8 20 29.4l4.8-4.6" fill="none" stroke={dark} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M9.2 28.4c1.2 2.4 1.6 6 1.6 11.6M30.8 28.4c-1.2 2.4-1.6 6-1.6 11.6" fill="none" stroke={light} strokeWidth="1" opacity="0.55" />
      {/* head */}
      <circle cx="20" cy="13" r="7.4" fill="#A3ADB9" />
      <path d="M12.8 11.6a7.4 7.4 0 0 1 14.4 0c-2.6-1.6-11.8-1.6-14.4 0Z" fill="#6F7A87" />
    </svg>
  );
}
