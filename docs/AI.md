# The AI, and what keeps it honest

The model is Amazon Nova Micro on Bedrock, a small and cheap one. It does four jobs, and in each of them code has the last word. The site shows live figures of all this on [its own page](https://krikbuzz-live.onrender.com/#/ai) (`GET /api/ai`).

| Job | What the model does | What code does | If the model doesn't answer |
|---|---|---|---|
| Ask the match | Rewords a question the code didn't recognise | Computes every answer from the stored balls | Known questions are answered as before; others get "I can't answer that from this match's data" |
| Commentary | Says approved lines again in its own way, for this ball | Compares each with the ball, picks one, adds the figures | A written line, without the "AI" mark |
| Innings summary | Says the facts of the innings again in its own words, in two sentences | Writes those facts, reads what comes back word by word, and works out the three highlights | The facts as code wrote them |
| Moderation | Judges what the rules let through | Blocks known abuse before the model sees it | A message aimed at somebody is held |

## Ask the match

The AI never writes an answer, so there is nothing to invent:
1. *Parse:* `ask-parse.ts` (vocabulary in `ask-words.ts`; Hindi script is first swapped word by word in `ask-hindi.ts`) splits the question into players, teams, over, innings and the words that matter, and keeps their order: "who bowled X" is not "who did X bowl". A name that isn't in the match is refused by name.
2. *Compute:* `ask-match.ts`, `ask-player.ts`, `ask-more.ts` and `ask-rarer.ts` answer from the stored balls and note which ones they used (shown under the answer), but only if **every** word of the question was understood. A leftover word means no answer, not an answer to a similar question. Where a term needs a convention, the answer states it: "Powerplay (overs 1 to 3)".
3. *Rephrase:* if the code doesn't recognise the wording, the LLM may pick one of the known question forms or say `UNANSWERABLE`. Its choice goes back through steps 1 and 2, and is rejected if it changes the players, teams, over, innings or statistic. The reading is remembered, so the same question gets the same treatment.
4. *Out of scope:* the weather, who will win, careers and similar topics are refused without calling the LLM.
5. *Not understood is not the same as not in the data.* A question the code couldn't read gets "I can't answer that from this match's data" with a few things to ask instead, and the mark "Not understood". Only for one that the data can't answer does it say that the data doesn't cover it.

**Limit:** Ask covers a fixed set of facts, in many wordings, in English, Hinglish and simple Hindi. Anything it can't fully understand gets "I can't answer that from this match's data" rather than an approximate answer. So some fair questions still go unanswered. On three lists written on 26 Dec, all of questions it had never seen, its code answered 103 of 165, then 426 of 534, then 279 of 331, each time before the missing ones were added. Nine of those answers were to a different question or wrong, and all nine are fixed. Answers are in English.

"Who will win?" is refused too, since no ball can tell. The answer adds how the match stands, worked out by code.

## Commentary

**The model is given lines to change, not a blank page.** When it was asked to write long lines by itself, only about a third sounded like a commentator. It is good at changing a line, though. So a request holds the ball and seven lines for this kind of ball, others each time. They come from `server/data/commentary-lines.txt`: 662 lines the model itself wrote on the live site, picked from everything it had written. For a rare kind of ball, such as a stumping, there are few of those, and lines written in advance are mixed in (`commentary-voice.ts`). It says each again in its own way: another shot, another place, another verb.

What comes back passes two checks:

1. `commentary-check.ts` compares it with the ball. Right runs, right dismissal, only the people involved, plain cricket words, and nothing one ball can't confirm: no milestone, no other ball, no dropped catch, no kind of delivery. It also has to make cricket sense: a cut doesn't go to mid-on, a held ball is a catch, a single isn't hit past the man on the boundary.
2. `commentary-familiar.ts` takes it apart ("Menon works it past cover" / "and they trot across for one") and lets it through only if each part was read and approved in a line about the same kind of ball. The approved parts are in `server/data/commentary-parts.json`.

Of the lines that pass, the one furthest from any line written in advance is shown, unless it repeats the last few balls. If none passes, the model gets other lines and another try. After three requests (four for a wicket, a four or a six), or once 2.5 seconds have gone, the ball gets one of those, without the "AI" mark.

**The feed doesn't repeat itself.** A verb that comes back within a few lines gets a plain synonym (`vary`), and when two lines in a row have begun with the batter's name, the next one is turned round (`turnRound`): "Iyer guides it past cover, and they..." becomes "Guided past cover by Iyer, and they...". Nothing else changes, and the line must pass every check again.

**The second half of a line is code, not AI:** "Menon drives it wide of long-off, and they come back for two. *That takes him to 23 off 14.*" A model that is given numbers gets some of them wrong, so it is given none. `commentary-facts.ts` works out what else is true after this ball and adds the fact that matters most and was heard least lately.

**A slow model can't delay a ball.** The ball is stored and sent first; its line follows when it is ready.

**Where the approvals come from.** `node checks/commentary.mjs lab 200` bowls a private match on the live site and prints every line the model wrote, shown or not, with the verdict. The new ones are read one by one and marked. Claude did that reading, not a cricket writer, and the marks are in the repo to be disagreed with: 6,092 lines in `server/test/fixtures`. `npm run learn` turns them into the approved parts, and a test fails if that was forgotten.

**How good it is.** Two samples from 25 December and three from the night after, every line read (by Claude, as above):

| | A private match | The live match, after the fixes from the first | The live match, night of 26 December, three samples |
|---|---|---|---|
| Balls with a line by the AI | 201 of 204 (99%) | 332 of 335 (99%) | 856 of 863 (99%) |
| Untrue about its ball | none | none | none |
| Contradicted itself | 1 ("leaves it well alone and sends it back") | none | none |
| Odd cricket | 13, most of them a single "past" the man on the boundary | 3, such as "sweeps it back over the bowler" | about a dozen, such as "edges it to deep square leg" |

All of these are tests now. In the private match the lines had a median of 9 words, of about 14, that differ from the nearest line written in advance; it was 2 while the model was given only those. From the nearest approved line of the model's own it was 3. A line comes 0.7 s after its ball (median; 95% within 1.7 s).

**Limits.** No list of rules finds every odd line. Where the ball went ("through the covers") is colour: the simulator doesn't decide it, so nobody can check it, and Ask says so when it is asked about a shot. Only balls that somebody watches get an AI line; when a fan arrives, the match so far is filled in, the newest ball first. It only gets calls that the live balls leave over, and stops when three in ten of the day's are gone. Matches that were over before that keep their written lines. Balls that come up less than once in fifty (five wides, runs off a no-ball, a run out on the second run) always have a written one.

## Innings summaries

Code writes the facts as three or four plain sentences ("Mumbai Mavericks had set a target of 82. Chennai Chargers chased it and made 79/6 in 10 overs..."), and the model says them again in two of its own, beginning the way it is told so that they don't all sound alike. Until 26 Dec it got the facts as JSON and had to work out who had batted, chased and won. When a chase failed it often gave the score to the winners, and all three tries were turned down.

Then `summary-check.ts` reads what it wrote:
1. *Words.* Only words that can state the facts may be used. No list of forbidden ones can hold every story a model makes up.
2. *Numbers.* Each needs a meaning (a score, the score after so many overs, the target, the margin, fours) and has to be right for the team it is said of.
3. *Claims.* Won, lost, tied, reached, fell short, needs, chased, batted first, all out: each has to be true of the team the sentence is about.

What it can't understand is turned down too. The model is told why and may try twice more. After that fans read the facts as code wrote them, and the label says so. The three highlights are always worked out by code: the best batter, the best bowler, and what the innings is remembered for, such as a chase that went to the last over, three wickets in one over, or a long partnership.

The checker itself is tested over 129 matches (`summary.test.ts`): 14,900 true sentences must pass. 19,600 false ones must not, nor 12,300 true ones with the teams exchanged, 9,200 with another ending and 57,800 with another number of the match in the place of a right one. The checks before this one had grown rule by rule, and that test found 41 kinds of false sentence they let through, such as "Chennai made 79/6, beating Mumbai by 2 runs" when Chennai had lost.

**How good it is.** On 26 Dec the real model summed up 47 innings of private matches on the live site (`node checks/commentary.mjs summaries 22`): all were read, and all were true. In the next night it summed up 49 more: 43 were accepted at the first try, 4 later, and code wrote 2. Of those shown, one said that the batting side had "bowled at a rate of 9.6", and one that a team had surpassed a target it had only equalled. The checker catches both now.

## Moderation

A message first has to be within 5 per 10 seconds for this fan (and 60 for one address). Then:

1. *Rules* (`moderation-rules.ts`) catch abuse, threats, death wishes and hate in English and Hindi. They see through leetspeak, spaced-out letters, look-alike letters from other alphabets, a sign in the place of a letter ("b\*\*ch", also in Hindi script) and Hindi words without their vowels or their end. They still work when the AI is down. They match whole words, so "skill you" is not "kill you", and talk between teams ("we will beat them") is not a threat.
2. *An AI classifier* judges what the rules let through, and is asked again once if it gives no verdict.
3. *If there is still no verdict*, a message aimed at a person or a group ("you", "your", a religion) is held: nothing is posted, and the fan is asked to send it again. Anything else ("what a six!") goes through, so chat stays usable during an outage.

Display names go through the same rules at sign-up (`services/names.ts`), without the AI, and are checked again wherever they are shown, so an account from before the rules can't put abuse on the page. Characters nobody can see, or that turn text back to front, are removed.

A blocked message gets 422 and is never stored or broadcast. The last part of each provider's daily AI budget is kept for moderation alone, and commentary, Ask and moderation have separate rate-limit pauses. So neither a flood of questions nor a busy commentary can switch chat safety off.

**Limit:** Moderation rules cover English, Hindi (both scripts) and the best-known words of Punjabi, Marathi, Bengali, Tamil, Telugu, Kannada and Malayalam, and no list of rules is complete. Display names are checked by these rules only, not by the AI, which takes real surnames for abuse. A fan called "Admin" or "Krikbuzz AI" is shown with "(fan)" after the name. On three lists of abusive messages written to get past them (194 in all), the rules alone stopped 88 at first sight, against 53 before. A fourth, of 218 insults in ten languages and many disguises, was written on 26 Dec after "Bh3ncho" had got into the live chat: 110 at first sight, 191 now. Those lists are tests now, and so are the harmless messages that come close to them.

**How good the AI is.** `node checks/chat.mjs` sends messages the rules don't know to a private match on the live site, and the real model judges them. On 26 Dec it refused 69 of 73 abusive ones in nine languages, and none of 86 harmless ones. A first run, with 52 and 62 messages, had 49 refused and two wrong alarms ("suicidal run out" and "umpire andha hai kya", is the umpire blind); both are examples in its instructions now. What it missed, three lines in Tamil and an advert for loans, became rules, and new messages took their place in the list.

**When the AI is silent.** What the rules let through is judged by the AI classifier, asked twice. If it doesn't answer, a message is held when it is aimed at a person or a group, or has a word or link in it that turns up in threats and spam; anything else is posted. On 60 abusive messages written for that case on 25 Dec, the rules blocked 15 and held 45; of 100 everyday ones none was blocked and 10 were held.


## What it costs

Commentary runs while at least one fan is watching. Each provider has a daily number of calls (`BEDROCK_DAILY_BUDGET`, 25,000). They are shared out: commentary may use 70%, Ask 15%, and moderation all that is left, so no flood of questions can take the lines away from the match, nor a watched day the answers from Ask. When 85% of commentary's share is gone, only wickets, fours and sixes get an AI line; test matches get none after half of it. One address can have 100 questions an hour reworded by the model. After that, code answers alone. Beyond a limit, or when the provider refuses, the call is skipped and code takes over. Commentary, Ask and moderation pause separately, so a busy commentary can't switch chat safety off.
