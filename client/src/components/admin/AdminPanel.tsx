import { useEffect, useState } from 'react';
import { api } from '../../api';
import { IconAlert, IconCheck, IconRefresh, IconShield, IconZap } from '../ui/Icons';

const WHY: Record<string, string> = {
  notWatched: 'nobody watching',
  policy: 'saving budget',
  rateLimited: 'rate limited',
  perMinuteCap: 'per-minute cap',
  busy: 'too many at once',
  llmFailed: 'AI did not answer',
  rejected: 'broke a rule each time',
};

/** What GET /api/admin/stats says. */
interface Stats {
  connections: number;
  replay: { fromMemory: number; fromDb: number };
  simulatorLeader: boolean;
  traffic: { sent: number; allowance: number; share: number } | null;
  commentary: { ai: number; template: Record<string, number>; rejectedLines: { result: string; line: string; why: string }[] };
  llm: {
    name: string;
    model: string;
    used: number;
    budget: number;
    failed: number;
    throttled: number;
    paused: Record<'background' | 'user' | 'moderation', boolean>;
    lastError: { at: number; what: string } | null;
  }[];
}

export function AdminPanel({ matchId, onMatchCreated }: { matchId: string; onMatchCreated: (id: string) => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStats = () =>
    api<Stats>('/admin/stats')
      .then(setStats)
      .catch(() => {});
  // Live, as it says: the numbers are read again every few seconds while the page is looked at.
  useEffect(() => {
    loadStats();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') loadStats();
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const run = async (fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      setMsg({ ok: true, text });
      loadStats();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message || 'Action failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-md">
      <section className="card" aria-label="Simulator controls">
        <div className="card-head">
          <h2 className="card-title">
            <IconShield size={17} />
            Simulator · {matchId === 'demo' ? 'live match' : 'test match'}
          </h2>
          <span className="pill blue">Admin only</span>
        </div>
        <p className="xs muted">
          Trigger deliveries immediately via POST /api/matches/{matchId}/simulate. The demo match also auto-bowls continuously.
        </p>
        <div className="row-wrap mt-3">
          <button
            type="button"
            className="btn"
            aria-disabled={busy || undefined}
            onClick={() =>
              run(async () => {
                const r = await api(`/matches/${encodeURIComponent(matchId)}/simulate`, { body: { count: 1 } });
                return `Bowled ${r.balls.length} delivery.`;
              })
            }
          >
            <IconZap size={15} /> Bowl 1 ball
          </button>
          <button
            type="button"
            className="btn secondary"
            aria-disabled={busy || undefined}
            onClick={() =>
              run(async () => {
                const r = await api(`/matches/${encodeURIComponent(matchId)}/simulate`, { body: { count: 6 } });
                return `Bowled ${r.balls.length} deliveries.`;
              })
            }
          >
            Bowl 1 over (6)
          </button>
          <button
            type="button"
            className="btn ghost"
            aria-disabled={busy || undefined}
            onClick={() =>
              run(async () => {
                const r = await api('/matches', { body: { overs: 2 } });
                onMatchCreated(r.match.id);
                return `Created 2-over test match ${r.match.id}.`;
              })
            }
          >
            Create 2-over test match
          </button>
        </div>
        {msg && (
          <div className={`alert ${msg.ok ? 'ok' : 'danger'} mt-3`} role="status">
            {msg.ok ? <IconCheck size={14} /> : <IconAlert size={14} />}
            <span>{msg.text}</span>
          </div>
        )}
      </section>

      <section className="card" aria-label="System telemetry">
        <div className="card-head">
          <h2 className="card-title">The server now</h2>
          <button type="button" className="btn ghost sm" onClick={loadStats}>
            <IconRefresh size={13} /> Refresh
          </button>
        </div>
        {stats ? (
          <div className="stack-md">
            <div className="stats-grid">
              <div className="stat-tile">
                <span className="stat-value">{stats.connections}</span>
                <span className="xs muted">Live connections</span>
              </div>
              <div className="stat-tile">
                <span className="stat-value">{stats.replay.fromMemory}</span>
                <span className="xs muted">Catch-ups from memory</span>
              </div>
              <div className="stat-tile">
                <span className="stat-value">{stats.replay.fromDb}</span>
                <span className="xs muted">Catch-ups from the database</span>
              </div>
              <div className="stat-tile">
                <span className={`stat-value ${stats.simulatorLeader ? 'accent' : 'muted'}`}>{stats.simulatorLeader ? 'Yes' : 'No'}</span>
                <span className="xs muted">Bowls the live match</span>
              </div>
            </div>

            {stats.traffic && (
              <div className="stack-xs">
                <span className="card-kicker">Data sent this month</span>
                <p className="small secondary">
                  {(stats.traffic.sent / 1e9).toFixed(2)} of {(stats.traffic.allowance / 1e9).toFixed(1)} GB
                  {stats.traffic.share < 1
                    ? ` · ahead of an even pace, so each address gets ${Math.round(stats.traffic.share * 100)}% of its usual share`
                    : ' · on pace for the month'}
                </p>
              </div>
            )}

            {stats.commentary && (
              <div className="stack-xs">
                <span className="card-kicker">Commentary since start</span>
                <p className="small secondary">
                  {stats.commentary.ai} lines by AI, {Object.values(stats.commentary.template).reduce((a, b) => a + b, 0)} written in
                  advance
                  {Object.entries(stats.commentary.template)
                    .filter(([, n]) => n > 0)
                    .map(([why, n]) => ` · ${WHY[why] ?? why}: ${n}`)}
                </p>
                {stats.commentary.rejectedLines.length > 0 && (
                  <details>
                    <summary className="small">AI lines turned down</summary>
                    <ul className="summary-highlights">
                      {stats.commentary.rejectedLines.map((r, i) => (
                        <li key={i}>
                          &ldquo;{r.line}&rdquo; ({r.result}): {r.why}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}

            {stats.llm.length > 0 && (
              <div className="stack-xs">
                <span className="card-kicker">AI calls today</span>
                {stats.llm.map((p) => {
                  const pct = Math.min(100, Math.round((p.used / Math.max(1, p.budget)) * 100));
                  return (
                    <div key={p.name} className="budget-row">
                      <div className="row-between">
                        <span className="small fw-600">
                          {p.name} <span className="xs muted">({p.model})</span>
                        </span>
                        <span className="mono xs">
                          {p.used} / {p.budget}
                        </span>
                      </div>
                      <div className="track">
                        <div className={`track-fill${pct > 80 ? ' danger' : ''}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="xs muted">
                        {p.failed} failed · {p.throttled} rate limited
                        {p.paused.background && ' · commentary paused'}
                        {p.paused.user && ' · Ask paused'}
                        {p.paused.moderation && ' · chat checks paused'}
                      </span>
                      {p.lastError && (
                        <span className="xs danger">
                          Last error {new Date(p.lastError.at).toLocaleTimeString()}: {p.lastError.what}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="skel" />
        )}
      </section>
    </div>
  );
}
