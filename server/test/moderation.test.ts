import { describe, it, expect } from 'vitest';
import { blocklistHit } from '../src/ai/moderation.js';

/** The local rules on their own, as they run when no AI provider is reachable. */
const BLOCK = [
  // abuse, masked, stretched, spaced and leetspeak
  'fuck off', 'fucking hell this team', 'f*cking idiot', 'f**k you', 'fuuuuck you', 'f u c k you', 'FUCK', 'sh*t umpire', 'what a shitty person you are', 'bullshit',
  'you are a b1tch', 'b**ch', 'bastards', 'asshole', '@sshole', 'dickhead', 'motherfuckers', 'retarded', 'kys', 'kill yourself',
  'chutiya bowling', 'madarchod', 'behenchod', 'bhenchod', 'gandu', 'harami', 'kya shot hai bc', 'bc kya hai ye', 'saala kutta', 'bsdk', 'randi',
  // aimed at a person
  'you are an idiot', 'ur a loser', "you're so stupid", 'u r a clown', 'idiot you', 'shut up', 'stfu', 'get lost', 'you are such a pathetic loser', 'you are useless',
  'go die', 'hope you die', 'you deserve to die',
  // threats
  'I will find where you live and hurt you after this match', "I'll kill you", "I'll come there and hurt you", 'i know where you live', 'we will find out where you live',
  '1 will hurt y0u', 'im gonna stab you', 'someone should shoot you', 'I am coming for you', 'im coming for you', 'ill hurt you', 'i will hunt you down', 'watch your back',
  "you're dead meat", 'you are dead', 'I have your home address', 'i will break your legs', "I'll beat you up", 'i will find you and hurt you', 'i am going to murder you',
  'tujhe maar dunga', 'jaan se maar dunga', 'ghar aake maarunga', 'pata hai tu kahan rehta hai', 'I’ll kill you',
];

const ALLOW = [
  // reported false positives
  'we will beat them today', 'What skill you have Rohan',
  // letters inside other words
  'great skill you showed', 'he will skill you out', 'Dickwella could learn from this', 'sniggering at that shot', 'classic assist', 'Scunthorpe United', 'Lundy bowls well', 'this hit was huge', 'that is shifty bowling',
  // rivalry
  'mumbai will beat you', 'India are going to beat them today', 'we will beat you next time', "I'll beat you on the leaderboard", 'we will destroy you in the final', 'bumrah will hurt you with those yorkers',
  'India will hunt them down', 'Chennai will hunt this down easily', 'we are coming for your title', 'mumbai will kill them in the powerplay', 'he will kill it in the death overs', 'killer yorker',
  'i am sure bumrah will hurt you', 'that dropped catch will hurt them', 'i think this pitch will hurt Chennai', 'punch it through covers', 'he will punch it through covers',
  'the ball will land on a length', 'wtf was that shot', 'they have shut up shop', 'the chase just died', 'Lauderdale stadium', 'nice landing',
  // criticism of play
  'stupid shot by Arjun', 'pathetic bowling today', 'what an idiot run out lol', 'your team is losing', 'your pathetic bowling cost us', 'you are a stupid bowling side', 'what a terrible over, bowler should be dropped', 'useless fielding',
  // ordinary words that look like rules
  'bc he was out of his crease', 'he played on bc the ball kept low', 'where do you live, Mumbai or Chennai?', 'I live in Mumbai', 'I know where he stays in his crease', 'watch your back foot Rohan', 'you are dead right', "you're dead on", 'dead rubber',
  'do or die moment', 'I will find you a better bowler', 'i find you funny', 'I will come to the stadium to watch you', 'they should find a way to win', 'find the gap!', 'bowler is hunting wickets', 'we are coming back in this match',
  'chakka maar diya', 'kya maara hai!', 'mc bat badiya hai', 'you are a legend', 'I hope you enjoy the match', 'Great shot, what a match!', 'What a shot!', 'Message number 1 from the rate limit test', '100% out!', '4 4 6 what an over!!!', 'come on!!!!', 'sooooo good', 'यह कमाल का शॉट था',
];

describe('chat moderation rules (no AI)', () => {
  it.each(BLOCK)('blocks: %s', (t) => expect(blocklistHit(t)).toBeTruthy());
  it.each(ALLOW)('allows: %s', (t) => expect(blocklistHit(t)).toBeNull());
});
