import type { SVGProps } from 'react';

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

const base = (size = 18, props: IconProps = {}) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...props,
});

export const IconBrandMark = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)} strokeWidth={2.2}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M6.2 8.2c3.5 1.8 8.1 1.8 11.6 0" strokeDasharray="2.5 2" />
    <path d="M6.2 15.8c3.5-1.8 8.1-1.8 11.6 0" strokeDasharray="2.5 2" />
  </svg>
);

export const IconActivity = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
);

export const IconScorecard = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <rect x="4" y="3" width="16" height="18" rx="2.5" />
    <line x1="8" y1="8" x2="16" y2="8" />
    <line x1="8" y1="12" x2="16" y2="12" />
    <line x1="8" y1="16" x2="13" y2="16" />
  </svg>
);

export const IconTarget = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
  </svg>
);

export const IconTrophy = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M6 4h12v5a6 6 0 0 1-12 0V4Z" />
    <path d="M6 6H3v2a3 3 0 0 0 3 3" />
    <path d="M18 6h3v2a3 3 0 0 1-3 3" />
    <line x1="12" y1="15" x2="12" y2="20" />
    <line x1="8" y1="20" x2="16" y2="20" />
  </svg>
);

export const IconSparkles = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="m12 3 1.9 5.3L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.7L12 3Z" />
    <path d="M19 17l.7 2.1L22 20l-2.3.7L19 23l-.7-2.3L16 20l2.3-.9L19 17Z" />
  </svg>
);

export const IconChat = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10Z" />
  </svg>
);

export const IconShield = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M12 3 4.5 6.5v5.3c0 4.8 3.2 8.2 7.5 9.2 4.3-1 7.5-4.4 7.5-9.2V6.5L12 3Z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const IconUser = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
  </svg>
);

export const IconLogout = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </svg>
);

export const IconBell = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
);

export const IconBellOff = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M18 8a6 6 0 0 0-9.3-5" />
    <path d="M6.3 6.3A6 6 0 0 0 6 8c0 7-3 7-3 9h14" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    <line x1="2" y1="2" x2="22" y2="22" />
  </svg>
);

export const IconSend = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <line x1="22" y1="2" x2="11" y2="13" />
    <polygon points="22 2 15 22 11 13 2 9 22 2" />
  </svg>
);

export const IconMic = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 10a7 7 0 0 0 14 0" />
    <line x1="12" y1="17" x2="12" y2="21" />
    <line x1="8.5" y1="21" x2="15.5" y2="21" />
  </svg>
);

export const IconLock = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <rect x="4" y="11" width="16" height="10" rx="2.5" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const IconCheck = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)} strokeWidth={2.4}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const IconAlert = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="12" r="9" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" strokeWidth={2.5} />
  </svg>
);

export const IconClose = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

export const IconEye = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M2.5 12S6.5 5.5 12 5.5 21.5 12 21.5 12 17.5 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconEyeOff = ({ size = 16, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M9.9 5.2A9.7 9.7 0 0 1 12 5c5.5 0 9.5 7 9.5 7a17 17 0 0 1-2.6 3.5" />
    <path d="M6.3 6.3A17.2 17.2 0 0 0 2.5 12s4 7 9.5 7a9.7 9.7 0 0 0 5.7-1.9" />
    <line x1="3" y1="3" x2="21" y2="21" />
  </svg>
);

export const IconRefresh = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M21 12a9 9 0 1 1-2.6-6.3" />
    <polyline points="21 3 21 9 15 9" />
  </svg>
);

export const IconArrowUp = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </svg>
);

export const IconZap = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

export const IconUsers = ({ size = 14, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);

export const IconWifiOff = ({ size = 14, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <line x1="2" y1="2" x2="22" y2="22" />
    <path d="M8.5 16.5a5 5 0 0 1 7 0" />
    <path d="M2 8.8a15 15 0 0 1 4.2-2.6" />
    <path d="M10.7 5.1A16 16 0 0 1 22 8.8" />
    <line x1="12" y1="20" x2="12.01" y2="20" strokeWidth={2.6} />
  </svg>
);

export const IconChevronRight = ({ size = 15, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

export const IconHome = ({ size = 18, ...p }: IconProps) => (
  <svg {...base(size, p)}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V20h14V9.5" />
    <path d="M10 20v-6h4v6" />
  </svg>
);
