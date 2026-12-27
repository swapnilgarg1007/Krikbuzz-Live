# Krikbuzz Live: Architecture

One Node process runs a ball simulator, an API and a WebSocket hub, over one Postgres database. Four decisions carry the rest:

1. **The stored balls are the only truth.** Every ball gets the next number (`seq`) in the statement that stores it. Score, scorecard, charts, predictions and answers are all worked out from those rows, on the server and in the browser by the same code.
2. **Nothing a fan does can delay a ball.** Reads come from memory, the simulator has its own database connections, and everything slow (AI, points, alerts) runs after the ball has gone out.
3. **A fan who comes back says the last number seen** and gets the balls after it, in order, before the live ones.
4. **The AI suggests, code decides.** Every figure on the page is worked out by code. The one place where the model writes figures itself is the innings summary, and there code reads every number and claim before anybody sees it.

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
    MEM[(The match in memory<br/>balls · score · summaries)]
    SIM[Ball simulator<br/>leader only: pg advisory lock]
    HOOKS[After-ball hooks<br/>predictions · commentary · summary]
    AI[AI layer<br/>commentary · ask · moderation]
  end

  PG[(Postgres<br/>users · matches · balls · predictions · chat)]
  REDIS[(Redis pub/sub<br/>optional, G1)]
  LLM[[LLM: Amazon Bedrock Nova Micro,<br/>then Gemini or any OpenAI-compatible]]

  UI -- "REST: once per page" --> API
  WSC <-- "ball / commentary / chat / leaderboard" --> HUB
  SIM -- "own connections:<br/>seq + ball, one statement" --> PG
  SIM --> BUS{{bus}}
  API -- "pages, polls" --> MEM
  HUB -- "replay: balls where seq > since" --> MEM
  API -- "logins, picks, chat" --> PG
  API --> BUS
  BUS -- local EventEmitter or Redis --> HUB
  BUS --> MEM
  BUS -.-> REDIS
  MEM -. "checked once a second,<br/>however many ask" .-> PG
  SIM --> HOOKS --> AI --> LLM
  HOOKS --> PG
```

## Data model

| Table | Key columns | Notes |
|---|---|---|
| `users` | id, email (unique), name, password_hash (bcrypt), role `fan`/`admin` | Signup always creates `fan`. The admin is seeded from env. |
| `matches` | id, teams, overs_per_innings, **cycle**, **last_seq** | `last_seq` is the per-match sequence counter. `cycle` increases each time the looping demo starts a new match. |
| `balls` | PK (match_id, **seq**), cycle, innings, over (0-based), ball_in_over, legal, batter, non_striker, bowler, runs_bat, extras, extra_type (`wd`/`nb`/`b`/`lb`), wicket, wicket_kind, dismissed, fielder, commentary, commentary_source, created_at | The source of truth. Every number on screen is derived from these rows. |
| `predictions` | user_id, match_id, cycle, innings, over, bucket, points, voided | `UNIQUE(user_id, match_id, cycle, innings, over)` enforces one prediction per fan per over. `points` stays NULL until the over is scored; `voided` marks an over that was never bowled. |
| `chat_messages` | match_id, user_id, text | Stored only after it passes the rate limit and moderation. |
| `innings_summaries` | (match_id, cycle, innings), text, highlights, source | G2. `source` says whether the AI or the template wrote the text; only AI text is labelled AI. |
| `push_subscriptions` | endpoint (PK), match_id, data, **until_cycle** | Wicket alerts. They last until the end of `until_cycle`, the match after the one being played; an open page renews them. |
| `settings` | key, value | The VAPID keys for push, a counter that tells an older server from a newer one, what the site has sent each month (`sent <month>`), and the AI calls of the day (`ai <day> …`), so that a restart doesn't give the model a second day's worth. |
| `logged_out` | mark, until | Tokens that were logged out before their time, as hashes. |

## Key flows

### A ball is bowled

`bowl()` (`runner.ts`) asks the simulator for the next ball and stores it with one SQL statement, which adds 1 to the match's `last_seq` and inserts the ball with that number: both are written, or neither. The row lock on the match makes `seq` strictly increasing and gap-free, even with several writers. Then the ball is **published straight away**. Each match has a queue, so a ball is stored and published before the next one starts; two balls bowled at the same moment can't reach fans in the wrong order. Commentary, prediction scoring and summaries run afterwards as hooks, so a slow LLM can never delay the feed.

What a ball brings is drawn about as often as in a T20 match, the rare things included: a run out on the second run, or of the batter at the other end, a stumping off a wide, five wides, four byes, runs off a no-ball. Which side bats first is drawn from the match's number (`battingOrderOf` in `scorecard.ts`), so every server and every page agree on it before there is a ball; from then on the balls say it.

The stored balls are the truth. The statement also names the last ball and the match (`cycle`) the simulator knows, and stores nothing if either has moved on meanwhile. Then, or if the write fails, the simulator is thrown away and rebuilt from the stored balls, so an error delays a ball and never skips one.

### Reading a match never touches a ball's path

Each server keeps the match in memory (`services/live.ts`): its balls, up to 5,000 of them, and the score worked out from them. Pages, polls and replays are answered from there.
- A ball this server stores, or hears about through Redis, is added to the copy at once.
- A copy that hasn't been confirmed for a second is compared with the database before it is used, with one small query for everybody who is waiting. That finds balls stored by a server this one can't hear, as happens during a deploy.
- If the database is slow or away, a page still opens from the copy (up to a minute old), and a poll gets a 503 rather than a wrong "nothing new".
- The simulator has its own two database connections, for its lock and its writes; fans share four others. So nothing fans do can hold up a ball.

Before 23 Dec each page and each poll ran several queries on the connections that also stored the balls, and 200 polling fans could stop the match. A test now opens 150 pages at once with the database 40 ms away and fails if a ball is late.

### The score on screen

The ball message carries the ball and the score after it. The browser adds the ball to those it has and runs the same `buildMatchState()` as the server, so scorecard, partnership, chase and charts all update with no request. If a ball is missing, or its score differs from the one in the message, it keeps the server's last state and asks once for a new one.

### A deploy

The old and the new server overlap, and only one may bowl. The new one, as long as it has a fan and not the match, asks for it over Postgres `NOTIFY`. The old one finishes its ball, frees the lock and closes its sockets with code 1012; those fans reconnect to the new server with `since`. On SIGTERM a server does the same and exits. A server that freezes without dying would keep the lock, so the one that waits looks at the newest ball every few seconds. When none has been stored for 15 seconds, it has the database end the frozen server's session, and bowls. On taking over, a server scores overs that finished but weren't scored, voids predictions for overs that will never be bowled, and gives a line to balls left without one.

### Reconnecting without missing a ball

The client remembers the end of the unbroken run of balls it has received (not the newest `seq` it has heard of) and reconnects to `/ws?matchId=demo&since=<seq>`. The hub then works in four steps:
1. It adds the socket to the room in *catching-up* mode, so live balls are **buffered**.
2. It reads `balls WHERE seq > since ORDER BY seq` and sends them.
3. It flushes the buffer, skipping any `seq` it has already sent.
4. It switches the socket to live mode.

If a live ball ever doesn't follow the last one sent to a fan, the hub runs steps 2 to 4 again for that fan before sending it.

### Without a socket

Some networks block WebSockets. The page then asks `/balls?since=<seq>&after=<n>` once a second. While somebody does, the hub keeps the last hundred other messages of that match (chat, points, commentary, summaries), numbered by the clock, and puts those after `n` into the reply. The page hands them to the code that handles socket messages. If the server can't be sure what a page has missed, because it was away too long or the server is new, it says `again` and the page reads the match, the chat and the leaderboard once more.

Both the client and the server drop duplicates by `seq`. If a replay fails, the hub closes the socket instead of going live with a hole, and the client retries with the same `since`. The tests check that the reconnect stream is contiguous, from `since+1` onwards.

### Predictions lock

A pick is checked against the match in memory: if any ball exists for that over (or a later one), it is rejected with 409. Then one statement locks the match row `FOR SHARE` and saves the pick only if the match is still at the ball the check looked at. Storing a ball updates that same row, so a pick and the first ball of its over can't interleave. If the match has moved on, the check runs again.

Everybody predicts at the same moment, between two overs. So picks that arrive while others are being saved wait for that statement and go out together in the next one: 500 at once are a few statements, not 500 transactions queueing for the match row in front of the next ball.

An over is scored when its 6th legal ball lands, or when the innings ends early. Scoring is 10 points for the exact bucket and 3 for the adjacent one. It is idempotent: it only updates predictions where `points IS NULL`.

The demo's next match starts one ball interval after the last, too quickly to pick its first over in between. So that over opens during the second innings, stored under the next `cycle`. The request must name that cycle, which keeps a late prediction for this match from landing in the next one.

The page works out a pick's points from the overs, with the function the server scores by (`overOutcome` in `scorecard.ts`). So a pick whose over ended while its fan was offline is settled as soon as the missed balls arrive.

### Stopping the AI from inventing stats

No figure reaches a fan that code hasn't worked out or checked:
- *Ask:* code reads the question, and computes the answer from the stored balls only if it understood **every** word. If it doesn't know the wording, the model may pick one of the known question forms, and that choice goes through the same code again. It is rejected if it changes a player, team, over, innings or statistic. A player who isn't in the match is refused by name.
- *Commentary:* the model says approved lines again in its own way. Code compares each with the ball, and adds the figures itself.
- *Summaries:* code writes the facts as plain sentences, the model says them again in its own words, and code reads every number and every claim in that. If it isn't true, fans get the facts as code wrote them.

How each works, how good it is and where it fails: [docs/AI.md](docs/AI.md).

### Bad input can't stop the server

Socket and WebSocket `error` listeners are attached before anything is awaited, `/ws` URLs are parsed without throwing, and frames over 4 KB are refused. If the database drops the simulator's lock connection, the instance stops bowling, queues for the lock again and resumes the match from its stored balls.

### Whose rate limit it is

On Render every request arrives through a shared proxy, so limits are keyed on the visitor's address from Cloudflare's `CF-Connecting-IP`. That header is trusted only on Render, because elsewhere a visitor could write it.

### One visitor can't take the match down

Per address: 300 requests a second about matches, with bursts of up to 1,500, and 2,000 open sockets. That is generous because a whole venue can share one address and opens the page at the same moment. Beyond it a page waits a moment and tries again, and a socket falls back to polling. Reading back thousands of old balls is limited separately (20 such requests per 10 s, and 6 for pages that have to come from the database, 12 for everybody together: on a tenth of a CPU, one visitor reading old pages once stretched the time between two balls to 3.7 s, and now it stays at 2.5 s). What an address is sent is counted too, over HTTP and sockets: 300 MB to begin with, then 100 MB a day, so one script can't use up the month's traffic.

### Logins

Only wrong passwords count towards the limit: 10 per account per IP and 100 per IP in 15 minutes. The account limit is per IP, so nobody can lock another person out. Passwords are hashed on Node's worker threads, so a crowd signing up doesn't hold up the match. A login lasts 7 days. Logging out ends that token on the server (its hash is kept in `logged_out`), and no other login of the same account. The limits on wrong passwords are counted by each server for itself.

### Chat

5 messages per 10 s per fan (`429` with `Retry-After`), and 60 per address. A page shows the last 50 messages of twelve hours. Then rules block known abuse in English and Hindi, the model judges the rest, and if it gives no verdict a message aimed at somebody is held (`503`, send it again). A blocked message gets `422` and is never stored or sent on. Display names follow the same rules. [More](docs/AI.md#moderation)

## Trade-offs

- **Postgres row counter for `seq`, not an in-memory counter.** It is correct across restarts and multiple instances, at the cost of one extra row lock per ball, which is trivial at one ball every 2.5 s.
- **The scorecard is derived, not stored.** Recomputing from the balls (about 130 rows per match) means the scorecard can never drift from the feed. It is cached per `last_seq`.
- **The demo loops by `cycle` under the same match id.** `seq` never goes backwards, so a fan reconnecting across matches still gets a correct replay. Every ball is stored. The free database holds 1 GB, so once the balls fill 300 MB of it, in about three weeks, the oldest match goes when a new one starts.
- **Without an AI verdict, chat errs on the side of holding what is aimed at someone.** During an outage that also holds some friendly messages to "you", and the fan has to send them again. Until 23 Dec such messages were let through.
- **The chat rate limit is shared through Redis when `REDIS_URL` is set.** It counts and records in one step inside Redis, so 5 per 10 s holds across all instances even for messages sent at the same moment. Without Redis each instance carries on by itself.
- **Matches are read from memory, one second behind the database at worst.** Only balls stored by a server we can't hear can be that late, which happens for a moment during a deploy. In return a thousand fans cost one small query a second. Only balls older than the last 5,000 come from Postgres. `/api/admin/stats` shows where replays came from.
- **Web Push VAPID keys are generated once and stored in Postgres.** There is zero setup, and subscriptions survive redeploys. Wicket pushes are sent from the after-ball hook on the instance that stored the ball, so each one is sent exactly once.
- **A single process serves the API, WebSockets and the static client.** One origin means no CORS or WebSocket-URL problems, and it is one deployment to keep alive.
- **The live site runs one server, without Redis.** Render's free plan runs one instance, so Redis would have nothing to connect. Two servers sharing a match through Redis are tested on every push (`redis.test.ts`).
- **Every byte the server sends is counted.** Render's free plan includes 5 GB a month and stops the site after that. The server compares the month's total with an even pace, and when it is ahead it becomes thrifty rather than going dark: everybody is sent less, whoever takes the most feels it first, and the AI writes fewer lines (`services/traffic.ts`, [more](docs/DEPLOY.md)). To need less in the first place, an unused tab pauses (`shouldRest` in `useMatchSocket.ts`) and catches up when the fan returns, the two statements that run on every ball are prepared so that their text is sent once, an AI request carries seven lines for this kind of ball and not the whole list, and page files are compressed at build time rather than by the server's tenth of a CPU.
- **The LLM runs on a budget.** The demo bowls about 35,000 balls a day, far more than a free LLM tier allows. So commentary runs on Amazon Bedrock (Nova Micro) for every ball while at least one fan is watching; nobody watching means no calls. Without Bedrock it uses the free LLM only for wickets, fours and sixes and a template line for other balls. A daily cap reserves calls for user-facing work (Ask, moderation). Over budget, or on a 429, the call is skipped and the deterministic path answers, so features never go down. A second provider is tried before giving up.
- **Few database connections: 4 for fans, 2 for the simulator.** Aiven's free plan has 20 and keeps some for itself, and two servers overlap during a deploy. So the design avoids queries rather than adding connections.

## What breaks first at 100,000 fans

I haven't measured 100,000. This is the order I expect, with what I did measure ([tests and measurements](docs/TESTING.md#measured)).

1. **The hosting plan.** Watching costs about 1 MB per fan and hour, so the free host's 5 GB a month last for about 5,000 fan-hours: 100,000 fans would use them up in three minutes. *Fix:* pay for traffic, and put the page's files behind a CDN.
2. **WebSocket fan-out on one Node process.** A ball is written out once and then sent to every socket, one after another. With 3,000 sockets on a 2-core machine the slowest got it after 81 ms. At 100,000 one process will run out of time and memory; I don't know where exactly. *Fix:* several servers behind a load balancer, sharing balls through Redis. That path is built, and tested with two servers.
3. **The reconnect storm.** If the network blips, everybody comes back with `since` at once. *Already done:* replays come from memory, pages come back at different moments (growing waits with a random part), very long replays wait their turn so they can't crowd out short ones, and `since=0` brings two matches, not weeks of them. *Next:* spread the sockets over the servers.
4. **Writes: sign-ups, picks and chat.** Hashing a password takes processor time on purpose, so a crowd signing up waits: on the free server, 50 at once wait 22 seconds in the middle. Picks are saved in groups and hold up well. *Fix:* more processors, PgBouncer and a paid database.
5. **Chat moderation.** Commentary is one to four AI calls a ball however many are watching, and Ask costs nothing to compute, but moderation grows with the number of messages. *Fix:* a larger quota with the provider.

**What broke first and is fixed: the database connections, at about 200 fans.** Opening a page, polling and predicting shared a few connections with the code that stores each ball. With the database 40 ms away, 200 fans polling delayed a ball by 4 seconds, 200 opening the page together stopped the match for 12, and 200 predicting together held the next ball up for 15. With the same crowds every ball is on time now, and so it is with 1,000 opening the page, 1,000 polling or 500 predicting.
