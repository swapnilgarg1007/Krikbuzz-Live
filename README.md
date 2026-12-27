# Krikbuzz Live 🏏

A real-time cricket match centre. Every ball reaches every fan the moment it is bowled, a fan who drops off the network catches up without missing one, and the AI on the page is never trusted with a number.

**[krikbuzz-live.onrender.com](https://krikbuzz-live.onrender.com)** · [the live match](https://krikbuzz-live.onrender.com/#/match/demo/live) · [how the AI is checked](https://krikbuzz-live.onrender.com/#/ai) · [![ci](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/ci.yml/badge.svg)](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/ci.yml)

<img src="docs/screenshots/live.gif" width="300" alt="The live match on a phone: balls arrive with their commentary, then the scorecard, and a question with its answer">

**The match is simulated, on purpose.** The brief asks for a ball simulator, built by the entrant, that keeps one match (`demo`) live around the clock with a ball at least every 3 seconds. The teams and players are invented. Everything after the simulator is the real thing: stored balls, sockets, scorecard, predictions, chat and AI.

## Judge it in three minutes

1. Open the [live match](https://krikbuzz-live.onrender.com/#/match/demo/live). A ball comes every 2.5 seconds, and the line about it a moment later. "AI" marks the ones the model wrote.
2. Switch the network off for 20 seconds and on again. The page says what you missed: "You missed 8 balls: 1 wicket, 2 fours."
3. In **Ask AI**, ask "Who is the top scorer?", then "How many runs did Virat Kohli score?". The second is refused, because he isn't in this match.
4. Sign up with any email, pick the runs of the next over in **Predict**, and say something in **Chat**. An insult is turned down, with the reason.
5. Log in as the admin and bowl a ball yourself in **Admin** (on a phone, the shield at the top). Every open page has it at once.
6. On a phone or a computer, press the bell at the top of the scoreboard and close the site. A first alert comes at once, and the next wicket follows as a notification. (An iPhone needs the site on its Home Screen first.)

### Test logins

| Role | Email | Password |
|---|---|---|
| Admin (bowls balls, makes test matches) | `admin@krikbuzz.dev` | `KrikbuzzDemo#2026` |
| Fan | sign up with any email | any 6+ characters |

The admin login is public so that `/simulate` can be tried, and is therefore weak on purpose. From one address it can add 20 balls a minute to the demo (6 per call, `429` once they are used up) and make 30 test matches an hour. It can't see or change any fan's account, picks or messages, and what it writes in the chat stands under "Admin (public login)".

## What is worth a look

- **No ball lost, none twice.** Each ball gets its number in the same SQL statement that stores it. A returning fan sends the last number seen, and live balls wait until the missed ones have gone out. → [Reconnect](ARCHITECTURE.md#reconnecting-without-missing-a-ball), [`hub.ts`](server/src/hub.ts)
- **The AI can't invent a statistic.** In Ask, code computes every answer from the stored balls; the model may only reword a question the code didn't recognise. → [Ask](docs/AI.md#ask-the-match), [`ask.ts`](server/src/ai/ask.ts)
- **Commentary is checked line by line.** The model says approved lines, most of them its own from other days, again in other words. Code compares each with the ball, throws out what the ball doesn't prove, and adds the figures. → [Commentary](docs/AI.md#commentary), [`commentary-check.ts`](server/src/ai/commentary-check.ts)
- **A crowd can't hold up a ball.** Reads come from memory and picks are saved in groups. That was measured before and after. → [What breaks first at 100,000 fans](ARCHITECTURE.md#what-breaks-first-at-100000-fans)

## Feature status

Every point of the brief, with its code and its test, is in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

| | Feature | Status |
|---|---|---|
| M1 | Sign-up, login, fan and admin roles, enforced on the server | ✅ |
| M2 | Sequenced ball feed, scorecard correct to the ball | ✅ checked by a second scorer written separately |
| M3 | Live balls within a second, replay after a reconnect | ✅ contract test with 50 clients on every push |
| M4 | Predict the next over: locked at its first ball, one pick each, 10 or 3 points, live leaderboard | ✅ |
| M5 | Live chat, 5 messages per 10 s, moderated by rules and AI (`422`) | ✅ |
| M6 | AI commentary for every ball that somebody watches, and Ask the match | ✅ |
| M7 | Phone first, loading, empty and error states, keyboard and screen reader | ✅ 0 axe-core violations on every page; tested in Chrome, Firefox and Safari's engine |
| G1 | Two servers sharing one match over Redis | ✅ tested on every push; the free host runs one server, so the live site has no Redis |
| G2 | AI innings summary, with three highlights worked out by code | ✅ |
| Bonus | Wicket alerts with the site closed · offline scorecard · spoken questions | ✅ [each tried in a real Chrome on the live site](docs/TESTING.md#bonus-features-on-the-live-site) |

## API contract

```
GET  /api/health                                              → { "status": "ok" }
POST /api/auth/signup {email,password,name}                   → { token, user }
POST /api/auth/login  {email,password}                        → { token, user }   (then: Authorization: Bearer <token>)
GET  /api/matches                                             → { matches }
GET  /api/matches/:id/balls?since=<seq>                       → { balls }         every ball with seq > since (5,000 at most; `older` leads to the rest)
WS   /ws?matchId=<id>&since=<seq>                             → {"type":"ball","seq":N,…}, first the missed ones, then live
POST /api/matches/:id/predictions {innings,over,bucket}       bucket "0-5" | "6-10" | "11+"; over is 0-based, as in the balls
GET  /api/matches/:id/leaderboard                             → { leaderboard, me, fans }
POST /api/matches/:id/chat {text}                             429 too fast, 422 turned down by moderation
POST /api/matches/:id/ask {question}                          → { answer, source, basis? }
POST /api/matches/:id/simulate {count?}                       admin only
```

All fields, errors, limits and the other endpoints: [docs/API.md](docs/API.md), or [docs/openapi.yaml](docs/openapi.yaml) for tools.

## Run it

Needs Node 22 and a Postgres. Redis and an AI key are optional: without a key, commentary uses written lines, and Ask answers as before from its own code.

```bash
npm ci --prefix server && npm ci --prefix client
createdb krikbuzz
cp .env.example .env        # fill in DATABASE_URL, JWT_SECRET and ADMIN_PASSWORD (between its quotes); .env is never committed
npm run build && npm start  # everything on http://localhost:8080; the tables are made at the first start
```

While developing: `npm run dev` in `server/` (:8080) and in `client/` (:5173). Tests: `npx vitest run` in `server/`, `npm test` in `client/`. More in [docs/TESTING.md](docs/TESTING.md); every setting and the free hosting in [docs/DEPLOY.md](docs/DEPLOY.md).

## Known limits

- **Free hosting:** one server with a tenth of a CPU and 5 GB of traffic a month. Watching costs about 1 MB per fan and hour, so traffic runs out long before the CPU does; when a month gets ahead of itself, everybody is sent less and the AI writes fewer lines, so that the site stays up. When many people sign up in the same second, they wait: for 50 at once, 22 seconds in the middle.
- **Ask knows a fixed set of facts**, asked in many ways, in English, Hinglish and simple Hindi. When it doesn't understand a question it says so; it doesn't guess.
- **Commentary can still be odd.** Of the 856 AI lines read one by one from the live match in the night of 26 December, none was untrue and about a dozen were odd cricket ("edges it to deep square leg").
- **Moderation is never complete.** What the rules don't know goes to the AI; if that doesn't answer, a message aimed at somebody is held.
- **Predictions can be hedged:** somebody with three accounts can pick all three ranges.

## AI usage log

I built this with Claude (Anthropic) in the Claude app. It wrote most of the code, tests and documents; I decided how it should look and behave, had the versions reviewed, and sent back what didn't work. The app itself uses Amazon Nova Micro on Bedrock.

| Date | What the AI made | What I checked or decided myself |
|---|---|---|
| 21 Dec | First working version, two redesigns, the polling fallback, Ask that knows the squads | Deployed it on Render and Aiven, used the live site and listed what didn't work: alerts, spacing, stuck commentary, a demo that ran too fast. Decided the look and supplied the logo |
| 22 Dec | The fixes from two reviews: moderation, Ask rewritten, lost balls, the score kept in the browser | Found the 403s in the Render logs, approved the region change, sent the findings of both reviews and 29 design changes |
| 23 Dec | Reads from memory, picks saved in groups, moderated names, traffic kept small | Had the app reviewed three more times and sent each list; ran the live check and sent its failure |
| 24 Dec | Twenty rounds of checking one area in depth, a second scorer, spoken answers, a check in a real Chrome | Asked for the rounds and for the points they left open |
| 25 Dec | Everything a page needs over HTTP, longer commentary from approved lines, limits against misuse, a browser test on every push, these documents | Had it reviewed again, noticed the failed runs on GitHub, asked for longer commentary and for everything to stay free |
| 26 Dec | More ways of asking, every ball kept, old balls that can't slow the live ones, one code layout | Had it reviewed again and sent what it left open |
| 26 Dec (night) | Every page gone over on phone, tablet and laptop; quicker loading; sharper logo; more commentary read and repaired | Asked for a night's work on the interface and the commentary |
| 27 Dec | AI lines for the whole match so far, a first alert at once, keyboard and large text, a new look with a flat scoreboard, the points of a last audit | Tried the alerts on my own PC and reported that none appeared; sent the reviews and patches of a second chat, a picture of the scoreboard I wanted and a design brief; kept the shields for the teams |

The full log, with the bugs worth knowing: [docs/AI_USAGE.md](docs/AI_USAGE.md).

## Documents

[Architecture](ARCHITECTURE.md): diagram, data model, key flows, trade-offs, 100,000 fans · [AI](docs/AI.md) · [Requirements](docs/REQUIREMENTS.md) · [API](docs/API.md) · [Tests and measurements](docs/TESTING.md) · [Deploy](docs/DEPLOY.md) · [Frontend](docs/FRONTEND.md)
