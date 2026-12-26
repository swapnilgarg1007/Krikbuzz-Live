import type { InningsCard } from '../cricket/scorecard.js';
import { whySummaryRejected, wordsToDigits } from './grounding.js';

/**
 * An innings summary is two sentences about a total. The numbers were always checked, but a
 * small model likes to add a story: "this narrow margin could prove decisive", before a chase
 * won by 9 wickets. No list of forbidden words can hold every story, so it is the other way
 * round: these are the words that can state the facts, and any other word is an opinion.
 */
const PLAIN = new Set(
  `a an the and but or so with at in on of for from to by after over overs their its it they them this that which who whose is are was were be been has have had will would now also then as while when where than there
  need needs needed needing require requires required requiring must set sets setting leave leaves leaving left give gives giving gave score scored scores scoring make made makes making finish finished finishes finishing end ended ends ending close closed closing
  post posted posting reach reached reaches reaching total totals innings first second run runs rate wicket wickets loss losing lose lost fall fell falling ball balls hit hits hitting struck four fours six sixes boundary boundaries target chase chased chasing chases
  win wins won winning match game team side sides batting batted bat bats bowling bowled bowl per each every more out all opponents opponent other half complete completed completing full allotted quota reply response result tied tie ties beat beating beaten victory
  include included includes including came come comes coming between go goes going went short falling up down off no not one two both put puts board scoreboard average averaging took taken take takes taking just only until before during into against about hundred zero
  did does do can could cannot any extra extras play played playing`.split(/\s+/),
);

const strip = (t: string) => t.toLowerCase().replace(/[‘’]/g, "'").replace(/'s?\b/g, ' ');

/** Why this summary can't be shown, or null. `facts` is what the model was given. */
export function whyStoryRejected(
  text: string,
  i: InningsCard,
  facts: { team: string; opponents?: string; result?: string | null } & Record<string, unknown>,
): string | null {
  const given = new Set(strip(JSON.stringify(facts)).match(/[a-z]+/g) ?? []);
  const own = (strip(text).match(/\p{L}+/gu) ?? []).find((w) => !PLAIN.has(w) && !given.has(w));
  if (own) return `"${own}" is your own opinion or addition. Say only what the facts say, in plain words`;
  const why = whySummaryRejected(text, i, facts);
  if (why) return why;

  const l = wordsToDigits(text).toLowerCase(),
    us = i.battingTeam,
    them = facts.opponents ?? '';
  const names = (t: string) => t.toLowerCase().split(' ');
  /** The team a piece of text is about: the one named last, unless it is only "against" or "for" them. */
  const about = (before: string) => {
    const b = before.replace(
      new RegExp(`\\b(against|versus|for|to|from|by|beat|beating|of) (the )?(${[...names(us), ...names(them)].join('|')})( \\w+)?`, 'g'),
      ' ',
    );
    const at = (t: string) => Math.max(...names(t).map((w) => b.lastIndexOf(w)));
    return at(us) < 0 && at(them) < 0 ? null : at(us) > at(them) ? us : them;
  };
  const winner = facts.result ? ([us, them].find((t) => String(facts.result).startsWith(t)) ?? null) : null;
  const target = Number(facts.targetForOpponents ?? facts.targetTheyChased) || null;

  if (/\ball out\b/.test(l) && !/\bnot (been )?(bowled )?all out\b/.test(l) && i.wickets < 10)
    return `they were not all out: they lost ${i.wickets} wickets`;
  for (const m of l.matchAll(/\b(\d+) ?(?:\/|-| for (?:the loss of )?) ?(\d+)\b(?! (?:balls?|overs?))/g)) {
    if (Number(m[1]) !== i.runs || Number(m[2]) !== i.wickets) return `"${m[0]}" is not the score (that is ${i.runs}/${i.wickets})`;
    if (
      about(l.slice(0, m.index)) === them ||
      new RegExp(`^ (by|for|from) (the )?(${names(them).join('|')})\\b`).test(l.slice(m.index + m[0].length))
    )
      return `${i.runs}/${i.wickets} is the score of ${us}, not of ${them}`;
  }
  for (const m of l.matchAll(
    /\b(?:scored|made|posted|finished (?:on|with|at)|ended (?:on|with|at)|closed (?:on|at)|total (?:of|was)) (\d+)\b(?! (?:fours?|sixes|six|wickets?|boundar|balls?|overs?|an? over|per)|\.\d)/g,
  )) {
    if (Number(m[1]) !== i.runs) return `the total is ${i.runs}, not ${m[1]}`;
    if (about(l.slice(0, m.index + 1)) === them) return `${i.runs} is the total of ${us}, not of ${them}`;
  }
  for (const m of l.matchAll(
    /\btarget (?:of |was |is |to win (?:of |is )?|at )?(\d+)\b|\b(?:need|needs|needed|require|requires|required|chase|chased|chasing) (\d+)\b/g,
  )) {
    if (Number(m[1] ?? m[2]) !== target) return `the target is ${target}, not ${m[1] ?? m[2]}`;
  }
  for (const m of l.matchAll(/\b(need|needs|needed|require|requires|required|must|chase|chases|chased|chasing)\b/g)) {
    const who = about(l.slice(0, m.index)),
      chasing = i.innings === 1 ? them : us;
    if (who && who !== chasing) return `${chasing} are the ones who chase, not ${who}`;
  }
  for (const m of l.matchAll(/\bbat(?:ted|ting) (first|second)\b/g)) {
    const who = about(l.slice(0, m.index));
    if (who && ((m[1] === 'first') === (i.innings === 1)) !== (who === us)) return `${who} did not bat ${m[1]}`;
  }
  // "lost by 5 wickets", "lost the match": not the team that won. ("Lost 4 wickets" is about wickets.)
  for (const m of l.matchAll(/\b(?:lost|lose|loses)\b(?= (?:by|the (?:match|game))| *[.,]|$)|\blosing(?= (?:by|the (?:match|game)))/g)) {
    if (!facts.result) return 'nobody has lost yet';
    const who = about(l.slice(0, m.index));
    if (!winner || who === winner) return winner ? `${winner} won` : 'the match was tied';
  }
  if (
    i.innings === 2 &&
    /(?<!\bnot |\bnever |n't )\b(?:chased? (?:it |them |that )?down|chased down|reach(?:ed|ing) (?:the |their |that )?target)\b/.test(l) &&
    winner !== us
  )
    return `${us} did not reach the target`;
  if (/\bshort\b/.test(l) && (i.innings === 1 || winner !== them)) return `${us} did not fall short`;
  if (i.innings === 2 && /\bnot reach\b|\bnever reach/.test(l) && winner === us) return `${us} reached the target`;
  return null;
}
