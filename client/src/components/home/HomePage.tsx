import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { useMatchSocketMeta } from '../../useMatchSocket';
import { teamShortCode } from '../../utils/cricket';
import type { NavTab } from '../layout/TopNav';
import { BallChip, ErrorState, Skeleton, StatusPill, TeamCrest } from '../ui/Primitives';
import { IconChevronRight, IconSparkles, IconTarget, IconTrophy, IconZap } from '../ui/Icons';

const QUESTIONS = ['Who is the top scorer?', 'What happened in the last over?', 'How many runs are needed to win?'];

/**
 * Home: the featured live match plus what is happening in it. Every number
 * here comes from the API (state, balls, leaderboard); nothing is invented,
 * so there are no fixtures or results the backend doesn't have.
 */
export function HomePage({
  onOpen,
  onAsk,
}: {
  onOpen: (tab?: NavTab) => void;
  onAsk: (question: string) => void;
}) {
  const matchId = 'demo';
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const [balls, setBalls] = useState<any[]>([]);
  const [board, setBoard] = useState<any[]>([]);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const d = await api(`/matches/${matchId}`);
      setData(d);
      setErr('');
      const r = await api(`/matches/${matchId}/balls?since=${Math.max(0, d.state.lastSeq - 24)}`).catch(() => ({ balls: [] }));
      setBalls((r.balls ?? []).filter((b: any) => b.cycle === d.state.cycle));
    } catch (e: any) {
      setErr(e?.message ?? 'Network error.');
    }
  }, []);

  useEffect(() => {
    load();
    api(`/matches/${matchId}/leaderboard`).then((r) => setBoard(r.leaderboard ?? [])).catch(() => {});
    return () => clearTimeout(timer.current);
  }, [load]);

  const onMessage = useCallback((m: any) => {
    if (m.type === 'ball' || m.type === 'commentary' || m.type === 'new_match') {
      clearTimeout(timer.current);
      timer.current = window.setTimeout(load, 250);
    }
    if (m.type === 'leaderboard') setBoard(m.leaderboard ?? []);
  }, [load]);
  const { status, latencyMs } = useMatchSocketMeta(matchId, data ? data.state.lastSeq : null, onMessage);

  const s = data?.state;
  const cur = s?.innings?.[s.innings.length - 1];

  const recent = useMemo(
    () => (cur ? balls.filter((b) => b.innings === cur.innings).sort((a, b) => a.seq - b.seq).slice(-6) : []),
    [balls, cur],
  );
  const lastLine = useMemo(() => [...balls].sort((a, b) => b.seq - a.seq).find((b) => b.commentary), [balls]);

  const performers = useMemo(() => {
    if (!s) return null;
    const batters = s.innings.flatMap((i: any) => (i.batters ?? []).map((b: any) => ({ ...b, team: i.battingTeam })));
    const bowlers = s.innings.flatMap((i: any) =>
      (i.bowlers ?? []).map((b: any) => ({ ...b, team: s.teams.find((t: string) => t !== i.battingTeam) })));
    const topBat = [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const topBowl = [...bowlers].filter((b) => b.legalBalls > 0).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    const hitter = [...batters].filter((b) => b.sixes + b.fours > 0).sort((a, b) => b.sixes - a.sixes || b.fours - a.fours)[0];
    return { topBat, topBowl, hitter };
  }, [s]);

  return (
    <div className="home">
      <section className="home-hero" aria-labelledby="home-title">
        <div>
          <span className="home-kicker"><span className="live-dot" aria-hidden="true" /> Live now</span>
          <h1 id="home-title" className="home-title">Every ball, the moment it&apos;s bowled.</h1>
          <p className="home-lede">
            Krikbuzz Live is a real-time cricket match centre. Follow the score ball by ball, call the runs in the
            next over, chat with other fans, and ask questions that are answered only from the match&apos;s own data.
          </p>
          <div className="home-cta">
            <button type="button" className="btn btn-lg" onClick={() => onOpen('live')}>Open match centre</button>
            <button type="button" className="btn secondary btn-lg" onClick={() => onOpen('predict')}>Predict the next over</button>
          </div>
        </div>

        {!s ? (
          err ? <ErrorState msg={err} retry={load} /> : <Skeleton />
        ) : (
          <button type="button" className="match-card" onClick={() => onOpen('live')} aria-label={`Open the live match: ${s.teams.join(' vs ')}`}>
            <div className="match-card-top">
              <StatusPill status={status} latencyMs={latencyMs} />
              <span>{s.oversPerInnings}-over match · Innings {cur.innings} of 2</span>
            </div>
            <div className="sb-teams">
              {s.teams.map((team: string) => {
                const inn = s.innings.find((i: any) => i.battingTeam === team);
                const batting = team === cur.battingTeam && !s.result;
                return (
                  <div key={team} className={`sb-team${batting ? ' batting' : ''}`}>
                    <TeamCrest name={team} batting={batting} />
                    <div className="sb-team-name">
                      <span className="sb-team-full">{team}</span>
                      <span className="sb-team-code">{teamShortCode(team)}</span>
                    </div>
                    <div className="sb-team-score">
                      {inn ? (
                        <>
                          <span className="sb-runs">{inn.runs}/{inn.wickets}</span>
                          <span className="sb-overs">({inn.overs} ov)</span>
                        </>
                      ) : <span className="sb-yet">Yet to bat</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="match-card-foot">
              <div>
                <div className="xs muted" style={{ marginBottom: 6 }}>
                  {s.result ?? (s.target !== null
                    ? `${teamShortCode(cur.battingTeam)} need ${Math.max(0, s.target - cur.runs)} from ${Math.max(0, s.oversPerInnings * 6 - cur.legalBalls)} balls`
                    : `CRR ${Number(cur.runRate).toFixed(2)} · last ${recent.length} balls`)}
                </div>
                <div className="recent-balls" aria-label="Most recent deliveries">
                  {recent.map((b) => <BallChip key={b.seq} ball={b} size="sm" />)}
                </div>
              </div>
              <span className="match-card-cta">View match <IconChevronRight size={14} /></span>
            </div>
          </button>
        )}
      </section>

      {s && performers && (
        <section aria-labelledby="perf-title">
          <div className="section-head">
            <h2 id="perf-title">Performers in this match</h2>
            <button type="button" className="link-btn" onClick={() => onOpen('scorecard')}>Full scorecard</button>
          </div>
          <div className="panel">
            {performers.topBat && (
              <div className="performer">
                <TeamCrest name={performers.topBat.team} size="sm" />
                <div style={{ minWidth: 0 }}>
                  <div className="performer-label">Top scorer</div>
                  <div className="performer-name">{performers.topBat.name}{performers.topBat.out ? '' : '*'}</div>
                </div>
                <div>
                  <div className="performer-fig">{performers.topBat.runs}</div>
                  <div className="performer-sub">{performers.topBat.balls} balls</div>
                </div>
              </div>
            )}
            {performers.topBowl && (
              <div className="performer">
                <TeamCrest name={performers.topBowl.team} size="sm" />
                <div style={{ minWidth: 0 }}>
                  <div className="performer-label">Best bowling</div>
                  <div className="performer-name">{performers.topBowl.name}</div>
                </div>
                <div>
                  <div className="performer-fig">{performers.topBowl.wickets}/{performers.topBowl.runs}</div>
                  <div className="performer-sub">{performers.topBowl.overs} ov</div>
                </div>
              </div>
            )}
            {performers.hitter && (
              <div className="performer">
                <TeamCrest name={performers.hitter.team} size="sm" />
                <div style={{ minWidth: 0 }}>
                  <div className="performer-label">Boundaries</div>
                  <div className="performer-name">{performers.hitter.name}</div>
                </div>
                <div>
                  <div className="performer-fig">{performers.hitter.sixes}×6</div>
                  <div className="performer-sub">{performers.hitter.fours}×4</div>
                </div>
              </div>
            )}
            {!performers.topBat && <p>No balls bowled yet in this match.</p>}
          </div>
        </section>
      )}

      <section aria-labelledby="ai-title">
        <div className="section-head">
          <h2 id="ai-title">Cricket intelligence</h2>
        </div>
        <div className="home-grid three">
          <div className="panel">
            <h3><IconZap size={16} /> Commentary on every ball</h3>
            <p>A line for each delivery, written from that ball&apos;s data only. It never holds up the live score.</p>
            {lastLine ? (
              <div className="quote">
                {lastLine.commentary}
                <small>
                  {lastLine.over}.{lastLine.ballInOver} · {lastLine.bowler} to {lastLine.batter} ·{' '}
                  {lastLine.commentarySource === 'ai' ? 'AI commentary' : 'Template line'}
                </small>
              </div>
            ) : null}
          </div>

          <div className="panel">
            <h3><IconSparkles size={16} /> Ask the match</h3>
            <p>Questions are answered from stored balls only. If the data can&apos;t answer, it says so.</p>
            <div className="chip-row">
              {QUESTIONS.map((q) => (
                <button key={q} type="button" className="chip-q" onClick={() => onAsk(q)}>{q}</button>
              ))}
            </div>
          </div>

          <div className="panel">
            <h3><IconTarget size={16} /> Over predictions</h3>
            <p>Pick the runs bucket before each over. 10 points for the right bucket, 3 for the next one.</p>
            {board.length > 0 ? (
              <ol className="mini-board" aria-label="Top fans">
                {board.slice(0, 3).map((r: any) => (
                  <li key={r.userId}>
                    <span className="rank">#{r.rank}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                    <span className="pts">{r.points}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p style={{ marginTop: 12 }}>No predictions scored yet. Be the first on the board.</p>
            )}
            <div className="panel-foot">
              <button type="button" className="link-btn" onClick={() => onOpen('leaderboard')}>
                <IconTrophy size={13} /> Full leaderboard
              </button>
            </div>
          </div>
        </div>
      </section>

      {data?.summaries?.length > 0 && (
        <section aria-labelledby="sum-title">
          <div className="section-head"><h2 id="sum-title">Innings summaries</h2></div>
          <div className="home-grid two">
            {data.summaries.map((x: any) => (
              <div key={x.innings} className="panel">
                <h3>Innings {x.innings} <span className="ai-tag"><IconSparkles size={10} /> AI summary</span></h3>
                <p>{x.text}</p>
                {x.highlights?.length > 0 && (
                  <ul style={{ margin: '10px 0 0', paddingLeft: 18, color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                    {x.highlights.map((h: string) => <li key={h}>{h}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
