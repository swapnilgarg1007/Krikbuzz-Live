import { useEffect, useState } from 'react';
import { pushSupported, pushNeedsHomeScreen, isPushOn, enablePush, disablePush, renewPush, PushError } from '../../push';
import type { Ball } from '../../cricket';
import type { ListState } from '../../hooks/useList';
import type { ConnStatus } from '../../useMatchSocket';
import { ballLabel, ballOutcomeText, ballVariant, sideVars, teamInitials, type Outcome } from '../../utils/cricket';
import { TeamAvatar } from './TeamAvatar';
import { IconAlert, IconBell, IconBellOff, IconRefresh, IconWifiOff } from './Icons';

export function BallChip({
  ball,
  size = 'md',
  latest = false,
}: {
  ball: Outcome & Pick<Ball, 'battingTeam'>;
  size?: 'sm' | 'md';
  latest?: boolean;
}) {
  const variant = ballVariant(ball);
  const label = ballLabel(ball);
  return (
    <span
      className={`ball-chip ${variant}${size === 'sm' ? ' sm' : ''}${latest ? ' latest' : ''}`}
      style={variant === 'four' || variant === 'six' ? sideVars(ball.battingTeam) : undefined}
      aria-label={ballOutcomeText(ball)}
      title={ballOutcomeText(ball)}
    >
      {label}
    </span>
  );
}

/** Team identity used everywhere a team appears: its badge. */
export function TeamCrest({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'xl' }) {
  return <TeamAvatar name={name} size={size} />;
}

export function Avatar({ name, me = false, size = 'md' }: { name: string; me?: boolean; size?: 'sm' | 'md' }) {
  return (
    <span className={`avatar${me ? ' me' : ''}${size === 'sm' ? ' sm' : ''}`} aria-hidden="true">
      {teamInitials(name || 'F')}
    </span>
  );
}

const STATUS_META: Record<ConnStatus, { label: string; tone: 'live' | 'warn'; title?: string }> = {
  connecting: { label: 'Connecting', tone: 'warn' },
  live: { label: 'Live', tone: 'live' },
  polling: { label: 'Live', tone: 'live', title: 'Updating once a second while the live connection is being restored' },
  'catching-up': { label: 'Catching up', tone: 'warn' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  offline: { label: 'Offline · saved score', tone: 'warn' },
  paused: { label: 'Paused · tap to resume', tone: 'warn', title: 'Updates pause while nobody is using this page' },
};

/** Seconds since `at`, re-rendered every second while shown. */
function useAgo(at: number | undefined, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return at ? Math.max(0, Math.round((now - at) / 1000)) : null;
}

const fmtAgo = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export function StatusPill({
  status,
  finished = false,
  lastUpdateAt,
  onRetry,
}: {
  status: ConnStatus;
  /** The match is over: connected, but nothing is live. */
  finished?: boolean;
  lastUpdateAt?: number;
  onRetry?: () => void;
}) {
  const known = STATUS_META[status];
  const meta = finished && known.tone === 'live' ? { label: 'Finished', tone: 'warn', title: undefined } : known;
  const stale = status === 'offline' || status === 'reconnecting';
  const ago = useAgo(lastUpdateAt, stale);
  return (
    <span className="status-wrap">
      <span className={`pill ${meta.tone}${status === 'connecting' ? ' connecting' : ''}`} role="status" title={meta.title}>
        {status === 'offline' ? <IconWifiOff size={12} /> : meta.label !== 'Finished' && <span className="pulse-dot" aria-hidden="true" />}
        <span>{meta.label}</span>
      </span>
      {status === 'polling' && (
        <span className="status-note" title={meta.title}>
          1 s updates
        </span>
      )}
      {stale && ago !== null && ago >= 5 && <span className="status-ago">Last update {fmtAgo(ago)} ago</span>}
      {stale && onRetry && (
        <button type="button" className="text-link status-retry" onClick={onRetry}>
          Retry
        </button>
      )}
    </span>
  );
}

export function EmptyState({ icon, title, description }: { icon?: React.ReactNode; title: string; description?: string }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="secondary fw-600">{title}</div>
      {description && <div className="xs muted">{description}</div>}
    </div>
  );
}

/** In the place of a list that isn't here. It doesn't say "nobody yet": before the list has come that would be a guess. */
export function NotHere({ what, state }: { what: string; state: ListState }) {
  return state.asked === 'failed' ? (
    <div className="empty-state" role="status">
      <div className="empty-icon">
        <IconAlert size={18} />
      </div>
      <div className="secondary fw-600">The {what} didn&apos;t load</div>
      <div className="xs muted">This page keeps trying by itself.</div>
      <button type="button" className="text-link" onClick={state.retry}>
        Try again
      </button>
    </div>
  ) : (
    <div className="skel-rows" role="status" aria-label={`Loading the ${what}`}>
      <div className="skel" />
      <div className="skel" />
      <div className="skel" />
    </div>
  );
}

export function Skeleton({ board }: { /** Which scoreboard it stands for. */ board: 'home' | 'live' | 'small' }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 6_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <>
      <div className="skel-stack" aria-busy="true" aria-label="Loading match">
        <div className={`hero-skel ${board}`} />
        {board !== 'home' && [1, 2, 3].map((n) => <div key={n} className="skel" />)}
      </div>
      <p className="small muted mt-3" role="status">
        {slow && 'Still loading. The server or your connection is slow; this page keeps trying by itself.'}
      </p>
    </>
  );
}

export function ErrorState({ msg, retry }: { msg: string; retry: () => void }) {
  return (
    <div className="card" role="alert">
      <div className="row-center danger">
        <IconAlert size={18} />
        <h2 className="card-title">Unable to load match data</h2>
      </div>
      <p className="muted small mt-2">{msg}</p>
      <p className="xs muted mt-1">This page keeps trying by itself.</p>
      <button type="button" className="btn secondary sm mt-3" onClick={retry}>
        <IconRefresh size={14} />
        Try again
      </button>
    </div>
  );
}

export function PushToggle({ matchId, cycle }: { matchId: string; /** Which match of the endless demo it is. */ cycle: number }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [slow, setSlow] = useState(false); // the browser registers with its push service, which can take a while the first time
  useEffect(() => {
    isPushOn()
      .then(setOn)
      .catch(() => {});
  }, []);
  // When the page opens, and at every new match while it stays open.
  useEffect(() => {
    renewPush(matchId).catch(() => {});
  }, [matchId, cycle]);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(''), 10_000);
    return () => clearTimeout(t);
  }, [msg]);
  const needsHomeScreen = pushNeedsHomeScreen();
  if (!pushSupported() && !needsHomeScreen) return null;
  const toggle = async () => {
    if (busy) return;
    if (needsHomeScreen) {
      setMsg('On an iPhone or iPad, alerts work from the Home Screen: tap Share, then Add to Home Screen, and open it there.');
      return;
    }
    setBusy(true);
    setMsg('');
    const wait = setTimeout(() => setSlow(true), 1000);
    try {
      if (on) {
        await disablePush();
        setOn(false);
        setMsg('Wicket alerts turned off.');
      } else {
        const shown = await enablePush(matchId);
        setOn(true);
        setMsg(
          shown
            ? "Wicket alerts are on, and a first one was just sent. Can't see it? Check your device's notification settings."
            : 'Alerts are on, but Windows is hiding them. Allow this browser in Windows Settings > System > Notifications.',
        );
      }
    } catch (e) {
      setOn(false);
      setMsg(e instanceof PushError ? e.message : `Couldn't turn on alerts: ${(e as Error).message}`);
    } finally {
      clearTimeout(wait);
      setSlow(false);
      setBusy(false);
    }
  };
  const said = slow ? (on ? 'Turning off wicket alerts…' : 'Turning on wicket alerts…') : msg;
  return (
    <span className="bell-wrap">
      <button
        type="button"
        className={`bell-btn${on ? ' on' : ''}`}
        onClick={toggle}
        aria-disabled={busy || undefined}
        aria-pressed={on}
        aria-label={busy ? 'Working…' : on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
        title={on ? 'Wicket alerts are on for this match and the next' : 'Get wicket alerts for this match and the next'}
      >
        {on ? <IconBell size={14} /> : <IconBellOff size={14} />}
        <span>{busy ? 'Working…' : on ? 'Alerts on' : 'Alerts'}</span>
      </button>
      {said && (
        <span className="bell-msg" role="status">
          {said}
        </span>
      )}
    </span>
  );
}
