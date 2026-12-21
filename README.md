# Krikbuzz Live 🏏

Krikbuzz Live is a real-time cricket match centre. Every ball reaches every fan in well under a second, and a fan who drops off the network catches up without missing a ball. It also has AI commentary, over-by-over predictions with a leaderboard, moderated fan chat, and "Ask the match", which answers only from stored data.

**Live:** `<your live link>` · **Demo match id:** `demo` (always live, at least one ball every 3 s, loops forever)

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin (can call `/simulate`) | `admin@krikbuzz.dev` | *(given in the submission form / set via `ADMIN_PASSWORD`)* |
| Fan | sign up with any email | — |

## Feature status

| Requirement | Status | Where |
|---|---|---|
| M1 Auth and roles (fan/admin enforced on the server) | ✅ | `server/src/auth.ts` |
| M2 Live feed: sequenced balls, correct scorecard (legal balls only) | ✅ | `services/balls.ts`, `cricket/scorecard.ts` |
| M3 WebSocket fan-out < 1 s, reconnect replay with `since` | ✅ tested with 50 clients (worst spread ~5 ms locally) | `hub.ts`, `client/src/useMatchSocket.ts` |
| M4 Predictions: lock, one per over, 10/3 scoring, live leaderboard | ✅ | `services/predictions.ts` |
| M5 Chat: realtime, 5 messages per 10 s, AI moderation → 422 | ✅ | `services/chat.ts`, `ai/moderation.ts` |
| M6 AI commentary (non-blocking) + grounded "Ask the match" | ✅ | `ai/commentary.ts`, `ai/ask.ts` |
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
POST /api/matches/:id/simulate {count?}   (admin only)
POST /api/matches {overs?}                 (admin only: a test match driven by /simulate)
GET  /api/push/key · POST /api/push/subscribe · POST /api/push/unsubscribe
GET  /api/admin/stats                      (admin: connections, replay memory/DB hits)
```

`over` is **0-based**, matching the ball's `over` field: ball `3.2` is `over: 3`, and the UI shows it as "over 4". `GET /api/matches/:id` returns `state.nextOver`, the next over that is still open for predictions.

## Run locally

```bash
cp .env.example .env            # set DATABASE_URL (and optionally LLM_API_KEY)
cd server && npm i && npm run dev        # API + WS + simulator on :8080
cd client && npm i && npm run dev        # Vite on :5173 (proxies /api and /ws)
```

## Tests

```bash
cd server
npm test                                           # unit tests + contract tests against localhost:8080
TEST_BASE_URL=https://<live-link> npx vitest run test/contract.test.ts   # same tests against production
```

- **Unit:** scorecard maths (wides, no-balls, byes, run outs), prediction scoring, the simulator plays valid matches, Ask grounding and refusals, the number guard, moderation, the rate limiter.
- **Contract:** every required endpoint, 50 concurrent WebSocket clients receiving every ball within 1 s, contiguous reconnect replay, prediction lock and duplicate rules, chat 422/429, admin-only simulate.
- **Deterministic match (admin-driven):** 5 simultaneous predictions for one over → exactly one accepted; lock on the first ball; points after the over are exactly 10/3/0; the scorecard equals the sum of stored balls; seq is gap-free; a finished match rejects more balls; recent reconnects are served from the memory cache.
- **Client:** seq dedupe, backoff, reconnect URL, ball labels (`cd client && npm test`).

## Deploy (Railway)

1. Create a new project, then **Deploy from GitHub repo** (the Dockerfile is detected).
2. Add **Postgres** (and optionally **Redis**). Set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_PASSWORD`, `LLM_API_KEY` (and `REDIS_URL`).
3. Generate a domain. The simulator starts by itself, and the app serves the React build from the same origin.

Use a plan that never sleeps: the demo match must keep running until 31 Jan.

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
