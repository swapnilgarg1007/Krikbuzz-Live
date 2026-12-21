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
| M1 Auth and roles (fan/admin enforced on the server) | ✅ | `server/src/auth.ts` |
| M2 Live feed: sequenced balls, correct scorecard (legal balls only) | ✅ | `services/balls.ts`, `cricket/scorecard.ts` |
| M3 WebSocket fan-out < 1 s, reconnect replay with `since` | ✅ tested with 50 clients (worst spread ~5 ms locally) | `hub.ts`, `client/src/useMatchSocket.ts` |
| M4 Predictions: lock, one per over, 10/3 scoring, live leaderboard | ✅ | `services/predictions.ts` |
| M5 Chat: realtime, 5 messages per 10 s, AI moderation → 422 | ✅ | `services/chat.ts`, `ai/moderation.ts` |
| M6 AI commentary for every ball (Bedrock Nova Micro, non-blocking, guardrailed) + grounded "Ask the match" | ✅ | `ai/commentary.ts`, `ai/ask.ts` |
| M7 Responsive UI, loading / empty / error states, keyboard and screen reader | ✅ 0 axe-core WCAG A/AA violations; arrow-key tabs, live regions, labelled forms | `client/src/App.tsx` |
| G1 WebSocket hub across 2 instances with Redis pub/sub | ✅ (set `REDIS_URL`) | `bus.ts`, `runner.ts` (leader lock) |
| G2 AI innings summary with 3 highlights | ✅ | `ai/summary.ts` |
| Bonus: PWA, offline scorecard | ✅ | `client/public/sw.js` |
| Bonus: push notifications for wickets | ✅ real Web Push (VAPID keys auto-generated and stored in the DB) and works with the app closed. Tap 🔕 on the scoreboard. | `services/push.ts`, `client/src/push.ts`, `sw.js` |
| Admin panel: bowl balls, create test matches, live connection stats | ✅ (admin login) | `App.tsx` `Admin` |
| Bonus: voice "Ask the match" | ✅ (Web Speech API, Chrome/Edge/Android) | `App.tsx` `Ask` |

## API contract

```
GET  /api/health                         → { "status": "ok" }
POST /api/auth/signup {email,password,name} → { token, user }
POST /api/auth/login  {email,password}      → { token, user }      (Bearer token auth)
GET  /api/matches
GET  /api/matches/:id                     → { match, state (scorecard, target, nextOver…), summaries }
GET  /api/matches/:id/balls?since=<seq>   → { balls: [...] }  every ball with seq > since
WS   /ws?matchId=<id>&since=<seq>         → {"type":"ball","seq":N,...}, plus commentary / chat / leaderboard events
POST /api/matches/:id/predictions {innings, over, bucket: "0-5"|"6-10"|"11+"}   (fan; 409 if locked or duplicate)
GET  /api/matches/:id/leaderboard
POST /api/matches/:id/chat {text}         (fan; 429 rate limit, 422 moderation)
POST /api/matches/:id/ask {question}      → { answer }
POST /api/matches/:id/simulate {count?}   (admin only; demo: max 6 per call, 20 calls/min)
POST /api/matches {overs?}                 (admin only: a test match driven by /simulate)
GET  /api/push/key · POST /api/push/subscribe · POST /api/push/unsubscribe
GET  /api/admin/stats                      (admin: connections, replay memory/DB hits)
```

`over` is **0-based**, matching the ball's `over` field: ball `3.2` is `over: 3`, and the UI shows it as "over 4". `GET /api/matches/:id` returns `state.nextOver`, the next over that is still open for predictions. It also returns `predictionWindow` (for example `{"innings":1,"over":1,"label":"Innings 1, over 2","overIndexing":"0-based"}`), and every prediction error includes the same object as `open`, so a client always knows which over to send.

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
| `BEDROCK_API_KEY` / `BEDROCK_REGION` / `BEDROCK_MODEL` | Optional | Optional Amazon Bedrock Converse provider (default Nova Micro) |
| `LLM_DAILY_BUDGET` | Optional | Daily call cap for free-tier safety (default `400`) |
| `BALL_INTERVAL_MS` | Optional | Demo simulator interval in ms (default `2500`) |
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

## Frontend Redesign Overview (`client/src/`)

- **Design system:** `styles/tokens.css`, `styles/components.css`, `styles/layout.css` (**Midnight Sports** palette: deep navy `#0B1220` / `#151F30` / `#1C2940`, electric blue `#3478F6`, warm orange `#FF914D`, restrained red live indicator `#F87171`/`#DC2626`, `Manrope` / `Inter` / `JetBrains Mono` with `tabular-nums`, accessible shape/border/text delivery badges).
- **Icon system:** Crisp inline SVG icons in `components/ui/Icons.tsx` (zero emoji icons).
- **Reusable primitives:** `components/ui/Primitives.tsx` (`BallChip`, `TeamCrest`, `Avatar`, `StatusPill`, `EmptyState`, `Skeleton`, `ErrorState`, `PushToggle`).
- **Live Match Centre:** `ScoreboardHero`, `StickyMiniScore`, `OverTimeline` (legal + illegal deliveries), `OverMomentum`, `MatchHighlights`, and `CommentaryFeed` (filters, AI commentary indicator, over dividers, running score-after-ball, smart Jump-to-Latest).
- **Derived stats (authoritative balls only):** `utils/cricket.ts` computes partnerships, fall of wickets, current-over timeline, and running scores strictly from stored/live ball records.
- **Engagement & auth:** `ScorecardView`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`, `AskPanel`, `AuthDialog` (password visibility toggle), `AdminPanel`, and responsive `TopNav` / `MobileBottomNav` / `SideRail`.
- **Realtime WS hook:** `useMatchSocket.ts` retains full gap-free replay, seq deduplication, exponential backoff, and adds optional RTT ping/pong latency tracking.

## Tests

```bash
cd server
npm test                                           # unit tests + contract tests against localhost:8080
TEST_BASE_URL=https://krikbuzz-live.onrender.com npx vitest run test/contract.test.ts   # same tests against production
```

- **Unit:** scorecard maths (wides, no-balls, byes, run outs), prediction scoring, the simulator plays valid matches, Ask grounding and refusals, the number guard, moderation, the rate limiter.
- **Contract:** every required endpoint, 50 concurrent WebSocket clients receiving every ball within 1 s, contiguous reconnect replay, prediction lock and duplicate rules, chat 422/429, admin-only simulate.
- **Deterministic match (admin-driven):** 5 simultaneous predictions for one over → exactly one accepted; lock on the first ball; points after the over are exactly 10/3/0; the scorecard equals the sum of stored balls; seq is gap-free; a finished match rejects more balls; recent reconnects are served from the memory cache.
- **Client:** seq dedupe, backoff, reconnect URL, ball labels (`cd client && npm test`).
- **Against the live link:** the [live-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml) runs the full contract suite on the deployed site from GitHub's servers. On 21 Dec it passed all 16 tests, including 50 WebSocket clients with a worst spread of 17 ms.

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
| 21 Dec | Initial backend + frontend scaffold, scorecard maths, WS hub with replay, predictions, chat, AI guardrails, tests, docs | Claude | First working version of the whole app | _fill in: what you read, re-ran, questioned, rewrote_ |
| | | | | |

The AI caught and fixed these bugs while testing, and they're worth knowing for the walkthrough:
- `findPlayer` matched a one-letter player name inside "many", so the name match now needs word boundaries.
- The moderation blocklist missed spaced-out abuse ("f u c k"). Squashing the whole message to catch it produced false positives such as "this hit" → "shit", so now only runs of single letters are joined.
- An environment variable called `BASE_URL` broke the contract tests, so the test URL is now read from `TEST_BASE_URL`.

## What I'd do next
Serve replays from a Redis stream so that every instance shares one cache, add per-user notification preferences, and add load tests at 10k sockets with k6.
