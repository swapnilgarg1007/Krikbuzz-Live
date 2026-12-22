import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { useMatchSocketMeta } from '../../useMatchSocket';
import { ballNumber, plural, teamShortCode } from '../../utils/cricket';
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

  const req = useRef({ sent: 0, shown: 0 });
  const load = useCallback(async () => {
    const id = ++req.current.sent;
    try {
      const d = await api(`/matches/${matchId}`);
      if (id < req.current.shown) return; // a newer reply is already on screen
      req.current.shown = id;
      setData(d);
      setErr('');
      const r = await api(`/matches/${matchId}/balls?since=${Math.max(0, d.state.lastSeq - 24)}`).catch(() => ({ balls: [] }));
      if (id === req.current.shown) setBalls((r.balls ?? []).filter((b: any) => b.cycle === d.state.cycle));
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
    const topBat = [...batters].filter((b) => b.runs > 0).sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const topBowl = [...bowlers].filter((b) => b.legalBalls >= 6).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    const hitter = [...batters].filter((b) => b.sixes + b.fours > 0).sort((a, b) => b.sixes - a.sixes || b.fours - a.fours)[0];
    return { topBat, topBowl, hitter };
  }, [s]);

  const nextOver = s?.nextOver ? s.nextOver.over + 1 : null;

  return (
    <div className="home">
      <section className="home-hero" aria-labelledby="home-title">
        <div>
          <span className="home-kicker"><span className="live-dot" aria-hidden="true" /> Live now</span>
          <h1 id="home-title" className="home-title">Every ball,<br />the moment it&apos;s <em>bowled</em>.</h1>
          <p className="home-lede">
            Follow the match ball by ball, call the runs in the next over, talk to other fans, and ask questions
            that are answered only from the match&apos;s own data.
          </p>
          <div className="home-cta">
            <button type="button" className="btn btn-lg" onClick={() => onOpen('live')}>Open match centre</button>
            <button type="button" className="text-link" onClick={() => onOpen('predict')}>
              {nextOver ? `Predict over ${nextOver}` : 'See predictions'} <IconChevronRight size={14} />
            </button>
          </div>
        </div>

        {!s ? (
          err ? <ErrorState msg={err} retry={load} /> : <Skeleton />
        ) : (
          <article className="feature" aria-label={`Live match: ${s.teams.join(' vs ')}`}>
            <div className="feature-top">
              <StatusPill status={status} latencyMs={latencyMs} />
              <span>{s.oversPerInnings}-over match · Innings {cur.innings} of 2</span>
            </div>
            <div className="sb-teams">
              {[...s.teams].sort((a: string) => (a === cur.battingTeam ? -1 : 1)).map((team: string) => {
                const inn = s.innings.find((i: any) => i.battingTeam === team);
                const batting = team === cur.battingTeam && !s.result;
                return (
                  <div key={team} className={`sb-team${batting ? ' batting' : ''}`}>
                    <TeamCrest name={team} batting={batting} size="lg" />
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
            <div className="feature-foot">
              <div>
                <div className="feature-status">
                  {s.result ?? (s.target !== null
                    ? `${teamShortCode(cur.battingTeam)} need ${plural(Math.max(0, s.target - cur.runs), 'run')} from ${plural(Math.max(0, s.oversPerInnings * 6 - cur.legalBalls), 'ball')}`
                    : `Run rate ${Number(cur.runRate).toFixed(2)}`)}
                </div>
                <div className="recent-balls" aria-label="Most recent deliveries">
                  {recent.map((b) => <BallChip key={b.seq} ball={b} size="sm" />)}
                </div>
              </div>
              <button type="button" className="text-link" onClick={() => onOpen('live')}>
                Match centre <IconChevronRight size={14} />
              </button>
            </div>
          </article>
        )}
      </section>

      {s && performers && (
        <section aria-labelledby="perf-title">
          <div className="section-head">
            <h2 id="perf-title"><span className="section-kicker">This match</span>Performers</h2>
            <button type="button" className="text-link" onClick={() => onOpen('scorecard')}>Full scorecard</button>
          </div>
          {performers.topBat ? (
            <ul className="performers">
              {[
                performers.topBat && { k: 'Top scorer', p: performers.topBat, fig: String(performers.topBat.runs), sub: `${plural(performers.topBat.balls, 'ball')} · SR ${performers.topBat.strikeRate}`, star: !performers.topBat.out },
                performers.topBowl && { k: 'Best bowling', p: performers.topBowl, fig: `${performers.topBowl.wickets}/${performers.topBowl.runs}`, sub: `${performers.topBowl.overs} overs · econ ${performers.topBowl.economy}` },
                performers.hitter && { k: 'Most boundaries', p: performers.hitter, fig: String(performers.hitter.fours + performers.hitter.sixes), sub: `${plural(performers.hitter.fours, 'four')} · ${plural(performers.hitter.sixes, 'six')}` },
              ].filter(Boolean).map((row: any) => (
                <li key={row.k} className="performer">
                  <TeamCrest name={row.p.team} size="md" />
                  <div style={{ minWidth: 0 }}>
                    <div className="performer-label">{row.k}</div>
                    <div className="performer-name">{row.p.name}{row.star ? '*' : ''}</div>
                    <div className="performer-team">{row.p.team}</div>
                  </div>
                  <div>
                    <div className="performer-fig">{row.fig}</div>
                    <div className="performer-sub">{row.sub}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ paddingTop: 16 }}>Nobody has scored yet in this match.</p>
          )}
        </section>
      )}

      <section aria-labelledby="ai-title">
        <div className="section-head">
          <h2 id="ai-title"><span className="section-kicker">Built in</span>Cricket intelligence</h2>
        </div>
        <div className="intel">
          <div className="intel-main">
            <span className="intel-label"><IconZap size={12} /> Commentary on every ball</span>
            <p style={{ marginTop: 8 }}>Written from each ball&apos;s data only, and it never holds up the live score.</p>
            {lastLine ? (
              <>
                <blockquote className="pull-quote">{lastLine.commentary}</blockquote>
                <div className="pull-cite">
                  {ballNumber(lastLine)} · {lastLine.bowler} to {lastLine.batter} ·{' '}
                  {lastLine.commentarySource === 'ai' ? 'AI commentary' : 'Template line'}
                </div>
              </>
            ) : null}
          </div>

          <div className="intel-side">
            <div>
              <span className="intel-label"><IconSparkles size={12} /> Ask the match</span>
              <p style={{ marginTop: 8 }}>Answered from stored balls only. If the data can&apos;t answer, it says so.</p>
              <ul className="q-list">
                {QUESTIONS.map((q) => (
                  <li key={q}>
                    <button type="button" onClick={() => onAsk(q)}>{q} <IconChevronRight size={14} /></button>
                  </li>
                ))}
              </ul>
            </div>

            <div style={{ marginTop: 36 }}>
              <span className="intel-label"><IconTarget size={12} /> Over predictions</span>
              <p style={{ marginTop: 8 }}>Pick the runs in the next over. 10 points for the right bucket, 3 for the next one.</p>
              {board.length > 0 ? (
                <ol className="mini-board" aria-label="Top fans">
                  {board.slice(0, 3).map((r: any) => (
                    <li key={r.userId}>
                      <span className="rank">{r.rank}</span>
                      <span className="truncate">{r.name}</span>
                      <span className="pts">{r.points}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p style={{ marginTop: 12 }}>No predictions scored yet. Be the first on the board.</p>
              )}
              <div style={{ marginTop: 14 }}>
                <button type="button" className="text-link" onClick={() => onOpen('leaderboard')}>
                  <IconTrophy size={13} /> Full leaderboard
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {data?.summaries?.length > 0 && (
        <section aria-labelledby="sum-title">
          <div className="section-head">
            <h2 id="sum-title"><span className="section-kicker">After each innings</span>Innings summaries</h2>
          </div>
          <div className="summaries">
            {data.summaries.map((x: any) => (
              <article key={x.innings}>
                <h3>Innings {x.innings} <span className="ai-tag"><IconSparkles size={10} /> AI summary</span></h3>
                <p>{x.text}</p>
                {x.highlights?.length > 0 && <ul>{x.highlights.map((h: string) => <li key={h}>{h}</li>)}</ul>}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
