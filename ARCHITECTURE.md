# Krikbuzz Live: Architecture

## Diagram

```mermaid
flowchart LR
  subgraph Client["Web client (React, mobile-first PWA)"]
    UI[Scoreboard / Feed / Predict / Chat / Ask]
    WSC[useMatchSocket<br/>lastSeq + backoff reconnect]
    SW[Service worker<br/>offline scorecard]
  end

  subgraph Node["Node + TypeScript (one service, N instances)"]
    API[Express REST /api]
    HUB[WebSocket hub /ws<br/>rooms per match]
    SIM[Ball simulator<br/>leader only: pg advisory lock]
    HOOKS[After-ball hooks<br/>predictions · commentary · summary]
    AI[AI layer<br/>commentary · ask · moderation]
  end

  PG[(Postgres<br/>users · matches · balls · predictions · chat)]
  REDIS[(Redis pub/sub<br/>optional, G1)]
  LLM[[LLM: Amazon Bedrock Nova Micro,<br/>then Gemini or any OpenAI-compatible]]

  UI -- REST --> API
  WSC <-- "ball / commentary / chat / leaderboard" --> HUB
  SIM -- "insertBall (seq++ in one tx)" --> PG
  SIM --> BUS{{bus}}
  API --> PG
  API --> BUS
  BUS -- local EventEmitter or Redis --> HUB
  BUS -.-> REDIS
  HOOKS --> AI --> LLM
  HOOKS --> PG
  HUB -- "replay: balls where seq > since" --> PG
```

## Data model

| Table | Key columns | Notes |
|---|---|---|
| `users` | id, email (unique), name, password_hash (bcrypt), role `fan`/`admin` | Signup always creates `fan`. The admin is seeded from env. |
| `matches` | id, teams, overs_per_innings, **cycle**, **last_seq** | `last_seq` is the per-match sequence counter. `cycle` increases each time the looping demo starts a new match. |
| `balls` | PK (match_id, **seq**), cycle, innings, over (0-based), ball_in_over, legal, batter, non_striker, bowler, runs_bat, extras, extra_type (`wd`/`nb`/`b`/`lb`), wicket, wicket_kind, dismissed, commentary | The source of truth. Every number on screen is derived from these rows. |
| `predictions` | user_id, match_id, cycle, innings, over, bucket, points | `UNIQUE(user_id, match_id, cycle, innings, over)` enforces one prediction per fan per over. `points` stays NULL until the over is scored. |
| `chat_messages` | match_id, user_id, text | Stored only after it passes the rate limit and moderation. |
| `innings_summaries` | (match_id, cycle, innings), text, highlights | G2. |

## Key flows

**A ball is bowled.** `insertBall()` runs one transaction: `UPDATE matches SET last_seq = last_seq + 1 RETURNING last_seq`, then `INSERT INTO balls`. The row lock on the match makes `seq` strictly increasing and gap-free, even with several writers. After the commit the ball is **published straight away**. Each match has a queue, so a ball is stored and published before the next one starts; two balls bowled at the same moment can't reach fans in the wrong order. Commentary, prediction scoring and summaries run afterwards as hooks, so a slow LLM can never delay the feed.

**Reconnect without missing a ball.** The client remembers the end of the unbroken run of balls it has received (not the newest `seq` it has heard of) and reconnects to `/ws?matchId=demo&since=<seq>`. The hub then works in four steps:
1. It adds the socket to the room in *catching-up* mode, so live balls are **buffered**.
2. It reads `balls WHERE seq > since ORDER BY seq` and sends them.
3. It flushes the buffer, skipping any `seq` it has already sent.
4. It switches the socket to live mode.

Both the client and the server drop duplicates by `seq`. If a replay fails, the hub closes the socket instead of going live with a hole, and the client retries with the same `since`. The tests check that the reconnect stream is contiguous, from `since+1` onwards.

**Predictions lock.** `placePrediction()` reads the match row `FOR SHARE`. `insertBall()` updates that same row, so a prediction and the first ball of its over can't interleave. If any ball exists for that over (or a later one), the prediction is rejected with 409. An over is scored when its 6th legal ball lands, or when the innings ends early. Scoring is 10 points for the exact bucket and 3 for the adjacent one. It is idempotent: it only updates predictions where `points IS NULL`.

The demo's next match starts one ball interval after the last, too quickly to pick its first over in between. So that over opens during the second innings, stored under the next `cycle`. The request must name that cycle, which keeps a late prediction for this match from landing in the next one.

**Stopping the AI from inventing stats.** In "Ask the match" the AI never writes an answer, so there is nothing to invent:
1. *Parse:* `ask-parse.ts` splits the question into players, teams, over, innings and the words that matter. A name that isn't in the match is refused by name.
2. *Compute:* `ask.ts` answers from the stored balls, but only if **every** word of the question was understood. A leftover word ("powerplay", "average") means no answer, not an answer to a similar question.
3. *Rephrase:* if the code doesn't recognise the wording, the LLM may pick one of the known question forms or say `UNANSWERABLE`. Its choice goes back through steps 1 and 2, and is rejected if it changes the players, teams, over, innings or statistic. The reading is remembered, so the same question gets the same treatment.
4. *Out of scope:* the weather, who will win, careers and similar topics are refused without calling the LLM.

Commentary and innings summaries are written by the LLM, so they are checked (`grounding.ts`): every number, in digits or words, must be in the facts; in a summary each figure must belong to the player or team it is attached to; and nobody outside the ball or the match may be named. A line that fails gets one retry, then a template.

**Bad input can't stop the server.** Socket and WebSocket `error` listeners are attached before anything is awaited, `/ws` URLs are parsed without throwing, and frames over 4 KB are refused. If the database drops the simulator's lock connection, the instance stops bowling, queues for the lock again and resumes the match from its stored balls.

**Logins.** Only wrong passwords count towards the limit: 10 per account per IP and 100 per IP in 15 minutes. The account limit is per IP, so nobody can lock another person out.

**Chat.** A sliding-window limit of 5 messages per 10 s per user returns 429 with `Retry-After`. Then two moderation layers run: local rules that catch English and Hindi abuse and threats, leetspeak and spaced-out letters (and still work when the LLM is down), followed by an LLM classifier with a 2.5 s timeout. The rules match whole words, so "skill you" is not "kill you", and talk between teams ("we will beat them") is not a threat. A blocked message gets 422 and is never stored or broadcast.

## Trade-offs

- **Postgres row counter for `seq`, not an in-memory counter.** It is correct across restarts and multiple instances, at the cost of one extra row lock per ball, which is trivial at one ball every 2.8 s.
- **The scorecard is derived, not stored.** Recomputing from the balls (about 130 rows per match) means the scorecard can never drift from the feed. It is cached per `last_seq`.
- **The demo loops by `cycle` under the same match id.** `seq` never goes backwards, so a fan reconnecting across matches still gets a correct replay. Balls from old cycles are pruned (`KEEP_CYCLES`) so the database stays small until the end of January.
- **Moderation fails open when the LLM times out.** The local rules have already run, and chat staying usable matters more than catching rare edge cases during an outage.
- **The chat rate limit is shared through Redis when `REDIS_URL` is set.** It uses a sorted-set sliding window, so 5 per 10 s holds across all instances. If Redis errors it falls back to the in-memory limiter (fail open).
- **Replays come from memory first.** Each instance keeps the last 500 balls per match. A reconnect inside that window costs no database query. If the window has a gap or doesn't reach back far enough, the replay comes from Postgres. `/api/admin/stats` shows the hit counts.
- **Web Push VAPID keys are generated once and stored in Postgres.** There is zero setup, and subscriptions survive redeploys. Wicket pushes are sent from the after-ball hook on the instance that stored the ball, so each one is sent exactly once.
- **A single process serves the API, WebSockets and the static client.** One origin means no CORS or WebSocket-URL problems, and it is one deployment to keep alive.

- **The LLM runs on a budget.** The demo bowls about 31,000 balls a day, far more than a free LLM tier allows. So commentary runs on Amazon Bedrock (Nova Micro, a few cents a day) for every ball while at least one fan is watching; nobody watching means no calls. Without Bedrock it uses the free LLM only for wickets, fours and sixes and a template line for other balls. A daily cap reserves calls for user-facing work (Ask, moderation). Over budget, or on a 429, the call is skipped and the deterministic path answers, so features never go down. A second provider is tried before giving up.
- **The connection pool is small (5) for free Postgres.** No request holds a transaction connection while waiting for a second one; `placePrediction` reads match state *before* opening its transaction. A load test showed this matters: with pool=5, concurrent predictions deadlocked until it was fixed.

## What breaks first at 100,000 fans

1. **WebSocket fan-out on one Node process.** I expect the event loop to become the bottleneck somewhere in the tens of thousands of sockets per instance (not load-tested; 50 is the most I have measured). Each message is already serialised once, however many fans get it. *Fix:* scale out with Redis pub/sub (G1, implemented) behind a load balancer.
2. **The reconnect storm.** If the network blips, 100k clients reconnect with `since`. *Mitigated:* replays are served from an in-memory window of 500 balls per instance, and the client reconnects with jittered exponential backoff. *Next:* a Redis stream as a cache shared by all instances.
3. **Postgres connections.** *Fix:* use PgBouncer, keep reads off the hot path, and cache match state in Redis.
4. **LLM rate limits.** *Fix:* generate commentary once per ball (already the case). Ask already remembers how it read a question, and its answers cost nothing to compute.
