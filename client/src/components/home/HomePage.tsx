import { useMemo } from 'react';
import type { LiveMatch } from '../../hooks/useLiveMatch';
import { ballNumber, plural, rate, sideVars, teamShortCode, verdict } from '../../utils/cricket';
import { suggestions } from '../ai/questions';
import type { NavTab } from '../layout/nav';
import { LastMatch, SummaryBox } from '../match/LastMatch';
import { OverTimeline } from '../scoreboard/OverTimeline';
import { Duel, ScoreFace } from '../scoreboard/ScoreFace';
import { BallChip, ErrorState, NotHere, Skeleton, StatusPill, TeamCrest } from '../ui/Primitives';
import { IconChevronRight, IconTrophy } from '../ui/Icons';

/**
 * Home: the featured live match plus what is happening in it. Every number here comes
 * from the match itself; nothing is invented, so there are no fixtures or results the
 * backend doesn't have.
 */
export function HomePage({ live, onOpen, onAsk }: { live: LiveMatch; onOpen: (tab?: NavTab) => void; onAsk: (question: string) => void }) {
  const { data, balls, lines, status } = live;
  const board = live.board.rows;
  const s = data?.state;
  const cur = s?.innings[s.innings.length - 1];

  /** The newest line, large, and the four before it. */
  const [last, ...before] = useMemo(
    () =>
      [...balls]
        .reverse()
        .filter((b) => lines[b.seq])
        .slice(0, 5),
    [balls, lines],
  );

  const performers = useMemo(() => {
    if (!s) return null;
    const batters = s.innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.battingTeam })));
    const bowlers = s.innings.flatMap((i) => i.bowlers.map((b) => ({ ...b, team: s.teams.find((t) => t !== i.battingTeam)! })));
    const topBat = [...batters].filter((b) => b.runs > 0).sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    // 0 for 27 is nobody's best: it takes a wicket, or two overs that gave little away
    const topBowl = [...bowlers]
      .filter((b) => b.wickets > 0 || (b.legalBalls >= 12 && b.economy <= 7))
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    const hitter = [...batters]
      .filter((b) => b.sixes + b.fours > 0)
      .sort((a, b) => b.sixes + b.fours - a.sixes - a.fours || b.sixes - a.sixes)[0];
    return { topBat, topBowl, hitter };
  }, [s]);

  const nextOver = s?.nextOver ? s.nextOver.over + 1 : null;
  const left = s && cur ? Math.max(0, s.oversPerInnings * 6 - cur.legalBalls) : 0;

  return (
    <div className="home">
      {!s || !cur ? (
        live.error ? (
          <ErrorState msg={live.error} retry={live.reload} />
        ) : (
          <Skeleton board="home" />
        )
      ) : (
        <article
          className="sb band feature"
          style={sideVars(verdict(s.result).winner ?? cur.battingTeam)}
          aria-label={`Live match: ${s.teams.join(' vs ')}`}
        >
          <div className="sb-head">
            <div className="sb-top">
              <div className="sb-meta">
                <StatusPill status={status} finished={!!s.result} lastUpdateAt={live.lastUpdateAt} onRetry={live.retry} />
                <span className="sb-meta-text">Simulated {s.oversPerInnings}-over match</span>
              </div>
              <span className="sb-innings">
                Innings {cur.innings}
                <span className="wide-only"> of 2</span>
              </span>
            </div>
            <ScoreFace state={s} />
          </div>
          <div className="sb-play">
            <Duel state={s} balls={balls} />
            <OverTimeline balls={balls} curInnings={cur} />
          </div>
          <div className="sb-now feature-foot">
            <p className="feature-status">
              {s.result ? (
                'The next match starts soon' // who won stands above
              ) : s.target !== null ? (
                <>
                  {teamShortCode(cur.battingTeam)} need {Math.max(0, s.target - cur.runs)}
                  <span className="wide-only"> {s.target - cur.runs === 1 ? 'run' : 'runs'}</span> from {plural(left, 'ball')}
                </>
              ) : (
                <>
                  {plural(left, 'ball')} left<span className="wide-only"> in the innings</span>
                </>
              )}
            </p>
            <button type="button" className="btn" onClick={() => onOpen('live')}>
              Open match centre
            </button>
          </div>
        </article>
      )}

      <section className="intro" aria-labelledby="home-title">
        <div>
          <h1 id="home-title" className="home-title">
            Every ball,
            <br />
            the moment it&apos;s bowled.
          </h1>
          <p className="home-lede">
            The match is simulated and goes on day and night: two invented teams, and a new ball about every 2.5 seconds.
          </p>
        </div>
        <ul className="ways">
          {(
            [
              [
                'live',
                'Follow',
                'Every ball, and what the AI says about it. Lose your network, and you get each one you missed.',
                'Open the match',
              ],
              [
                'ask',
                'Understand',
                'Ask who is ahead or how the last over went. Answers come only from the match’s own data.',
                'Ask the match',
              ],
              [
                'predict',
                'Take part',
                'Call the runs in the next over, climb the leaderboard and talk to other fans.',
                nextOver ? `Predict over ${nextOver}` : 'Predict',
              ],
            ] as const
          ).map(([tab, title, text, go]) => (
            <li key={tab}>
              <button type="button" onClick={() => onOpen(tab)}>
                <strong>{title}</strong>
                <span>{text}</span>
                <em>
                  {go} <IconChevronRight size={14} />
                </em>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {s && performers && (
        <section aria-labelledby="perf-title">
          <div className="section-head">
            <h2 id="perf-title">Top performers</h2>
            <button type="button" className="text-link" onClick={() => onOpen('scorecard')}>
              Full scorecard
            </button>
          </div>
          {performers.topBat ? (
            <ul className="performers">
              {[
                performers.topBat && {
                  k: 'Top scorer',
                  p: performers.topBat,
                  fig: String(performers.topBat.runs),
                  sub: `${plural(performers.topBat.balls, 'ball')}, strike rate ${rate(performers.topBat.strikeRate)}`,
                  more: `${plural(performers.topBat.fours, 'four')}, ${plural(performers.topBat.sixes, 'six')}`,
                  star: !performers.topBat.out,
                },
                performers.topBowl && {
                  k: 'Best bowling',
                  p: performers.topBowl,
                  fig: `${performers.topBowl.wickets}/${performers.topBowl.runs}`,
                  sub: `${performers.topBowl.overs} overs`,
                  more: `economy ${rate(performers.topBowl.economy)}`,
                },
                performers.hitter && {
                  k: 'Most boundaries',
                  p: performers.hitter,
                  fig: String(performers.hitter.fours + performers.hitter.sixes),
                  sub: `${plural(performers.hitter.fours, 'four')}, ${plural(performers.hitter.sixes, 'six')}`,
                },
              ]
                .filter((row) => !!row)
                .map((row, i) => (
                  <li key={row.k} className={`performer${i ? '' : ' lead'}`}>
                    <TeamCrest name={row.p.team} size={i ? 'md' : 'xl'} />
                    <div>
                      <div className="performer-label">{row.k}</div>
                      <div className="performer-name">
                        {row.p.name}
                        {row.star ? '*' : ''}
                      </div>
                      <div className="performer-team">{row.p.team}</div>
                    </div>
                    <div className="performer-num">
                      <div className="performer-fig">{row.fig}</div>
                      <div className="performer-sub">
                        {row.sub}
                        {row.more && <span>{row.more}</span>}
                      </div>
                    </div>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="muted mt-3">Nobody has scored yet in this match.</p>
          )}
        </section>
      )}

      <section aria-labelledby="ai-title">
        <div className="section-head">
          <h2 id="ai-title">AI in this match</h2>
          <a className="text-link" href="#/ai">
            How the AI is checked
          </a>
        </div>
        <div className="intel">
          <div className="intel-main">
            <h3>Commentary on every ball</h3>
            <p>
              The AI puts each ball into words, and code checks them before anyone reads them. Runs, wickets and names come from the
              ball&apos;s data; the shot is colour. It never holds up the live score.
            </p>
            {last && (
              <>
                <blockquote className="pull-quote">{lines[last.seq].text}</blockquote>
                <div className="pull-cite">
                  {ballNumber(last)} · {last.bowler} to {last.batter} · {lines[last.seq].source === 'ai' ? 'AI' : 'Automatic'}
                </div>
              </>
            )}
            {before.length > 0 && (
              <ol className="line-list" aria-label="The balls before it">
                {before.map((b) => (
                  <li key={b.seq}>
                    <BallChip ball={b} size="sm" />
                    <span>
                      <span className="mono xs muted">{ballNumber(b)}</span> {lines[b.seq].text}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {last && (
              <button type="button" className="text-link mt-3" onClick={() => onOpen('live')}>
                All commentary <IconChevronRight size={14} />
              </button>
            )}
          </div>

          <div className="intel-side">
            <div>
              <h3>Ask the match</h3>
              <p>Answered from stored balls only. If the data can&apos;t answer, it says so.</p>
              <ul className="q-list">
                {(s ? suggestions(s).slice(0, 3) : []).map((q) => (
                  <li key={q}>
                    <button type="button" onClick={() => onAsk(q)}>
                      {q} <IconChevronRight size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3>Over predictions</h3>
              <ol className="steps">
                <li>Pick how many runs the next over will bring.</li>
                <li>It locks when that over&apos;s first ball is bowled.</li>
                <li>10 points for the right range, 3 for the one next to it.</li>
              </ol>
              {board.length > 0 ? (
                <ol className="mini-board" aria-label="Top fans">
                  {board.slice(0, 3).map((r) => (
                    <li key={r.userId}>
                      <span className="rank">{r.rank}</span>
                      <span className="truncate">{r.name}</span>
                      <span className="pts">{r.points}</span>
                    </li>
                  ))}
                </ol>
              ) : live.boardState.asked === 'here' ? (
                <p className="mt-3">No predictions scored yet. Be the first on the board.</p>
              ) : (
                <NotHere what="leaderboard" state={live.boardState} />
              )}
              <div className="mt-3">
                <button type="button" className="text-link" onClick={() => onOpen('leaderboard')}>
                  <IconTrophy size={13} /> Full leaderboard
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {data && (data.summaries.length > 0 || data.lastMatch) && (
        <section aria-labelledby="sum-title">
          <div className="section-head">
            <h2 id="sum-title">Innings summaries</h2>
          </div>
          <div className="summaries">
            {data.summaries.length > 0
              ? data.summaries.map((x) => (
                  <SummaryBox
                    key={x.innings}
                    level={3}
                    summary={x}
                    team={s?.innings[x.innings - 1]?.battingTeam}
                    title={`Innings ${x.innings}`}
                  />
                ))
              : data.lastMatch && <LastMatch last={data.lastMatch} />}
          </div>
        </section>
      )}
    </div>
  );
}
