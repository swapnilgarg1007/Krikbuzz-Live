# Krikbuzz Live

**A real-time cricket match centre with AI.** Every ball is on every open page within a second, a fan who loses the network gets back each ball they missed, and the AI is never trusted with a number.

**Live: [krikbuzz-live.onrender.com](https://krikbuzz-live.onrender.com)** · [the match](https://krikbuzz-live.onrender.com/#/match/demo/live) · [how the AI is checked](https://krikbuzz-live.onrender.com/#/ai)

[![ci](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/ci.yml/badge.svg)](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/ci.yml) [![browsers](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/browsers.yml/badge.svg)](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/browsers.yml)

<p align="center">
  <img src="docs/screenshots/match-desktop.png" width="74%" alt="The match centre on a laptop: the score of both teams, this over, what the chase needs, and the newest line of AI commentary">
  <img src="docs/screenshots/live.gif" width="23%" alt="The same match on a phone: a wicket, the next balls with their commentary, the scorecard, and two questions with their answers">
</p>

My solo entry for Round 2 of the India AI Open (Full Stack Developer, Build), made from 21 to 27 December 2026. **The match is simulated because the brief asks for it:** a self-built simulator that keeps one match, `demo`, live around the clock. The teams and players are invented. Everything after the simulator is real: the stored balls, the sockets, the scorecard, the predictions, the chat and the AI.

**On this page:** [Try it](#try-it-in-three-minutes) · [Logins](#test-logins) · [Status](#feature-status) · [How it works](#how-it-works) · [API](#api-contract) · [Setup](#run-it-yourself) · [Limits](#known-limits) · [AI usage log](#ai-usage-log) · [Documents](#documents)

## Try it in three minutes

1. **Watch.** Open the [live match](https://krikbuzz-live.onrender.com/#/match/demo/live). A ball comes every 2.5 seconds, and a line about it a moment later. *AI* marks the lines the model wrote.
2. **Lose the network.** In Chrome press F12, open *Network*, choose *Offline*, wait 20 seconds and go back to *No throttling*. The page says what you missed ("You missed 8 balls: 1 wicket, 2 fours"), and all of them are in the list.
3. **Ask.** In *Ask AI*, ask "Who is the top scorer?", then "How many runs did Virat Kohli score?". The second one is refused: he isn't in this match.
4. **Take part.** Sign up with any email, pick the runs of the next over, and say something in the chat. An insult is turned down, with the reason.
5. **Bowl.** Log in as the admin below and bowl a ball yourself in *Admin* (on a phone, the shield at the top). Every open page has it at once.
6. **Leave.** Press the bell on the scoreboard and close the site. A first alert comes at once, and the next wicket follows as a notification. (An iPhone needs the site on its Home Screen first.)

### Test logins

| Role | Email | Password |
|---|---|---|
| Admin (bowls balls, makes test matches) | `admin@krikbuzz.dev` | `KrikbuzzDemo#2026` |
| Fan | sign up with any email | any 6+ characters |

The admin login is public so that `/simulate` can be tried, and weak on purpose: 20 extra balls a minute from one address, 6 in one call, and test matches of its own. It can't see or change a fan's account or picks, nor touch anybody's messages.

## Feature status

Every point of the brief is built. All of it is live except G1, which needs a second server that the free host doesn't give. [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) names the code and the test for each point.

| | The brief | Status | How it is checked |
|---|---|---|---|
| M1 | Sign-up and login; the roles fan and admin enforced on the server | ✅ | [`contract.test.ts`](server/test/contract.test.ts): roles, passwords, and a token that is worthless after logging out |
| M2 | Every ball stored in sequence; score, overs and run rate right to the ball | ✅ | [`second-scorer.test.ts`](server/test/second-scorer.test.ts): a scorer written separately agrees on 300 matches |
| M3 | Every ball to every fan within 1 second; missed balls replayed in order, before live ones | ✅ | [50 clients on the live site](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml), four runs on 27 Dec: half within 0.13 s, the slowest of all 0.7 s |
| M4 | Predict the next over: locked when it starts, one pick each, 10 or 3 points, live leaderboard | ✅ | [`contract.test.ts`](server/test/contract.test.ts): five picks sent at the same moment, exactly one is saved |
| M5 | Live chat, 5 messages in 10 seconds (`429`), abuse blocked (`422`) | ✅ | [`moderation.test.ts`](server/test/moderation.test.ts): 1,952 messages. Rules first, then the AI |
| M6 | An AI line for every ball, from that ball's data only, never holding up the feed | ✅ | [`server.test.ts`](server/test/server.test.ts): the ball goes out first. The AI writes for balls somebody watches; about 3 in 100 of those get a line written in advance |
| M6 | Ask the match: from stored data, no invented number, refuses what the data can't answer | ✅ | [`ask.test.ts`](server/test/ask.test.ts): 852 questions, and a stand-in AI that lies |
| M7 | Phone first; loading, empty and error states; keyboard and screen reader | ✅ | [`pages.mjs`](checks/pages.mjs): 71 checks in Chrome, most of them again in Firefox and Safari's engine |
| G1 | Two servers sharing the match through Redis | ✅ built, not live | [`redis.test.ts`](server/test/redis.test.ts): two real servers, on every push |
| G2 | AI summary of an innings, with 3 highlights | ✅ | [`summary.test.ts`](server/test/summary.test.ts): code reads every number and claim in it before a fan does |
| Bonus | Wicket alerts, the scorecard offline, questions by voice | ✅ | [Tried in a real Chrome on the live site](docs/TESTING.md#bonus-features-on-the-live-site): an alert is on the screen 0.3 s after the ball |

776 automated tests and the page checks run on every push, against a throwaway Postgres and Redis.

## How it works

TypeScript throughout: React and Vite in the browser, Express and `ws` on Node, Postgres, and Amazon Nova Micro on Bedrock for the AI. One server on Render's free plan does it all.

![How a ball travels: from the simulator to Postgres, over the WebSocket hub to every browser, and only then to the AI](docs/how-it-works.svg)

1. A ball gets its number and is stored, in one SQL statement. The stored balls are the only truth: score, points and answers are all worked out from them.
2. It goes to every open page.
3. Only then come the commentary, the points, the summary and the alerts. A slow AI can't hold up a ball.

**How does a fan who reconnects get the missed balls?** The page remembers the last ball up to which it has everything, and reconnects with that number as `since`. The server puts the fan in the room at once but holds the live balls back, sends every ball after `since`, then the held ones, and skips any number it has already sent. If something fails halfway, it closes the connection rather than leave a hole, and the page asks again. ([`hub.ts`](server/src/hub.ts), [the flow](ARCHITECTURE.md#reconnecting-without-missing-a-ball))

**What stops the AI from inventing a statistic?** No number reaches a fan that code hasn't worked out or checked. In Ask, code computes the answer from the stored balls, and only if it understood every word; the model may only put a question into other words. In commentary, the model gets approved lines for this kind of ball and says them again in its own way; code throws out what the ball doesn't prove, and adds the figures itself. ([`ask.ts`](server/src/ai/ask.ts), [`commentary-check.ts`](server/src/ai/commentary-check.ts), [how each job is checked](docs/AI.md))

**What breaks first at 100,000 fans?** The free host's traffic: a fan needs about 1 MB an hour, and there are 5 GB a month. Next comes the single process that writes each ball to every socket in turn; with 3,000 sockets the slowest had it after 81 ms. The way out, several servers sharing the balls through Redis, is built and tested with two. What did break first, at about 200 fans, was the database connections, so pages and polls are now answered from memory. ([The whole order, with measurements](ARCHITECTURE.md#what-breaks-first-at-100000-fans))

### Seven files to read first

| File | What is in it |
|---|---|
| [`services/balls.ts`](server/src/services/balls.ts) | `STORE`: one SQL statement gives the ball its number and stores it, so there is never a gap |
| [`hub.ts`](server/src/hub.ts) | `catchUp()`: missed balls first, while the live ones wait |
| [`cricket/scorecard.ts`](server/src/cricket/scorecard.ts) | The whole scorecard from the list of balls. The browser runs the same code |
| [`services/predictions.ts`](server/src/services/predictions.ts) | `savePicks()`: a pick is saved only if no ball has come in between |
| [`services/runner.ts`](server/src/services/runner.ts) | The loop that bowls, and the lock that lets only one server do it |
| [`ai/commentary-check.ts`](server/src/ai/commentary-check.ts) | `whyRejected()`: every reason to throw out a line by the AI |
| [`ai/ask.ts`](server/src/ai/ask.ts) | Code first, the AI only for the wording, then code again |

The page is in `client/src/`, the tests in `server/test/` and `client/test/`, the checks in real browsers in `checks/`.

## API contract

```text
GET  /api/health                                         { "status": "ok" }
POST /api/auth/signup {email,password,name}              { token, user }
POST /api/auth/login {email,password}                    { token, user }
GET  /api/matches                                        { matches }
GET  /api/matches/:id/balls?since=<seq>                  { balls }  all after seq, in order
WS   /ws?matchId=<id>&since=<seq>                        {"type":"ball","seq":N,…}
POST /api/matches/:id/predictions {innings,over,bucket}  { prediction }  409 when locked
GET  /api/matches/:id/leaderboard                        { leaderboard, me, fans }
POST /api/matches/:id/chat {text}                        { message }  429 too fast, 422 abuse
POST /api/matches/:id/ask {question}                     { answer, source, basis? }
POST /api/matches/:id/simulate {count?}                  { balls }  admin only
```

The socket sends the missed balls first, then the live ones. `bucket` is `0-5`, `6-10` or `11+`, and `over` counts from 0. Signed-in calls carry `Authorization: Bearer <token>`.

All fields, errors, limits and the other endpoints: [docs/API.md](docs/API.md), or [docs/openapi.yaml](docs/openapi.yaml) for tools.

## Run it yourself

You need Node 22 and a Postgres.

```bash
git clone https://github.com/swapnilgarg1007/Krikbuzz-Live.git
cd Krikbuzz-Live
cp .env.example .env     # now fill in the three values below
npm run build            # installs and builds the server and the page
npm start                # http://localhost:8080, with a match already running
```

| In [`.env`](.env.example) | What to put there |
|---|---|
| `DATABASE_URL` | An empty database, such as `postgres://postgres:postgres@localhost:5432/krikbuzz`. The tables are made at the first start |
| `JWT_SECRET` | Any 32 or more characters |
| `ADMIN_PASSWORD` | 10 or more characters, between the quotes |

No Postgres at hand? This starts one that fits the address above:

```bash
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=krikbuzz postgres:16
```

An AI key and Redis are optional. Without a key, commentary uses lines written in advance, Ask still answers from its own code, and chat is moderated by rules alone. Every setting, and how the live site is hosted for free: [docs/DEPLOY.md](docs/DEPLOY.md).

**Tests:** in `server/`, `npx vitest run test/contract.test.ts` checks the contract against the server you just started. Set `ADMIN_PASSWORD` to yours, or `TEST_BASE_URL` to check another site. In `client/`, `npm test` checks the page's own logic. All the others: [docs/TESTING.md](docs/TESTING.md).

## Known limits

- **Free hosting:** a tenth of a CPU and 5 GB of traffic a month. When 50 people sign up in the same second, half of them wait 22 seconds or more. When a month's traffic runs ahead of itself, everybody is sent less and the AI writes fewer lines, so that the site stays up.
- **Ask knows a fixed set of facts,** asked in many ways, in English, Hinglish and simple Hindi. When it doesn't understand a question it says so. It doesn't guess.
- **The shots in the commentary are colour.** Runs, wickets and names come from the ball; "through the covers" is the model's own. Claude read 856 AI lines of the live match one by one on 26 December: none was untrue about its ball, and about a dozen were odd cricket.
- **Moderation is never complete.** What the rules don't know goes to the AI. If that doesn't answer, a message aimed at somebody is held back.
- **Predictions can be hedged:** somebody with three accounts can pick all three ranges.

## AI usage log

I built this with Claude (Anthropic) in the Claude app. It wrote most of the code, the tests and the documents. I set up the accounts and the hosting, decided how the app should look and behave, used the live site and tried the alerts on my own PC, had every version reviewed, and sent back what didn't work. The app itself uses Amazon Nova Micro.

| Date | What the AI made | What I checked or decided myself |
|---|---|---|
| 21&nbsp;Dec | The first working version, two redesigns from my briefs, a fallback for networks without WebSockets | Set up GitHub, Render, Aiven and AWS, and put the app online. Used the live site and listed what was wrong: alerts that didn't come, commentary that got stuck after a change of tab, a match that began again after a restart, a demo that ran too fast. Chose the look and supplied the logo |
| 22&nbsp;Dec | The repairs from two reviews: Ask rewritten, moderation, lost balls, the score worked out in the browser | Found the `403`s in Render's logs that explained why the AI wrote nothing, and approved the change of region. Sent the findings of both reviews and 29 design changes |
| 23&nbsp;Dec | The match read from memory, picks saved in groups, moderated names, less traffic | Had it reviewed three more times and sent each list. Ran the check of the live site, which failed, and sent the failure |
| 24&nbsp;Dec | Twenty rounds of checking one area in depth, a second scorer, spoken answers, a check in a real Chrome | Asked for the rounds, and for the points they left open |
| 25&nbsp;Dec | Longer commentary from approved lines, limits against misuse, a browser test on every push, these documents | Noticed that runs on GitHub had failed. Found the commentary too short. Decided that everything has to stay free, which ruled out a bigger AI model and paid hosting |
| 26&nbsp;Dec | More ways of asking, every ball kept, every page gone over on phone, tablet and laptop, more commentary read and repaired | Had it reviewed again and sent what that left open. Asked for a night's work on the interface and the commentary |
| 27&nbsp;Dec | AI lines for the whole match so far, a new look with a flat scoreboard, every kind of delivery, a ranking for one match, the points of a last audit | Tried the alerts on my own PC: the page said they were on, and none appeared. Sent a picture of the scoreboard I wanted and a design brief. Kept the shields when the redesign had replaced them, and had the batters and the bowler put into the band of the other pages |

**What broke, and how it was fixed**

- **The AI wrote nothing.** Every call got a `403`, because the app asked Bedrock in the US and the AWS account belongs to Sydney.
- **"How many runs did Virat Kohli score?" got the team's score.** Ask had ignored the words it didn't know. Now it answers only if it understood every one.
- **200 fans could stop the match.** Pages, polls and picks shared the database connections of the code that stores each ball. The simulator now has its own, and reads come from memory.
- **A test proved too little.** The one with 50 clients compared them with each other, so a ball that was late for all of them would have passed. It now counts from the moment the server sends the ball.

The full log, with every other bug worth knowing: [docs/AI_USAGE.md](docs/AI_USAGE.md).

## Documents

- [ARCHITECTURE.md](ARCHITECTURE.md): diagram, data model, key flows, trade-offs, 100,000 fans
- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md): the brief, point by point, with the code and the test for each
- [docs/AI.md](docs/AI.md): what the AI does, how it is checked, and how good it is
- [docs/TESTING.md](docs/TESTING.md): the tests, and what was measured
- [docs/API.md](docs/API.md) · [docs/DEPLOY.md](docs/DEPLOY.md) · [docs/FRONTEND.md](docs/FRONTEND.md)
