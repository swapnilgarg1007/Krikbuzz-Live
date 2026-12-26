import type { ConnStatus } from '../../useMatchSocket';

/** ?debug=1: how long live balls take from the server to this page, with the two clocks' difference taken out. */
export function DebugPanel({
  status,
  roundTripMs,
  clockAheadMs,
  delays,
}: {
  status: ConnStatus;
  roundTripMs: number | null;
  clockAheadMs: number;
  delays: number[];
}) {
  const sorted = [...delays].sort((a, b) => a - b);
  return (
    <aside className="debug-panel" aria-label="Delivery times">
      <strong>Ball delivery</strong>
      {delays.length > 0 ? (
        <span>
          last {delays[delays.length - 1]} ms · 95% within {sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]} ms ·{' '}
          {delays.length} balls
        </span>
      ) : (
        <span>waiting for a live ball…</span>
      )}
      <span>
        connection: {status}
        {roundTripMs !== null ? ` · round trip ${roundTripMs} ms` : ''}
      </span>
      <span className="muted">
        This device&apos;s clock is {(Math.abs(clockAheadMs) / 1000).toFixed(1)} s {clockAheadMs >= 0 ? 'ahead of' : 'behind'} the
        server&apos;s (corrected for).
      </span>
    </aside>
  );
}
