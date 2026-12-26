import { useEffect, useRef } from 'react';
import type { MatchState } from '../../cricket';
import { teamShortCode } from '../../utils/cricket';

/** Something worth reading out, once the score includes ball `seq`. */
export interface News {
  text: string;
  seq: number;
}

/**
 * What a screen reader says: wickets, boundaries, overs and balls missed, with the score as
 * it was then. Not every ball. Each piece of news is added to the live region once, as its
 * own line, and never touched again: a region whose text is redrawn with every new score is
 * read out again every time.
 */
export function Announcer({ news, state }: { news: News | null; state: MatchState | undefined }) {
  const region = useRef<HTMLDivElement>(null);
  const said = useRef<News | null>(null);
  useEffect(() => {
    if (!news || !state || said.current === news || state.lastSeq < news.seq || !region.current) return;
    said.current = news;
    const cur = state.innings[state.innings.length - 1],
      line = document.createElement('p');
    line.textContent = `${news.text} ${teamShortCode(cur.battingTeam)} ${cur.runs} for ${cur.wickets}.`;
    region.current.append(line);
    while (region.current.childElementCount > 3) region.current.firstElementChild!.remove();
  }, [news, state]);
  return <div className="sr-only" aria-live="polite" ref={region} />;
}
