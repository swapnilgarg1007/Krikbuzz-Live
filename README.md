# Krikbuzz Live 🏏

Krikbuzz Live is a real-time cricket match centre. Every ball is sent to every fan the moment it is bowled, and a fan who drops off the network catches up without missing a ball. It also has AI commentary, over-by-over predictions with a leaderboard, moderated fan chat, and "Ask the match", which answers only from stored data.

**Live:** [krikbuzz-live.onrender.com](https://krikbuzz-live.onrender.com) · **Demo match id:** `demo` (always live, at least one ball every 3 s, loops forever)

## See it in one minute

1. Open the [live match](https://krikbuzz-live.onrender.com/#/match/demo/live). A ball comes every 2.8 seconds, and the AI's line about it a second later.
2. Turn your Wi-Fi off for 20 seconds and on again. The page says what you missed: "You missed 7 balls: 1 wicket, 2 fours."
3. In **Ask AI**, ask "Who is the top scorer?" and then "How many runs did Virat Kohli score?". The second is refused, because he isn't in this match.
4. Sign up with any email, pick the runs of the next over in **Predictions**, and say something in **Fan Chat**. An insult is turned down, with the reason.
5. Log in as the admin below and bowl a ball yourself in **Admin**. Every open page has it at once.
6. On a phone, tap **Alerts** on the scoreboard and close the site. The next wicket comes as a notification.

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin (bowl balls, create test matches, `/simulate`) | `admin@krikbuzz.dev` | `KrikbuzzDemo#2026` |
| Fan | sign up with any email | any 6+ characters |

This admin account exists only for this demo and is listed on purpose so graders can test the admin-only endpoint. Because the password is public, the account is deliberately low-power and capped:

- **What it can do:** bowl balls (`/simulate`), create short test matches, and see connection counts. It can't see or change any fan's account, chat messages or predictions. (The clean-up route the tests use doesn't exist in production.)
- **Caps on the live `demo` match:** at most 6 balls per call and 20 calls a minute across everyone. Nobody can fast-forward the always-live match, void fans' predictions or burn the AI budget. Calls past the cap get `429` with `Retry-After`.
- **Caps on test matches:** 30 per hour per IP, up to 30 balls per call, removed automatically after 24 hours. Use a test match to bowl a whole innings quickly.
- **Changing the password:** set a new `ADMIN_PASSWORD` on the host and restart. The admin's password is reset from that value at every start.

## Feature status

| Requirement | Status | Where |
|---|---|---|
| M1 Auth and roles (fan/admin enforced on the server), wrong passwords limited per account and per IP | ✅ | `server/src/auth.ts`, `routes.ts` |
| M2 Live feed: sequenced balls, correct scorecard (legal balls only, strike, fall of wickets, partnerships); after a no-ball the free hit can only bring a run out | ✅ | `services/balls.ts`, `cricket/scorecard.ts` |
| M3 WebSocket fan-out < 1 s, reconnect replay with `since`; where a network blocks sockets, the balls, chat, points and commentary come over HTTP instead | ✅ contract test with 50 clients on every push; [measured](#measured) up to 3,000 | `hub.ts`, `services/live.ts`, `client/src/useMatchSocket.ts` |
| M4 Predictions: lock, one per over, 10/3 scoring, live leaderboard, and the next match's first over | ✅ | `services/predictions.ts` |
| M5 Chat: realtime, 5 messages per 10 s, moderation by rules + AI → 422 (a risky message the AI couldn't check is held, not posted); display names follow the same rules | ✅ | `services/chat.ts`, `services/names.ts`, `ai/moderation.ts`, `ai/moderation-rules.ts` |
| M6 AI commentary for every ball (Bedrock Nova Micro, non-blocking, guardrailed), with a fact from the scorecard + "Ask the match", where code computes every answer | ✅ | `ai/commentary.ts`, `ai/commentary-check.ts`, `ai/commentary-facts.ts`, `ai/ask.ts`, `ai/ask-*.ts` |
| M7 Responsive UI, loading / empty / error states, keyboard and screen reader | ✅ 0 axe-core violations (WCAG A/AA and best practices) on every page, signed in and out, phone and desktop, on 24 Dec | `client/src/App.tsx` |
| G1 WebSocket hub across 2 instances with Redis pub/sub | ✅ (set `REDIS_URL`); two servers share a match, chat and the chat limit in `redis.test.ts`, on every push. The live site runs one server, all that Render's free plan allows, so it has no Redis | `bus.ts`, `runner.ts` (leader lock) |
| G2 AI innings summary with 3 highlights | ✅ | `ai/summary.ts` |
| Bonus: PWA, offline scorecard | ✅ [checked in a real Chrome on the live site](#bonus-features-on-the-live-site) | `client/public/sw.js`, `client/src/offline.ts` |
| Bonus: push notifications for wickets | ✅ real Web Push (VAPID keys auto-generated and stored in the DB): works with the site closed, and a click opens the match. Tap Alerts on the scoreboard. [Checked live](#bonus-features-on-the-live-site). The demo never ends, so alerts do: they last for this match and the next, and an open page renews them. | `services/push.ts`, `client/src/push.ts`, `sw.js` |
| Admin panel: bowl balls, create test matches, live connection stats | ✅ (admin login) | `client/src/components/admin/AdminPanel.tsx` |
| Bonus: voice "Ask the match" | ✅ (Web Speech API, Chrome/Edge/Android): ask aloud in English or Hindi, and the answer is shown and read aloud. Says why when it hears nothing. [Checked live](#bonus-features-on-the-live-site) | `client/src/components/ai/AskPanel.tsx`, `client/src/speech.ts` |

## API contract

```
GET  /api/health                         → { "status": "ok" }
POST /api/auth/signup {email,password,name} → { token, user }      (409 email taken, 422 abusive display name)
POST /api/auth/login  {email,password}      → { token, user }      (Bearer token auth)
GET  /api/matches
GET  /api/matches/:id[?balls=1]           → { match, state (scorecard, target, nextOver…), summaries, lastMatch, viewers, balls? }
GET  /api/matches/:id/balls?since=<seq>   → { balls: [...] }  every ball with seq > since
     …&after=<n>                          → { balls, events: [what a socket would also have sent], at: <the next n>, again? }  for pages without a socket
WS   /ws?matchId=<id>&since=<seq>         → {"type":"ball","seq":N,...}, plus commentary / chat / leaderboard / over_scored / innings_summary / viewers events
POST /api/matches/:id/predictions {innings, over, bucket: "0-5"|"6-10"|"11+", cycle?}   (fan; 409 if locked or duplicate)
GET  /api/matches/:id/leaderboard         → { leaderboard: top 20, me (your own place, if signed in), fans }
POST /api/matches/:id/chat {text}         (fan; 429 rate limit, 422 moderation, 503 {held: true} if it couldn't be checked: send it again)
POST /api/matches/:id/ask {question}      → { answer, source: "data"|"ai"|"refused"|"unclear", basis? (the balls it was worked out from) }
POST /api/matches/:id/simulate {count?}   → { balls } (admin only; demo: max 6 per call, 20 calls/min, and between two matches it waits a few seconds for the next one)
POST /api/matches {overs?}                 (admin only: a test match driven by /simulate)
GET  /api/push/key · POST /api/push/subscribe · POST /api/push/unsubscribe
GET  /api/admin/stats                      (admin: connections, replay memory/DB hits)
```

`over` is **0-based**, matching the ball's `over` field: ball `3.2` is `over: 3`, and the UI shows it as "over 4". `GET /api/matches/:id` returns `state.nextOver`, the next over that is still open for predictions. It also returns `predictionWindow` (for example `{"innings":1,"over":1,"label":"Innings 1, over 2","overIndexing":"0-based"}`), and every prediction error includes the same object as `open`, so a client always knows which over to send.

Requests about matches are limited per address to 300 a second, with bursts of up to 1,500 for a crowd arriving together, and WebSockets to 500 open per address (`429` with `Retry-After`). For a load test from one machine, raise `READS_PER_SECOND` and `SOCKETS_PER_ADDRESS`.

**First over of a match.** The demo's next match starts seconds after the current one ends, so its first over opens early: during the second innings, `state.nextMatchOver` is `{"cycle": <next>, "innings": 1, "over": 0}`. Send that `cycle` to predict it. Without `cycle`, a prediction always means the match being played, so `innings 1, over 0` stays locked once it has started.

## Installation & Environment Setup

### Prerequisites
- Node.js >= 20.12
- PostgreSQL database (local or hosted, e.g., Aiven/Neon/Supabase)
- Optional: Redis (`REDIS_URL`) for multi-instance WebSocket fan-out and shared chat rate limiting
- Optional: LLM API key (Amazon Bedrock, Gemini OpenAI-compatible, or Groq) for live AI commentary, summaries, moderation, and Ask the Match

### 1. Install dependencies

```bash
npm ci --prefix server
npm ci --prefix client
```

### 2. Environment variables

Copy `.env.example` to `.env`, in the root of the repo, and fill in `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD`. The server reads that file when it starts; a variable that is already set wins. (Never commit `.env`. For a Postgres on your own machine: run `createdb krikbuzz` and use `postgres://user:password@localhost:5432/krikbuzz`, without `sslmode`. The tables are made at the first start.)

```bash
cp .env.example .env
```

Key environment variables (see `.env.example` for all options):

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string (`postgres://...`) |
| `DATABASE_CA` | Recommended (prod) | Provider CA certificate PEM for full TLS verification |
| `JWT_SECRET` | Yes (prod: 32+ chars) | Secret used to sign Bearer JWT tokens |
| `ADMIN_EMAIL` | Optional | Seeded admin login email (default `admin@krikbuzz.dev`) |
| `ADMIN_PASSWORD` | Yes (prod: 10+ chars) | Password for seeded admin account |
| `PORT` | Optional | HTTP + WebSocket port (default `8080`) |
| `COMMENTARY_ONLY_WHEN_WATCHED` | Optional | `true` by default: AI commentary is only written while someone is watching. The last two overs are filled in when a fan arrives. `false` writes it for every ball, day and night |
| `REDIS_URL` | Optional | Redis URL for multi-instance pub/sub & shared rate limiting |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | Optional | Primary OpenAI-compatible LLM provider (e.g., Gemini) |
| `LLM2_BASE_URL` / `LLM2_API_KEY` / `LLM2_MODEL` | Optional | Optional fallback OpenAI-compatible provider (e.g., Groq) |
| `BEDROCK_API_KEY` / `BEDROCK_REGION` / `BEDROCK_MODEL` | Optional | Optional Amazon Bedrock Converse provider (default Nova Micro). `BEDROCK_REGION` must be the region your AWS account is allowed to use: accounts made with the new AWS sign-up are tied to one home region, and API keys get HTTP 403 (`explicit deny in a service control policy`) elsewhere. The live site uses `ap-southeast-2` |
| `LLM_DAILY_BUDGET` / `LLM_USER_RESERVE` | Optional | Daily call cap for the OpenAI-compatible provider (default `400`), and the share of every provider's cap kept for Ask and moderation (default `0.3`) |
| `LLM_MODERATION_RESERVE` | Optional | The part of that share only chat moderation may use (default `0.15`), so a flood of questions can't switch it off |
| `DB_POOL_MAX` / `DB_FEED_POOL` | Optional | Database connections for fans (default `4`) and for the simulator alone (default `2`) |
| `READS_PER_SECOND` / `SOCKETS_PER_ADDRESS` | Optional | Limits per address (default `300`, with bursts of 5 times that, and `500`) |
| `BALL_INTERVAL_MS` | Optional | Demo simulator interval in ms (default `2800`, capped at `2900` so a ball always comes within 3 s) |
| `DEMO_OVERS` | Optional | Overs per innings for the demo match (default `10`) |
| `PUBLIC_URL` | Optional | Public URL for self keep-alive pings |

Without LLM keys, the server automatically uses template commentary and deterministic scorecard-based Ask answers.

### 3. Local development

Run backend and frontend in separate terminals:

```bash
# Terminal 1: API + WebSocket hub + ball simulator on :8080
cd server && npm run dev

# Terminal 2: Vite dev server on :5173 (proxies /api and /ws to :8080)
cd client && npm run dev
```

### 4. Production build & start

From the repository root:

```bash
npm run build   # installs dependencies and builds client/dist + server/dist
npm start       # runs node server/dist/index.js (serves API, /ws, and client/dist)
```

Alternatively with Docker:

```bash
docker build -t krikbuzz-live .
docker run -p 8080:8080 --env-file .env krikbuzz-live
```

## Frontend (`client/src/`)

| Home (desktop) | Live (phone) | Scorecard (phone) |
|---|---|---|
| ![Home](docs/screenshots/home-desktop.png) | ![Live](docs/screenshots/live-phone.png) | ![Scorecard](docs/screenshots/scorecard-phone.png) |

- **Design system:** `styles/tokens.css` (near-black `#080C13` surfaces, lime `#B5D334` only for active and selected states, red `#F05A67` only for live and wickets), `styles/components.css`, `styles/layout.css`. Sections are separated by hairlines and type, not boxes. Manrope headings, Inter text, JetBrains Mono numbers with tabular figures. Fonts are bundled, so the offline scorecard keeps them.
- **Pages:** a hash router (`hooks/useRoute.ts`, no dependency): `#/` is Home, `#/match/<id>/<tab>` is the match centre. The back button works, and an unknown match shows a "Match not found" page. An error boundary catches render errors.
- **Team identity:** `components/ui/TeamAvatar.tsx` draws each team's badge: a shield in the team's colour with its initial and a symbol. The teams are fictional and so are the badges.
- **One connection, no request per ball (`hooks/useLiveMatch.ts`):** a page opens with one request for the match and its balls. After that the socket brings each ball and the browser works out the score itself, with the *same* `cricket/scorecard.ts` the server runs. It uses its own score only when it holds every ball of the match and it equals the score the server sent with the ball; otherwise it asks the server.
- **Live reliability (`useMatchSocket.ts`):**
  - If the socket is down, or no ball has arrived for 8 s, it polls `/balls?since=&after=` every second. The reply brings the new balls and everything else a socket would have sent (chat, points, commentary, summaries), and all of it goes through the same code. So on an office network that blocks WebSockets nothing is missing, and such a page uses about 3 MB an hour.
  - `since` is the end of the unbroken run of balls received (`SeqTracker`), never the newest ball the server mentions. If a ball is missing, it's asked for again, so a slow or lossy network can delay a ball but not lose it.
  - It catches up the moment a backgrounded tab becomes visible.
  - Retries back off at 1 s, 2 s, 4 s … up to 15 s, with jitter. Close code 1012 means the server is being replaced, so the page reconnects within a second.
  - The badge says **Live** while updates arrive, whether over the socket or, on a network that blocks sockets, once a second. After 6 s without one it says **Reconnecting**, and after 15 s (or at once if the device goes offline) **Offline · saved score**, with the time of the last update and a Retry button. While it lives on polling, a small note next to it says **1 s updates**. The page saves the match it shows every 10 s and again the moment the connection goes, so the offline scorecard is what was on screen.
  - After a break of 10 s or more the page says what the fan missed: "You missed 14 balls: 1 wicket, 2 fours. Your pick on over 5: +10 points." To see it, turn Wi-Fi off for 20 seconds.
  - If the page can't open because the server is busy or restarting, it keeps trying by itself.
- **Walkthrough helpers:** `?debug=1` shows how long each ball took to arrive (last and 95%), corrected for the difference between the two clocks.

- **Chat box (`hooks/useChatBox.ts`):** each message is checked before anybody sees it, which takes a moment. So it leaves the box at once and stands in the list as "Checking…". Messages go one after another, in the order they were written, and one that is turned down stays there with the reason and a way to edit it or try again. What was typed, sent and asked is kept when the fan changes tabs.

## Test data never reaches fans

- Our automated tests sign up with one reserved domain, `@contract.test`. Only those accounts are hidden from the `demo` leaderboard and chat; every other address is a real fan, including `test.io` or `test.dev`.
- Test matches are removed after 24 hours and those accounts after an hour, by an hourly clean-up. Outside production, the tests also clean up after themselves through `POST /api/admin/purge-test-data`; in production that route doesn't exist.
- `GET /api/matches` returns only `demo` to fans. Admin test matches are listed for admins only.
- CI runs the tests against a throwaway Postgres service, never the production database.
- The `smoke` workflow checks the live site: health responds, exactly one match is listed, and `lastSeq` rises within 6 s. A failed run emails the repo owner. It is set to run every 30 minutes, but GitHub runs scheduled workflows when it has room: from 21 to 23 December that was 8 times.

## Known limits

- **One server bowls at a time.** A Postgres advisory lock picks the instance that drives the demo. During a deploy Render runs the old and new servers side by side for a minute or more: as soon as fans reach the new one it asks for the match, and the old one hands it over and sends its own fans across. After a crash or restart the match carries on from its stored balls, and overs that had just finished still get their points.
- **What breaks first at 100k fans:** the database connections did, at about 200, and that is fixed. Next is one Node process writing to every socket. See `ARCHITECTURE.md`.
- **Free hosting:** free hosts sleep after 15 minutes without a request. The server requests its own public address every 5 minutes, which has kept it awake: between two checks on 22 and 23 December it bowled 34,133 balls in 26.5 hours, one every 2.8 seconds. The two scheduled workflows are a backup, not a guarantee, because GitHub runs them late.
- **AI commentary isn't guaranteed for every ball, and a line can still be odd.** A ball gets an AI line when a fan is watching, the provider answers, and one of the lines the model writes for it is good enough: it says nothing the ball can't confirm (`ai/commentary-check.ts`: right runs and dismissal, only the people involved, no milestones, other balls, dropped catches or kind of delivery, no cut to mid-on), and every part of it is put together like one that was read and approved (`ai/commentary-familiar.ts`). After three tries, or four for a wicket, a four or a six, the ball gets one of 320 lines written in advance, without the AI label. How good that is was measured by reading the live commentary line by line. On 25 Dec, of the last 211 AI lines in a row none said anything untrue about its ball, and two were a little odd ("Mehta dabs it carefully, and square leg has to dive to stop it"). Of 295 by the version before, one sent the ball two ways at once and seven were odd. All ten are tests now. The day before, with lines less than half as long, 3 of 282 were wrong and 10 clumsy. 99% of the balls had an AI line, 0.6 s after the ball (median; 95% within 1.5 s). It can't change the score, and the admin panel shows how many lines came from where and the last ones turned down.
- **AI budget:** past the daily LLM cap, commentary falls back to template lines and Ask answers only the questions its code understands. Ask's numbers always come from the stored balls; the AI never writes them.
- **Ask covers a fixed set of facts**, in many wordings, in English, Hinglish and simple Hindi. Anything it can't fully understand gets "I don't understand that question yet" rather than an approximate answer. So some fair questions still go unanswered: on the last list of 70 it had never seen, it answered 49 before I fixed the rest. Answers are in English.
- **Moderation rules cover English, Hindi (both scripts) and a few Tamil and Telugu words, and no list of rules is complete.** Display names are checked by these rules only, not by the AI, which takes real surnames for abuse. A fan called "Admin" or "Krikbuzz AI" is shown with "(fan)" after the name. On three lists of abusive messages written to get past them (194 in all), the rules alone stopped 88 at first sight, against 53 before. Those lists are tests now. What the rules let through is judged by the AI classifier, asked twice. If it doesn't answer, a message is held when it is aimed at a person or a group, or has a word or link in it that turns up in threats and spam; anything else is posted. On 60 abusive messages written for that case on 25 Dec, the rules blocked 15 and held 45; of 100 everyday ones none was blocked and 10 were held.

## Tests

```bash
cd server
npm test                                           # unit tests + contract tests against localhost:8080
TEST_BASE_URL=https://krikbuzz-live.onrender.com npx vitest run test/contract.test.ts   # same tests against production
```

- **Unit:** scorecard maths (wides, no-balls, byes, run outs), prediction scoring, the simulator plays valid matches, the batter on strike after every kind of ball in 200 matches, rate limits, free hits.
- **A second scorer (`second-scorer.test.ts`):** written from the laws of cricket and not from the project's own code. It scores 300 matches again from the raw balls, and both must agree on every total, over, strike, figure and result. (Run once over 1,500 matches and 137,192 balls: no difference.)
- **Ask (`ask.test.ts`):** 700 fair questions and 80 it can't answer, at three stages of a match, 41 in Hindi script or Hinglish that must get the same answer as in English, and every wicket, head-to-head, over and count checked against an independent count over 60 random matches. A fake AI that lies, and rewordings the real model got wrong.
- **Commentary (`commentary.test.ts`) and summaries (`grounding.test.ts`):** 6,215 lines in all, true and false, for each kind of ball. 5,893 are what the real model wrote on the live site, read one by one and marked (`test/fixtures/nova-lines.txt` and `live-lines*.txt`); 322 were written to get past the checks (`commentary-lines.txt`). `npm run learn` turns the approved ones into what commentary should sound like, and a test fails if that was forgotten. The facts behind the lines (`commentary-facts.test.ts`), over 20,000 of them, are compared with a count made by other code. Summaries are tried with everybody else's figures over 40 matches, and with opinions, stories and swapped teams over 60.
- **Moderation (`moderation.test.ts`):** 1098 messages in English, Hinglish and Hindi script (`test/fixtures/chat.txt`), 379 to block, 60 that must at least wait while the AI is silent, and 652 of fan talk and everyday chat that must pass, with the AI off. `llm.test.ts` covers the AI being rate limited, down or refused, and what is held then.
- **Page files (`page-files.test.ts`):** compressed copies unpack to the same file, browsers that can't unpack them get the plain one, and the service worker is never cached for good.
- **Display names (`names.test.ts`):** abuse that must be refused, also run together or in look-alike letters, and real names that must not be (Randive, Chodankar, Wankhede).
- **Broken on purpose (`server.test.ts`):** real servers with failing database writes, dropped connections, a database that goes away or is far away, 150 fans polling, opening the page and predicting together, one address asking for too much, two servers during a deploy, SIGTERM, a crash before an over is scored, and `/simulate` while a match ends. No ball may be lost, repeated or late.
- **Redis (`redis.test.ts`):** two servers sharing balls, chat and the chat limit, with Redis connections dropping and Redis away.
- **Contract:** every required endpoint, 50 concurrent WebSocket clients receiving every ball within 1 s, contiguous reconnect replay, prediction lock and duplicate rules, chat 422/429, admin-only simulate.
- **Deterministic match (admin-driven):** 5 simultaneous predictions for one over → exactly one accepted; lock on the first ball; points after the over are exactly 10/3/0; the scorecard equals the sum of stored balls; seq is gap-free; a finished match rejects more balls; recent reconnects are served from the memory cache.
- **Client:** the browser's score equals the server's after every ball of three matches, a pick is settled by the server's own rule after every ball of a match, no ball lost when replies arrive late or out of order, what is said after a break, every suggested question has an answer at any point of a match, how an answer is read aloud, where a click on a wicket alert leads (the service worker included), backoff (1 s → 15 s), ball labels (`cd client && npm test`).
- **Clean-up:** a contract test asserts fans see only `demo` and no test accounts on the leaderboard.
- **On every push:** the `ci` workflow runs all of this, contract and socket tests included, against a throwaway Postgres and Redis.
- **Against the live link:** the [live-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml) runs the full contract suite on the deployed site from GitHub's servers. After a push it first waits until that version is live (the `X-Commit` header of `/api/health`). On 24 Dec it passed all 36 tests in every run, with each ball reaching 50 WebSocket clients within 30 ms of one another. One of them can only be tried there: insults in French, Spanish and German, which no rule of mine knows, sent to a private test match. The AI refused all three. (On 23 Dec one test failed: a broken address got a 520 from Render's network, before this server saw it. That test now judges only this server's own answers.)
- **Commentary, read by eye:** `commentary-sample.yml` prints some minutes of the live commentary, because a test can say that a line fits the ball, not that it is good. With `lab 200` it bowls 200 balls of a private match instead and prints every line the model wrote for them, shown or not, with the verdict.

### Bonus features on the live site

No unit test can show that these three work, so the [bonus-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/bonus-check.yml) tries them in a real Chrome on the live site, on a machine with a screen, a mouse, a microphone and a speaker. On 24 Dec, in Chrome 159:

| What was done | What happened |
|---|---|
| "Who is the top scorer?" spoken into the microphone, then the same question in Hindi | Heard both times, answered on the screen, and read aloud (3 to 7 s of speech came out of the speaker) |
| Alerts turned on, and the site closed in every tab | The next three wickets were on the screen 0.2 to 0.3 s after the ball. A click on an alert opened the match |
| Scorecard opened, network cut, page loaded again | The same score and the full scorecard, marked "Offline · saved score" |

![A wicket alert from Chrome, with the site closed](docs/screenshots/wicket-alert.png)

### Measured

On 23 Dec, on one 2-core machine that also ran the database and all the fans. The database was made to answer 40 ms away, as it would be between two cities, and the demo bowled its normal ball every 2.8 s. "Before" is the version of that morning.

| Fans, all at the same moment | Before | Now |
|---|---|---|
| 50 / 1,000 / 3,000 watching over WebSockets | slowest ball 235 ms / 253 ms / not run | slowest ball 25 / 57 / 81 ms |
| 200 open the page | no ball for 12 s, 479 of 600 requests failed | balls on time, slowest page 0.3 s |
| 1,000 open the page | not run | balls on time, slowest page 1.3 s |
| 200 poll once a second | balls up to 4.3 s late | balls on time, no errors |
| 1,000 poll once a second | not run | balls on time, no errors in 24,988 requests |
| 200 predict the same over | next ball 15 s late, answers after up to 15 s | ball on time, slowest answer 0.3 s |
| 50 sign up | everything else waits up to 3.3 s | everything else waits up to 0.1 s |

"On time" means within 30 ms of being stored; about 20 ms of that is the way back from the database. In 50 real browser pages on the same two cores, a new score was on screen 0.2 s after the server sent it (median; 95% within 0.4 s, the slowest 1.1 s, over three runs on 24 Dec; the day before it was 0.3, 0.6 and 2 s), and the pages made no API requests while watching. One ball costs a phone-sized page 34 ms of work on this machine, and 102 ms with the processor slowed to a quarter; it was 134 and 426 ms before the chat and the commentary list stopped being drawn again at every ball.

Render's free server has [a tenth of a CPU and runs as one instance](https://render.com/docs/scaling). With the same CPU limit set on this machine, 500 WebSocket fans got every ball within 40 ms, 200 polling fans got no errors and no ball more than 1.9 s late, and 200 people opening the page together all got it within 3.6 s. The internet adds its own delay on top.

## Deploy (free, no credit card)

| Piece | Service (free plan) | Why |
|---|---|---|
| App (API + WebSockets + React) | **Render** free web service, Docker, `render.yaml` | Persistent Node process (the simulator never stops), WebSockets, HTTPS, auto-deploy on push |
| Database | **Aiven for PostgreSQL** free, region `do-blr` (Bangalore) | Always on, no expiry, 1 GB, TLS |
| AI | **Gemini** (OpenAI-compatible endpoint), optional Groq fallback | Free tier; a daily call budget keeps us inside it. The live site asks **Amazon Bedrock** first, paid from AWS credits, so that every ball gets an AI line |
| Keep-alive | The server pings its own public URL every 5 min, plus `.github/workflows/keepalive.yml` | Render's free plan sleeps after 15 min without inbound traffic; the demo must stay live |
| Live verification | `.github/workflows/live-check.yml` | Runs the full contract suite (50 WebSocket clients, replay, predictions…) against the live link |

**Why not serverless (e.g. Vercel)?** The always-live simulator and long-lived WebSocket fan-out need a process that never stops. Serverless functions end when their time limit runs out, and reconnecting clients can land on a different instance.

**Free-tier limits I designed around**
- **Render** gives 750 free instance hours per month, enough for one service running 24/7. Keep it the only free service in your Render workspace.
- **Render's free plan also includes [5 GB of outbound traffic a month](https://render.com/docs/outbound-bandwidth).** Everything the server sends counts: pages, live updates, writes to Postgres and requests to the AI. Without a payment method, going over it stops the site until the next month. Measured on 23 Dec: the match alone sends 0.4 GB a month to the database (it was 1 GB), a first visit about 0.35 MB, and an hour that somebody is watching about 6 MB, most of it the AI's requests. To stay inside it, a tab that is in the background for 5 minutes, or untouched for an hour, pauses until the fan is back; page files go out compressed and are kept by the browser; and the AI has a daily cap. Check Billing in the Render dashboard now and then.
- **Commentary for every ball** runs on Amazon Bedrock (Nova Micro) when `BEDROCK_API_KEY` is set: every ball watched by at least one fan gets an AI line, checked by a guardrail (99 in 100 of them on 25 Dec; the rest get a written one). Without Bedrock, free tiers allow only a few hundred calls a day, so commentary falls back to AI for wickets, fours and sixes and a template line for other balls. `LLM_DAILY_BUDGET` caps calls per day and reserves a share for Ask and moderation. Past the cap, everything falls back to deterministic code. `GET /api/admin/stats` shows today's usage.
- **Aiven's database stays small:** old demo cycles are pruned (`KEEP_CYCLES`), and the app uses 6 connections, 12 while two servers overlap during a deploy, of the plan's 20.

**Security:** no secrets in the repo; they are set only in the Render dashboard (`sync: false` in `render.yaml`). In production the server refuses to start with a weak `JWT_SECRET`, a weak `ADMIN_PASSWORD` or no `DATABASE_URL`. Postgres traffic is TLS, with full CA verification when `DATABASE_CA` is set. Passwords are hashed with bcrypt, away from the thread that serves the match.

**Steps**
1. **Aiven** (aiven.io): Create service → PostgreSQL → **Free plan** → DigitalOcean `do-blr`. When it's running, copy the **Service URI** and download **ca.pem**. Finish step 3 within a few hours: Aiven may power off a free service that gets no early use.
2. **Gemini** (aistudio.google.com): **Get API key**. Note the exact id of a **Flash-Lite** model from AI Studio's model list.
3. **Render** (dashboard.render.com, sign in with GitHub): **New → Blueprint** → pick this repo. Render reads `render.yaml` and asks for:
   - `DATABASE_URL` = the Aiven Service URI
   - `DATABASE_CA` = the full contents of `ca.pem`
   - `ADMIN_PASSWORD` = the admin password from *Test logins*
   - `LLM_API_KEY` = the Gemini key
   - `LLM_MODEL` = the model id

   `JWT_SECRET` is generated for you. Click **Apply** and wait for the deploy to show **Live**.
4. **GitHub** → this repo → Settings → Secrets and variables → Actions:
   - Under **Variables**, add `APP_URL` = `https://krikbuzz-live.onrender.com`.
   - Under **Secrets**, add `ADMIN_PASSWORD` (same as on Render).
5. **Verify:**
   - Open `https://krikbuzz-live.onrender.com/api/health` in an incognito window. It should return `{"status":"ok"}`.
   - Go to **Actions → live-check → Run workflow**. All tests should pass.

## AI usage log

| Date | Where | Tool | What the AI produced | What I checked / changed myself |
|---|---|---|---|---|
| 21 Dec (morning) | Server, client, tests, docs, deployment | Claude | First working version: scorecard maths, WebSocket hub with replay, predictions, chat, guardrails, Render setup | Deployed it on Render and Aiven, then used the live site and listed what didn't work |
| 21 Dec (midday) | Frontend | Claude | Two redesigns from my design briefs, plus the logo I supplied | Decided the look (dark, lime, editorial, jersey icons). Reported alerts not working, missing spacing, uneven team icons, the off-centre nav, and a demo that ran too fast |
| 21 Dec (afternoon) | Live reliability, Ask, commentary | Claude | Polling fallback, squad-aware Ask, number guard, match resumes after a restart | Tested each deploy and reported bugs: commentary stuck after switching tabs, "1 wickets", wrong answers about wickets, the match resetting |
| 22 Dec | AI commentary | Claude | Found that Bedrock refused every call because of the AWS region | Found the 403s in the Render logs, and approved the region change |
| 22 Dec | Review fixes | Claude | WebSocket crash, moderation, Ask rewrite, lost balls, strike, login limits, and their tests | Had the app reviewed and sent the findings to be fixed |
| 22 Dec | Second review and design list | Claude | Score worked out in the browser, hand-over between servers, stricter commentary checks, wider Ask, new badges and scoreboard, and their tests | Had the app reviewed again and sent the findings and 29 design changes |
| 22 Dec (evening) | Checks on the live site | Claude | Found nonsense AI lines, a flickering Live badge and a wrong Hinglish answer on the live site, and fixed them with tests | Deployed the previous version and asked for the check |
| 23 Dec | Two more reviews | Claude | Match served from memory, picks saved in groups, moderation rules with a held message, wider Ask, stricter commentary and summary checks, native bcrypt, "You missed 14 balls", 18 lint warnings, and their tests | Had the app reviewed twice more, sent the findings, and asked for each one to be fixed and tested |
| 23 Dec (evening) | Fixes from an audit of the live site | Claude | Moderated display names, commentary checks for fours, wides and byes, an innings summary that no longer repeats its highlights, day headings in chat, chat that opens on the newest message on phones, earlier commentary on Home, a leaderboard button on phones, and their tests | Asked for the audit of the live site, and for what it found to be fixed |
| 23 Dec (night) | Traffic limit and commentary wording | Claude | Pausing tabs nobody uses, compressed page files, smaller database and AI requests, checks for more false commentary lines, synonyms for repeated words, and their tests | Asked for another check of the live site for problems |
| 23 Dec (late) | A failed live check | Claude | Traced the failed test to Render's network, corrected the test, made the check wait for the new version, more commentary rules from lines read on the live site, and their tests | Ran the live check after deploying, and sent the failure |
| 24 Dec | Twenty rounds of review | Claude | One area checked in depth each round, on a fresh clone and on the live site: `.env` read at start, commentary limited to plain cricket words, yes/no answers in Ask, a second scorer written from the laws, tests that kill the database, Redis and the bowling server | Asked for the rounds, and let the fixes be pushed as they were made |
| 24 Dec (evening) | What the last review left open | Claude | Commentary chosen from five lines and read on the live site after each change, a live test of the AI's moderation, a quarter of the page work per ball, spoken answers, alerts that open the match, a check of the bonus features in a real Chrome, and their tests | Asked for the points the review left open to be resolved |
| 25 Dec | A fourth review | Claude | Chat, points and commentary over HTTP where sockets are blocked, a chat box that queues messages, answers that stay in Ask, live admin numbers, a deploy hand-over that can't be missed, commentary twice as long (the model says a written line again in its own way, and code adds a fact from the scorecard), and their tests | Had the app reviewed a fourth time and sent the findings; noticed the failed runs on GitHub; asked for longer commentary and for everything to stay free |

Bugs found along the way, worth knowing for the walkthrough:
- `findPlayer` matched a one-letter player name inside "many", so the name match now needs word boundaries.
- The moderation blocklist missed spaced-out abuse ("f u c k"). Squashing the whole message to catch it produced false positives such as "this hit" → "shit", so now only runs of single letters are joined.
- A threat ("I will find where you live...") got through while the LLM was down, because moderation let messages through without the AI. Threats now have their own rules that don't need the LLM, and stored messages are checked again when chat loads.
- Bedrock returned 403 on every call because the app called `us-east-1` while the AWS account is tied to Sydney. Setting `BEDROCK_REGION` fixed it.
- Nova Micro described dropped catches on plain dot balls. The guardrail now rejects events the ball record can't contain, and the prompt states each ball's result in words.
- The review of 22 Dec found that one malformed WebSocket request could stop the server: `new URL()` threw outside a `try`, and an early bad frame raised an `error` event before a listener was attached. The listeners now go on first, and a test repeats it.
- "How many runs did Virat Kohli score?" got the team's score, because words Ask didn't know were ignored. Now every word must be understood, and the AI only rephrases questions.
- On a slow network the page asked for balls after the newest one the server mentioned, skipping any still on their way. `since` now only moves when balls arrive.
- The scoreboard guessed who was on strike after a wicket. It now follows the batting order.
- When commentary hit the AI provider's rate limit, chat moderation was paused with it. Each kind of call now has its own pause.
- Every open page asked for the match again after every ball, which would have overloaded the database long before the sockets. Now nothing is requested per ball.
- As a container's main process, Node ignored the stop signal, so during a deploy the old server kept the match. It now hands the match over and exits.
- On a network that blocks WebSockets the score kept updating, but every retry flipped the badge from Live to Reconnecting. A retry no longer touches the badge; only missing updates do.
- "Gokul Rajan ne kitne run diye" (how many runs did he give) was answered with his batting, because "diye" was on the list of words to ignore.
- The AI wrote lines that were allowed but made no cricket sense, such as "chips it to the keeper, and just about manages a single". The checks now know where each shot goes and that a held ball is a catch.
- Opening a page and polling shared five database connections with the code that stores each ball, so 200 polling fans could stop the match. The same was true of 200 people predicting at once, which no review had found: each pick locked the match row the next ball was waiting for. Matches are now read from memory, and picks are saved together in one statement.
- 50 people signing up together froze the whole server for three seconds, because the JavaScript version of bcrypt hashes on the main thread. The native one doesn't.
- "I will find where you live" was fixed as a rule, but the same thought in other words got through when the AI didn't answer. More rules can't close that gap, so a message aimed at someone is now held if the AI gives no verdict.
- If an over ended while a fan was offline, their pick stayed "Pending" although the server had given the points, because the page only learned the result from a message it had missed. It now works the points out from the balls.
- "Give me a quick summary", one of the page's own suggestions, only worked when the AI reworded it. A test now asks every suggested question at every stage of a match.
- Display names went into chat and onto the leaderboard without any check, so an abusive one was accepted. They now follow the chat's rules, and an old account with such a name is shown as "Fan 108".
- On phones the chat opened on its oldest messages: the page scrolls there, not the list, and only the list was being scrolled.
- The live check failed with a 520, a code nothing here sends. The same address gave a 400 on my machine and a 520 on the live link every time, without this server's headers, so it came from the network in front of it. The test was asking the wrong one.
- The setup steps said to fill in `.env`, and nothing read that file. Every test had set the variables itself, so only following this README on a fresh clone showed it.
- The AI put a six "on the rooftop" and called a catch by a fielder "caught behind". Lists of forbidden phrases kept growing and never caught the next one, so commentary may now use only plain cricket words and the players' names. Of 87 balls in a row on the live site after that, 81 had an AI line and about 5 of those were still odd; before, about 1 line in 6 was.
- Asked for longer commentary, the small model wrote worse lines: only about a third of them sounded like a commentator. A bigger model would have cost money. A small one is good at changing a line, though, so it now gets five written ones that fit the ball and says each again in its own way, and code adds the numbers.
- Every ball formatted the time of every chat message again, and drew the whole commentary list again. On a slow phone that was almost half a second of work at every ball. A profiler showed it; no test would have.
- A click on a wicket alert opened the home page, not the match, and with the site already open it only brought that tab to the front. The unit tests used an address I had made up. A real Chrome clicking a real alert from the live site showed what the server really sent.
- On a network that blocks WebSockets only the balls arrived. The chat stood still, and your own message showed up only after a reload, because everything but the balls came over the socket alone. A polled reply now carries the rest too.
- While a chat message was being checked, the box ignored the next one and then emptied itself, so a quick typist lost words. Messages now wait in line where the fan can see them.
- During a deploy the new server asks the old one for the match when its first fan arrives. If that fan was faster than the new server's own start, the request was lost and nobody asked again. It showed up as a test that failed on GitHub now and then; slowing the start down on purpose made it fail every time. The server now keeps asking while it has fans.
- An environment variable called `BASE_URL` broke the contract tests, so the test URL is now read from `TEST_BASE_URL`.

## What I'd do next
Load-test at 10,000+ sockets on a paid server, answer in the fan's own language, and add per-fan notification preferences.
