import { IconActivity, IconChat, IconScorecard, IconShield, IconSparkles, IconTarget, IconTrophy } from '../ui/Icons';

/** The pages of a match, in the order the navigation shows them. */
export type NavTab = 'live' | 'scorecard' | 'predict' | 'leaderboard' | 'ask' | 'chat' | 'admin';

/** Where the navigation goes: real links, so a page can be opened in a new tab or its address copied. */
export type LinkTo = (page: NavTab | 'home') => string;

interface NavItem {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: (props: { size?: number }) => React.ReactNode;
}

export const PRIMARY_NAV: NavItem[] = [
  { id: 'live', label: 'Match centre', shortLabel: 'Live', icon: IconActivity },
  { id: 'scorecard', label: 'Scorecard', shortLabel: 'Scorecard', icon: IconScorecard },
  { id: 'predict', label: 'Predictions', shortLabel: 'Predict', icon: IconTarget },
  { id: 'leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', icon: IconTrophy },
  { id: 'ask', label: 'Ask AI', shortLabel: 'Ask AI', icon: IconSparkles },
  { id: 'chat', label: 'Fan chat', shortLabel: 'Chat', icon: IconChat },
];

export const ADMIN_NAV_ITEM: NavItem = { id: 'admin', label: 'Admin', shortLabel: 'Admin', icon: IconShield };
