import { leaders, strangerRefusal, topScorerLine, type MatchState } from '../../cricket';

/** Only questions that make sense at this point of the match. */
export function suggestions(s: MatchState): string[] {
  const cur = s.innings[s.innings.length - 1],
    chasing = cur.innings === 2 && !s.result;
  // Before the first ball there is nothing to ask about it: who bats, and how the day goes on.
  if (!s.innings.some((i) => i.legalBalls + i.extras.total > 0))
    return ['Which teams are playing?', 'Who is batting first?', 'How many overs is this match?', 'Who plays for Chennai?'];
  const over = s.innings.some((i) => i.overRuns.some((o) => o.complete));
  const out = cur.fallOfWickets[cur.fallOfWickets.length - 1]?.batter;
  return [
    s.result ? 'Who won?' : chasing ? 'How many runs are needed to win?' : 'What is the projected score?',
    'Who is the top scorer?',
    over ? 'What happened in the last over?' : 'What is the score?',
    out ? `Who took the wicket of ${out}?` : 'Who is batting right now?',
    'How many runs came in the powerplay?',
    ...(s.innings.some((i) => i.wickets > 0) ? ['What was the score at the fall of each wicket?'] : []),
    'Which over had the most runs?',
    s.innings.length > 1 ? 'Which team has hit more sixes?' : 'Who is the best bowler?',
    'Give me a quick summary',
  ];
}

export interface Example {
  q: string;
  a: string;
  known: boolean;
}
/** One question the data can answer and one it can't, worded by the same code the server answers with. */
export function examples(s: MatchState): Example[] {
  const top = leaders(
    s.innings.flatMap((i) => i.batters),
    (b) => b.runs,
  );
  return [
    ...(top.length ? [{ q: 'Who is the top scorer?', a: topScorerLine(top), known: true }] : []),
    { q: 'How many runs did Virat Kohli score?', a: strangerRefusal('Virat Kohli'), known: false },
  ];
}
