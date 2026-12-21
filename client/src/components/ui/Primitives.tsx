import { useEffect, useState } from 'react';
import { pushSupported, isPushOn, enablePush, disablePush } from '../../push';
import type { ConnStatus } from '../../useMatchSocket';
import { ballLabel, ballOutcomeText, ballVariant, teamInitials } from '../../utils/cricket';
import { IconAlert, IconBell, IconBellOff, IconRefresh, IconWifiOff } from './Icons';

export function BallChip({
  ball,
  size = 'md',
  latest = false,
}: {
  ball: any;
  size?: 'sm' | 'md';
  latest?: boolean;
}) {
  const variant = ballVariant(ball);
  const label = ballLabel(ball);
  return (
    <span
      className={`ball-chip ${variant}${size === 'sm' ? ' sm' : ''}${latest ? ' latest' : ''}`}
      aria-label={ballOutcomeText(ball)}
      title={ballOutcomeText(ball)}
    >
      {label}
    </span>
  );
}

export function TeamCrest({
  name,
  batting = false,
  size = 'md',
}: {
  name: string;
  batting?: boolean;
  size?: 'sm' | 'md';
}) {
  return (
    <span
      className={`team-crest${batting ? ' batting' : ''}${size === 'sm' ? ' sm' : ''}`}
      aria-hidden="true"
    >
      {teamInitials(name)}
    </span>
  );
}

export function Avatar({
  name,
  me = false,
  size = 'md',
}: {
  name: string;
  me?: boolean;
  size?: 'sm' | 'md';
}) {
  return (
    <span className={`avatar${me ? ' me' : ''}${size === 'sm' ? ' sm' : ''}`} aria-hidden="true">
      {teamInitials(name || 'F')}
    </span>
  );
}

const STATUS_META: Record<ConnStatus, { label: string; tone: 'live' | 'warn' | 'ok' }> = {
  connecting: { label: 'Connecting', tone: 'warn' },
  live: { label: 'Live', tone: 'live' },
  'catching-up': { label: 'Catching up', tone: 'warn' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  offline: { label: 'Offline', tone: 'warn' },
};

export function StatusPill({ status, latencyMs }: { status: ConnStatus; latencyMs?: number | null }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`pill ${meta.tone}`}
      title={latencyMs != null && status === 'live' ? `WebSocket RTT ${latencyMs} ms` : meta.label}
    >
      {status === 'offline' ? (
        <IconWifiOff size={12} />
      ) : (
        <span className="pulse-dot" aria-hidden="true" />
      )}
      <span>{meta.label}</span>
      {status === 'live' && latencyMs != null && (
        <span className="mono" style={{ opacity: 0.8, fontWeight: 600 }}>{latencyMs}ms</span>
      )}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="secondary fw-600">{title}</div>
      {description && <div className="xs muted">{description}</div>}
    </div>
  );
}

export function Skeleton() {
  return (
    <div className="skel-stack" aria-busy="true" aria-label="Loading match">
      <div className="skel hero-skel" />
      <div className="skel" />
      <div className="skel" />
      <div className="skel" />
    </div>
  );
}

export function ErrorState({ msg, retry }: { msg: string; retry: () => void }) {
  return (
    <div className="card" role="alert">
      <div className="row-center" style={{ color: 'var(--danger)' }}>
        <IconAlert size={18} />
        <h3 className="card-title">Unable to load match data</h3>
      </div>
      <p className="muted small mt-2">{msg}</p>
      <button type="button" className="btn secondary sm mt-3" onClick={retry}>
        <IconRefresh size={14} />
        Try again
      </button>
    </div>
  );
}

export function PushToggle({ matchId }: { matchId: string }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { isPushOn().then(setOn).catch(() => {}); }, []);
  if (!pushSupported()) return null;
  const toggle = async () => {
    setBusy(true);
    try {
      if (on) { await disablePush(); setOn(false); }
      else { setOn(await enablePush(matchId)); }
    } finally { setBusy(false); }
  };
  return (
    <button
      type="button"
      className={`bell-btn${on ? ' on' : ''}`}
      onClick={toggle}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
      title={on ? 'Wicket alerts enabled' : 'Get wicket alerts'}
    >
      {on ? <IconBell size={14} /> : <IconBellOff size={14} />}
      <span>{on ? 'Alerts on' : 'Alerts'}</span>
    </button>
  );
}
