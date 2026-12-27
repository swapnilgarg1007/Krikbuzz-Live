import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchSimulator } from '../../server/src/cricket/simulator';
import { CreaseLine, Duel, ScoreFace } from '../src/components/scoreboard/ScoreFace';
import { StatusPill } from '../src/components/ui/Primitives';
import { TeamAvatar } from '../src/components/ui/TeamAvatar';
import { buildMatchState, type Ball } from '../src/cricket';
import { sideVars, TEAM_PAINT, teamColour, verdict } from '../src/utils/cricket';

const TEAMS: [string, string] = ['Mumbai Mavericks', 'Chennai Chargers'];
const rng = (x: number) => () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
/** A match as far as its nth ball. */
function play(seed: number, n: number) {
  const sim = new MatchSimulator(TEAMS, 10, rng(seed * 7919)),
    balls: Ball[] = [];
  for (let b; balls.length < n && (b = sim.next());) balls.push({ matchId: 'demo', seq: balls.length + 1, cycle: 1, ...b } as Ball);
  return { balls, state: buildMatchState('demo', 1, TEAMS, 10, balls, balls.length) };
}
/** What stands there, as a reader sees it: without what only a screen reader gets. */
const text = (html: string) =>
  html
    .replace(/<span class="sr-only">.*?<\/span>/g, '')
    .replace(/<\/(?:li|p|div)>|<\/span>(?=<)/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const between = (s: string, a: string, b: string) => s.slice(s.indexOf(a), s.indexOf(b) > s.indexOf(a) ? s.indexOf(b) : undefined);

describe('the scoreboard', () => {
  it('shows each side at its own end and the score of the one that bats, at any ball of a match', () => {
    for (let seed = 1; seed <= 12; seed++)
      for (const n of [1, 7, 30, 58, 61, 75, 100, 200]) {
        const { state: s } = play(seed, n),
          cur = s.innings.at(-1)!,
          html = renderToStaticMarkup(<ScoreFace state={s} />),
          said = text(html);
        expect(html.indexOf('Mumbai')).toBeLessThan(html.indexOf('Chennai')); // always the same ends
        expect(said).toContain(`${cur.runs}/${cur.wickets}`);
        const { winner } = verdict(s.result);
        if (s.result) {
          if (winner) expect(said).toContain(`${winner.split(' ')[0]} won`);
          for (const i of s.innings) expect(said).toContain(`${i.runs}/${i.wickets} (${i.overs} ov)`);
        } else {
          expect(said).toContain(`${cur.overs} overs CRR ${cur.runRate.toFixed(2)}`);
          expect(said.match(/Batting/g)).toHaveLength(1);
          const lit = /sf-team lit".*?sf-name">(\w+)/.exec(html)![1];
          expect(cur.battingTeam.startsWith(lit)).toBe(true);
          const [first] = s.innings;
          expect(said).toContain(cur.innings === 1 ? 'Yet to bat' : `${first.runs}/${first.wickets} (${first.overs} ov)`);
        }
      }
  });
  it('names the two batters, the bowler and what a chase needs in the band of the other pages', () => {
    let chases = 0;
    for (let seed = 1; seed <= 12; seed++)
      for (const n of [1, 7, 30, 58, 75, 100]) {
        const { state: s } = play(seed, n),
          cur = s.innings.at(-1)!;
        if (s.result || !cur.striker || !cur.nonStriker) continue;
        const html = renderToStaticMarkup(<CreaseLine state={s} ended={null} />),
          said = text(html),
          short = (name: string) => `${name[0]}. ${name.split(' ')[1]}`;
        for (const name of [cur.striker, cur.nonStriker]) {
          const b = cur.batters.find((x) => x.name === name)!;
          expect(said).toContain(`${short(name)} ${b.runs}*(${b.balls})`);
        }
        const w = cur.bowlers.find((x) => x.name === cur.currentBowler)!;
        expect(said).toContain(`${short(w.name)} ${w.wickets}/${w.runs} (${w.overs})`);
        expect(/class="now"><span class="duo-initial">\w\. <\/span>(\w+)/.exec(html)![1]).toBe(cur.striker.split(' ')[1]);
        if (cur.innings === 2) {
          chases++;
          expect(said).toContain(`need ${s.target! - cur.runs} from ${60 - cur.legalBalls}`);
          expect(said).toContain(`Target ${s.target}`);
        } else expect(said).not.toMatch(/need|Target/);
      }
    expect(chases).toBeGreaterThan(5);
  });
  it('says under each team who bats and who bowls, with a dot for the striker and for the bowler', () => {
    for (let seed = 1; seed <= 12; seed++)
      for (const n of [1, 7, 30, 58, 61, 75, 100]) {
        const { state: s, balls } = play(seed, n),
          cur = s.innings.at(-1)!;
        if (s.result) continue;
        const html = renderToStaticMarkup(<Duel state={s} balls={balls} />),
          said = text(html),
          code = (t: string) => (t.startsWith('Mumbai') ? 'MUM' : 'CHC'),
          other = TEAMS.find((t) => t !== cur.battingTeam)!;
        const bats = between(said, `${code(cur.battingTeam)} batting`, `${code(other)} bowling`),
          bowls = between(said, `${code(other)} bowling`, `${code(cur.battingTeam)} batting`);
        const short = (name: string) => `${name[0]}. ${name.split(' ').slice(1).join(' ')}`;
        for (const name of [cur.striker, cur.nonStriker]) {
          const b = cur.batters.find((x) => x.name === name);
          if (b) expect(bats).toContain(`${short(b.name)}: ${b.runs}* (${b.balls})`);
        }
        const mine = balls.filter((b) => b.innings === cur.innings),
          before = mine.findLast((b) => b.bowler !== cur.currentBowler)?.bowler;
        for (const name of [cur.currentBowler, before]) {
          const b = cur.bowlers.find((x) => x.name === name);
          if (b) expect(bowls).toContain(`${short(b.name)}: ${b.wickets}/${b.runs} (${b.overs})`);
        }
        const dots = [...html.matchAll(/<li class="now">.*?<\/li>/g)].map((m) => text(m[0]).split(':')[0]);
        expect(dots.sort()).toEqual([cur.striker!, cur.currentBowler!].map(short).sort());
      }
  });
});

describe('the small signs on it', () => {
  it('a match that is over is not marked like one that is live', () => {
    const label = (finished: boolean) =>
      /class="pill([^"]*)"/.exec(renderToStaticMarkup(<StatusPill status="live" finished={finished} />))![1];
    expect(label(false).split(' ')).toContain('live'); // red, in capitals
    expect(label(true).split(' ')).not.toContain('live');
  });
  it('the badges of the two teams differ in more than the colour', () => {
    const shape = (name: string, size: 'sm' | 'xl') =>
      renderToStaticMarkup(<TeamAvatar name={name} size={size} />).replace(/(fill|stroke)="#[^"]*"/g, '');
    for (const size of ['sm', 'xl'] as const) expect(shape(TEAMS[0], size)).not.toBe(shape(TEAMS[1], size));
    expect(shape('Delhi', 'xl')).toContain('>DE<'); // any other team has its letters
  });
});

describe("the sides' colours", () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  it('can all be read: 4.5 to 1 at least', () => {
    for (const [name, p] of Object.entries(TEAM_PAINT)) {
      expect(contrast(p.ink, p.fill), `${name}: on its colour`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.line, '#080C13'), `${name}: as text on the page`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(name, '#0D131D'), `${name}: as a bar or a dot`).toBeGreaterThanOrEqual(3);
    }
  });
  it('any team has one, the admin names of test matches too', () => {
    for (const t of [...TEAMS, 'Test A', 'Delhi', '', '🏏'])
      expect(sideVars(t)).toMatchObject({ '--bat-bar': teamColour(t), '--bat': expect.stringMatching(/^#/) });
  });
});
