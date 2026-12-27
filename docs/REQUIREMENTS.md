# The brief, point by point

Where each point of the Round 2 brief (Full Stack) is in the code, and what proves it. Paths under *Code* start in `server/src/`, those under *Proof* in `server/test/`, unless they say otherwise. All tests run [on every push](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/ci.yml), and the contract tests also [against the live link](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml).

## What to build

| The brief | Code | Proof |
|---|---|---|
| A web client, mobile first: scoreboard, ball feed, predictions, leaderboard, chat, "Ask the match" | `client/src/components/` | `checks/pages.mjs`: every page in Chrome, Firefox and WebKit (Safari), on two phones and a laptop |
| An API and a WebSocket hub | `routes.ts`, `hub.ts` | `contract.test.ts` |
| A ball simulator, built by me, that drives an always-live match `demo`, at least one ball every 3 s, for ever | `cricket/simulator.ts`, `services/runner.ts` | `unit.test.ts` (valid matches), `server.test.ts` (restarts, a dead database). One ball every 2.5 s |
| Persistent storage for users, balls, predictions and chat | `db.ts` | `db.test.ts` |
| An LLM for commentary, answers and moderation | `ai/` | `commentary.test.ts`, `ask.test.ts`, `moderation.test.ts`, `llm.test.ts` |

## Must have

| | The brief | Code | Proof |
|---|---|---|---|
| M1 | Sign-up and login with a Bearer token; roles enforced on the server | `auth.ts`, `requireRole` in `routes.ts` | "roles enforced on the server: simulate is admin only" (`contract.test.ts`) |
| M2 | Every delivery is stored with a sequence number, without gaps | `services/balls.ts` | "sequence numbers are gap-free and strictly increasing under concurrent inserts" (`db.test.ts`) |
| M2 | The scoreboard is right to the ball: extras, wickets, overs, chase | `cricket/scorecard.ts` | `second-scorer.test.ts`: a separate scorer, 300 matches |
| M3 | Every ball reaches every fan within 1 second | `hub.ts` | "50 WebSocket clients get every ball within 1 s" (`contract.test.ts`) |
| M3 | A fan who reconnects gets every missed ball, in order, before live ones | `hub.ts`, `client/src/useMatchSocket.ts` | "reconnect with since replays every missed ball" (`contract.test.ts`); in the browser: `checks/pages.mjs` |
| M4 | Predict the next over; locked when it starts | `services/predictions.ts` | "no pick gets in after the first ball of its over, however close they are" (`db.test.ts`) |
| M4 | One prediction per fan and over | `UNIQUE` constraint in `db.ts` | "concurrent predictions for the same over: exactly one wins" (`contract.test.ts`) |
| M4 | 10 points for the range, 3 for the one next to it; live leaderboard | `services/predictions.ts` | "lock on first ball, score after the over, leaderboard updates" (`contract.test.ts`), `leaderboard.test.ts` |
| M5 | Chat in real time, 5 messages per 10 s | `services/chat.ts`, `services/chat-limiter.ts` | "chat: posts, blocks abuse with 422, rate limits 5 per 10 s" (`contract.test.ts`) |
| M5 | AI moderation, `422` for abuse | `ai/moderation.ts`, `ai/moderation-rules.ts` | `moderation.test.ts`; "the AI refuses what the rules cannot see" (`contract.test.ts`, on the live site) |
| M6 | One AI line per ball, from the ball's data only | `ai/commentary.ts`, `ai/commentary-check.ts` | `commentary.test.ts`: over 6,000 lines, read and marked |
| M6 | It never holds a ball up | the ball is sent first, the line follows | `server.test.ts` |
| M6 | Ask answers from the stored data, invents no number, and refuses what the data can't answer | `ai/ask.ts` and `ai/ask-*.ts` | `ask.test.ts`: 852 questions, a model that lies |
| M7 | Works on a phone; loading, empty and error states; keyboard and screen reader | `client/src/components/`, `client/src/styles/` | `checks/pages.mjs`: axe-core on every page, text of 12 px at least, touch targets of 44 px; the chat and the leaderboard held back, then failing, then let through |

## Good to have, and bonus

| | The brief | Code | Proof |
|---|---|---|---|
| G1 | The hub runs on two instances with Redis | `bus.ts`, `redis.ts` | `redis.test.ts`: two real servers |
| G2 | An AI summary of the innings with 3 highlights | `ai/summary.ts`, `ai/summary-check.ts` | `summary.test.ts` |
| Bonus | Push for wickets | `services/push.ts`, `client/public/sw.js` | [Tried in a real Chrome](TESTING.md#bonus-features-on-the-live-site), with the site closed |
| Bonus | The scorecard works offline | `client/public/sw.js`, `client/src/offline.ts` | `checks/pages.mjs`, and on the live site |
| Bonus | Ask by voice | `client/src/speech.ts` | On the live site, with a real microphone |

## The endpoints the brief names

`GET /api/health`, `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/matches`, `GET /api/matches/:id/balls?since=`, `WS /ws?matchId=&since=`, `POST …/predictions`, `GET …/leaderboard`, `POST …/chat`, `POST …/ask`, `POST …/simulate`: all exactly as named. [Reference](API.md).

## What the walkthrough asks

| Question | Answer |
|---|---|
| How does a reconnecting fan get the missed balls? | [Reconnecting without missing a ball](../ARCHITECTURE.md#reconnecting-without-missing-a-ball) |
| How do you stop the AI from inventing statistics? | [Stopping the AI from inventing stats](../ARCHITECTURE.md#stopping-the-ai-from-inventing-stats), and in detail [The AI](AI.md) |
| What breaks first at 100,000 fans? | [What breaks first](../ARCHITECTURE.md#what-breaks-first-at-100000-fans) |

## Beyond the brief

Pages that work where WebSockets are blocked · a hand-over between servers during a deploy · limits against misuse, traffic included · questions in Hinglish and Hindi · a page that shows how the AI is doing · a second scorer · a browser test on every push.
