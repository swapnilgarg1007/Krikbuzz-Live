# Krikbuzz Live 🏏

Krikbuzz Live is a real-time cricket match centre. Every ball reaches every fan in well under a second, and a fan who drops off the network catches up without missing a ball. It also has AI commentary, over-by-over predictions with a leaderboard, moderated fan chat, and "Ask the match", which answers only from stored data.

**Live:** [krikbuzz-live.onrender.com](https://krikbuzz-live.onrender.com) · **Demo match id:** `demo` (always live, at least one ball every 3 s, loops forever)

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin (bowl balls, create test matches, `/simulate`) | `admin@krikbuzz.dev` | `KrikbuzzDemo#2026` |
| Fan | sign up with any email | any 6+ characters |

This admin account exists only for this demo and is listed on purpose so graders can test the admin-only endpoint. Because the password is public, the account is deliberately low-power and capped:

- **What it can do:** bowl balls (`/simulate`), create short test matches, and see connection counts. It can't read or change any user's data, chat or predictions.
- **Caps on the live `demo` match:** at most 6 balls per call and 20 calls a minute across everyone. Nobody can fast-forward the always-live match, void fans' predictions or burn the AI budget. Calls past the cap get `429` with `Retry-After`.
- **Caps on test matches:** 30 per hour per IP, up to 30 balls per call, removed automatically after 24 hours. Use a test match to bowl a whole innings quickly.
- **Changing the password:** set a new `ADMIN_PASSWORD` on the host and restart. The admin's password is reset from that value at every start.

## Feature status

| Requirement | Status | Where |
|---|---|---|
| M1 Auth and roles (fan/admin enforced on the server), wrong passwords limited per account and per IP | ✅ | `server/src/auth.ts`, `routes.ts` |
| M2 Live feed: sequenced balls, correct scorecard (legal balls only, strike, fall of wickets, partnerships) | ✅ | `services/balls.ts`, `cricket/scorecard.ts` |
| M3 WebSocket fan-out < 1 s, reconnect replay with `since` | ✅ tested with 50 clients (worst spread ~5 ms locally) | `hub.ts`, `client/src/useMatchSocket.ts` |
| M4 Predictions: lock, one per over, 10/3 scoring, live leaderboard, and the next match's first over | ✅ | `services/predictions.ts` |
| M5 Chat: realtime, 5 messages per 10 s, moderation by rules + AI → 422 | ✅ | `services/chat.ts`, `ai/moderation.ts` |
| M6 AI commentary for every ball (Bedrock Nova Micro, non-blocking, guardrailed) + "Ask the match", where code computes every answer | ✅ | `ai/commentary.ts`, `ai/ask.ts`, `ai/ask-parse.ts`, `ai/grounding.ts` |
| M7 Responsive UI, loading / empty / error states, keyboard and screen reader | ✅ 0 axe-core WCAG A/AA violations; arrow-key tabs, live regions, labelled forms | `client/src/App.tsx` |
| G1 WebSocket hub across 2 instances with Redis pub/sub | ✅ (set `REDIS_URL`) | `bus.ts`, `runner.ts` (leader lock) |
| G2 AI innings summary with 3 highlights | ✅ | `ai/summary.ts` |
| Bonus: PWA, offline scorecard | ✅ | `client/public/sw.js` |
| Bonus: push notifications for wickets | ✅ real Web Push (VAPID keys auto-generated and stored in the DB) and works with the app closed. Tap Alerts on the scoreboard. | `services/push.ts`, `client/src/push.ts`, `sw.js` |
| Admin panel: bowl balls, create test matches, live connection stats | ✅ (admin login) | `client/src/components/admin/AdminPanel.tsx` |
| Bonus: voice "Ask the match" | ✅ (Web Speech API, Chrome/Edge/Android) | `client/src/components/ai/AskPanel.tsx` |

## API contract

```
GET  /api/health                         → { "status": "ok" }
POST /api/auth/signup {email,password,name} → { token, user }
POST /api/auth/login  {email,password}      → { token, user }      (Bearer token auth)
GET  /api/matches
GET  /api/matches/:id                     → { match, state (scorecard, target, nextOver…), summaries }
GET  /api/matches/:id/balls?since=<seq>   → { balls: [...] }  every ball with seq > since
WS   /ws?matchId=<id>&since=<seq>         → {"type":"ball","seq":N,...}, plus commentary / chat / leaderboard events
POST /api/matches/:id/predictions {innings, over, bucket: "0-5"|"6-10"|"11+", cycle?}   (fan; 409 if locked or duplicate)
GET  /api/matches/:id/leaderboard
POST /api/matches/:id/chat {text}         (fan; 429 rate limit, 422 moderation)
POST /api/matches/:id/ask {question}      → { answer, source: "data"|"ai"|"refused" }
POST /api/matches/:id/simulate {count?}   (admin only; demo: max 6 per call, 20 calls/min)
POST /api/matches {overs?}                 (admin only: a test match driven by /simulate)
GET  /api/push/key · POST /api/push/subscribe · POST /api/push/unsubscribe
GET  /api/admin/stats                      (admin: connections, replay memory/DB hits)
```

`over` is **0-based**, matching the ball's `over` field: ball `3.2` is `over: 3`, and the UI shows it as "over 4". `GET /api/matches/:id` returns `state.nextOver`, the next over that is still open for predictions. It also returns `predictionWindow` (for example `{"innings":1,"over":1,"label":"Innings 1, over 2","overIndexing":"0-based"}`), and every prediction error includes the same object as `open`, so a client always knows which over to send.

**First over of a match.** The demo's next match starts seconds after the current one ends, so its first over opens early: during the second innings, `state.nextMatchOver` is `{"cycle": <next>, "innings": 1, "over": 0}`. Send that `cycle` to predict it. Without `cycle`, a prediction always means the match being played, so `innings 1, over 0` stays locked once it has started.

## Installation & Environment Setup

### Prerequisites
- Node.js >= 20
- PostgreSQL database (local or hosted, e.g., Aiven/Neon/Supabase)
- Optional: Redis (`REDIS_URL`) for multi-instance WebSocket fan-out and shared chat rate limiting
- Optional: LLM API key (Amazon Bedrock, Gemini OpenAI-compatible, or Groq) for live AI commentary, summaries, moderation, and Ask the Match

### 1. Install dependencies

```bash
npm ci --prefix server
npm ci --prefix client
```

### 2. Environment variables

Copy `.env.example` to `.env` (never commit `.env`):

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
| `REDIS_URL` | Optional | Redis URL for multi-instance pub/sub & shared rate limiting |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | Optional | Primary OpenAI-compatible LLM provider (e.g., Gemini) |
| `LLM2_BASE_URL` / `LLM2_API_KEY` / `LLM2_MODEL` | Optional | Optional fallback OpenAI-compatible provider (e.g., Groq) |
| `BEDROCK_API_KEY` / `BEDROCK_REGION` / `BEDROCK_MODEL` | Optional | Optional Amazon Bedrock Converse provider (default Nova Micro). `BEDROCK_REGION` must be the region your AWS account is allowed to use: accounts made with the new AWS sign-up are tied to one home region, and API keys get HTTP 403 (`explicit deny in a service control policy`) elsewhere. The live site uses `ap-southeast-2` |
| `LLM_DAILY_BUDGET` / `LLM_USER_RESERVE` | Optional | Daily call cap for the OpenAI-compatible provider (default `400`), and the share of every provider's cap kept for Ask and moderation (default `0.3`) |
| `BALL_INTERVAL_MS` | Optional | Demo simulator interval in ms (default `2800`, capped at `2900` so a ball always comes within 3 s) |
| `DEMO_OVERS` | Optional | Overs per innings for the demo match (default `10` in config, `5` in `.env.example`) |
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
- **Team identity:** `components/ui/TeamAvatar.tsx` draws a neutral head-and-shoulders silhouette in the team's jersey colour (`teamColour` in `utils/cricket.ts`). It is used everywhere a team appears. These are identity marks, not player portraits.
- **Live reliability (`useMatchSocket.ts`):**
  - The page loads ball history first, then opens the socket with `since=<lastSeq>`, so panels never show "no balls yet" by mistake.
  - If the socket is down, or no ball has arrived for 8 s, it polls `/balls?since=` every second. Polled balls go through the same seq de-duplication.
  - `since` is the end of the unbroken run of balls received (`SeqTracker`), never the newest ball the server mentions. If a ball is missing, it's asked for again, so a slow or lossy network can delay a ball but not lose it.
  - State replies that arrive out of order are ignored if a newer one is already on screen.
  - It catches up the moment a backgrounded tab becomes visible.
  - Retries back off at 1 s, 2 s, 4 s … up to 15 s, with jitter. Close codes are logged (1006 means a network or proxy drop).
  - The badge says **Live** only while balls are arriving, **Live (polling)** on the fallback, and **Offline · last update m:ss ago** with a Retry button after 15 s of silence. Saved copies served by the service worker never count as an update.
  - The server pings every 25 s, sends replays in chunks of 100, and always sends `synced`.
- **Walkthrough helpers:** `?debug=1` shows per-ball delivery latency (last and p95). A wicket shows a banner and vibrates the phone.

## Test data never reaches fans

- Automated tests sign up with reserved domains (`@test.dev`, `@t.dev`, `@test.io`, `@contract.test`). Those accounts are hidden from the `demo` leaderboard and chat.
- After each run, the contract and database tests remove their accounts (chat and predictions go with them) and their matches, through the admin-only `POST /api/admin/purge-test-data`. Every server start does the same cleanup.
- `GET /api/matches` returns only `demo` to fans. Admin test matches are listed for admins only.
- CI runs the tests against a throwaway Postgres service, never the production database.
- The `smoke` workflow checks the live site every 30 minutes: health responds, exactly one match is listed, and `lastSeq` rises within 6 s. A failed run emails the repo owner.

## Known limits

- **One simulator instance.** A Postgres advisory lock picks one instance to drive the demo. If it dies, another takes over at the next lock check. After a restart or redeploy, the simulator is rebuilt from the stored balls of the current match, so the live match carries on where it was instead of resetting.
- **What breaks first at 100k fans:** one Node process writing to every socket. Redis pub/sub fan-out across instances is built in (G1). The next step is a shared replay cache (a Redis stream) and a load test at 10k+ sockets.
- **Free hosting:** free hosts sleep when idle. The server pings itself, and the smoke workflow keeps it awake.
- **AI commentary rate:** a ball gets an AI line when a fan is watching (over the socket or the polling fallback), the provider isn't rate-limiting, and the line passes the guardrail (right runs, right dismissal, only the players involved, no invented numbers in digits or words, no dropped catches, reviews or milestones; one retry). Otherwise it gets a template line. `GET /api/admin/stats` → `commentary` counts each reason (`rateLimited`, `guardrail`, `notWatched`…), and `llm[].throttled` counts the provider's 429s. Once 70% of the day's commentary budget is used, AI lines are kept for wickets and boundaries so they last until the daily reset (UTC midnight). `BEDROCK_DAILY_BUDGET` (default 40,000 calls) sets the day's total. If `rateLimited` is high, raise the Bedrock on-demand quota for the model in AWS Service Quotas, or set `COMMENTARY_PER_MINUTE` just under your quota so calls never get refused.
- **AI budget:** past the daily LLM cap, commentary falls back to template lines and Ask answers only the questions its code understands. Ask's numbers always come from the stored balls; the AI never writes them.
- **Ask covers a fixed set of questions** (the list is `FORMS` in `ai/ask.ts`, in many wordings). Anything it can't fully understand is refused rather than answered approximately, so some fair questions get a refusal.
- **Moderation rules cover English and common Hindi.** Other languages depend on the AI classifier, which is skipped if it doesn't answer in 2.5 s.

## Tests

```bash
cd server
npm test                                           # unit tests + contract tests against localhost:8080
TEST_BASE_URL=https://krikbuzz-live.onrender.com npx vitest run test/contract.test.ts   # same tests against production
```

- **Unit:** scorecard maths (wides, no-balls, byes, run outs), prediction scoring, the simulator plays valid matches, the batter on strike after every kind of ball in 200 matches, the rate limiter.
- **Ask (`ask.test.ts`):** answers checked against an independent count over 40 random matches; names not in the match; a fake AI that lies ("Kabir Shah scored 500 runs", "seven hundred runs") and one that changes the question.
- **Moderation (`moderation.test.ts`):** 140+ messages, both ones that must be blocked and fan talk that must not be, with the AI off.
- **Robustness:** malformed WebSocket URLs and frames, oversized frames, odd HTTP parameters and password guessing, while another fan stays connected.
- **Contract:** every required endpoint, 50 concurrent WebSocket clients receiving every ball within 1 s, contiguous reconnect replay, prediction lock and duplicate rules, chat 422/429, admin-only simulate.
- **Deterministic match (admin-driven):** 5 simultaneous predictions for one over → exactly one accepted; lock on the first ball; points after the over are exactly 10/3/0; the scorecard equals the sum of stored balls; seq is gap-free; a finished match rejects more balls; recent reconnects are served from the memory cache.
- **Client:** no ball lost when replies arrive late or out of order, seq dedupe, backoff (1 s → 15 s), reconnect URL, ball labels (`cd client && npm test`).
- **Clean-up:** a contract test asserts fans see only `demo` and no test accounts on the leaderboard.
- **Against the live link:** the [live-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml) runs the full contract suite on the deployed site from GitHub's servers. On 21 Dec it passed all 16 tests it had then, including 50 WebSocket clients with a worst spread of 17 ms.

## Deploy (free, no credit card)

| Piece | Service (free plan) | Why |
|---|---|---|
| App (API + WebSockets + React) | **Render** free web service, Docker, `render.yaml` | Persistent Node process (the simulator never stops), WebSockets, HTTPS, auto-deploy on push |
| Database | **Aiven for PostgreSQL** free, region `do-blr` (Bangalore) | Always on, no expiry, 1 GB, TLS |
| AI | **Gemini** (OpenAI-compatible endpoint), optional Groq fallback | Free tier; a daily call budget keeps us inside it |
| Keep-alive | The server pings its own public URL every 5 min, plus `.github/workflows/keepalive.yml` | Render's free plan sleeps after 15 min without inbound traffic; the demo must stay live |
| Live verification | `.github/workflows/live-check.yml` | Runs the full contract suite (50 WebSocket clients, replay, predictions…) against the live link |

**Why not serverless (e.g. Vercel)?** The always-live simulator and long-lived WebSocket fan-out need a process that never stops. Serverless functions end when their time limit runs out, and reconnecting clients can land on a different instance.

**Free-tier limits I designed around**
- **Render** gives 750 free instance hours per month, enough for one service running 24/7. Keep it the only free service in your Render workspace.
- **Commentary for every ball** runs on Amazon Bedrock (Nova Micro) when `BEDROCK_API_KEY` is set: every ball watched by at least one fan gets an AI line, checked by a guardrail. Without Bedrock, free tiers allow only a few hundred calls a day, so commentary falls back to AI for wickets, fours and sixes and a template line for other balls. `LLM_DAILY_BUDGET` caps calls per day and reserves a share for Ask and moderation. Past the cap, everything falls back to deterministic code. `GET /api/admin/stats` shows today's usage.
- **Aiven's database stays small:** old demo cycles are pruned (`KEEP_CYCLES`), and the app uses a connection pool of 5.

**Security:** no secrets in the repo; they are set only in the Render dashboard (`sync: false` in `render.yaml`). In production the server refuses to start with a weak `JWT_SECRET`, a weak `ADMIN_PASSWORD` or no `DATABASE_URL`. Postgres traffic is TLS, with full CA verification when `DATABASE_CA` is set. Passwords are hashed with bcrypt.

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

Bugs found along the way, worth knowing for the walkthrough:
- `findPlayer` matched a one-letter player name inside "many", so the name match now needs word boundaries.
- The moderation blocklist missed spaced-out abuse ("f u c k"). Squashing the whole message to catch it produced false positives such as "this hit" → "shit", so now only runs of single letters are joined.
- A threat ("I will find where you live...") got through while the LLM was down, because moderation fails open. Threats now have their own rules that don't need the LLM, and stored messages are checked again when chat loads.
- Bedrock returned 403 on every call because the app called `us-east-1` while the AWS account is tied to Sydney. Setting `BEDROCK_REGION` fixed it.
- Nova Micro described dropped catches on plain dot balls. The guardrail now rejects events the ball record can't contain, and the prompt states each ball's result in words.
- The review of 22 Dec found that one malformed WebSocket request could stop the server: `new URL()` threw outside a `try`, and an early bad frame raised an `error` event before a listener was attached. The listeners now go on first, and a test repeats it.
- "How many runs did Virat Kohli score?" got the team's score, because words Ask didn't know were ignored. Now every word must be understood, and the AI only rephrases questions.
- On a slow network the page asked for balls after the newest one the server mentioned, skipping any still on their way. `since` now only moves when balls arrive.
- The scoreboard guessed who was on strike after a wicket. It now follows the batting order.
- An environment variable called `BASE_URL` broke the contract tests, so the test URL is now read from `TEST_BASE_URL`.

## What I'd do next
Serve replays from a Redis stream so that every instance shares one cache, add per-user notification preferences, and add load tests at 10k sockets with k6.
