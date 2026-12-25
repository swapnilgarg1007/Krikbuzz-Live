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
| `settings` | key, value | The VAPID keys for push, and a counter that tells an older server from a newer one. |

## Key flows

**A ball is bowled.** `bowl()` (`runner.ts`) asks the simulator for the next ball and stores it with one SQL statement, which adds 1 to the match's `last_seq` and inserts the ball with that number: both are written, or neither. The row lock on the match makes `seq` strictly increasing and gap-free, even with several writers. Then the ball is **published straight away**. Each match has a queue, so a ball is stored and published before the next one starts; two balls bowled at the same moment can't reach fans in the wrong order. Commentary, prediction scoring and summaries run afterwards as hooks, so a slow LLM can never delay the feed.

The stored balls are the truth. The statement also names the last ball and the match (`cycle`) the simulator knows, and stores nothing if either has moved on meanwhile. Then, or if the write fails, the simulator is thrown away and rebuilt from the stored balls, so an error delays a ball and never skips one.

**Reading a match never touches a ball's path.** Each server keeps the match in memory (`services/live.ts`): its balls, up to 5,000 of them, and the score worked out from them. Pages, polls and replays are answered from there.
- A ball this server stores, or hears about through Redis, is added to the copy at once.
- A copy that hasn't been confirmed for a second is compared with the database before it is used, with one small query for everybody who is waiting. That finds balls stored by a server this one can't hear, as happens during a deploy.
- If the database is slow or away, a page still opens from the copy (up to a minute old), and a poll gets a 503 rather than a wrong "nothing new".
- The simulator has its own two database connections, for its lock and its writes; fans share four others. So nothing fans do can hold up a ball.

Before 23 Dec each page and each poll ran several queries on the connections that also stored the balls, and 200 polling fans could stop the match. A test now opens 150 pages at once with the database 40 ms away and fails if a ball is late.

**The score on screen.** The ball message carries the ball and the score after it. The browser adds the ball to those it has and runs the same `buildMatchState()` as the server, so scorecard, partnership, chase and charts all update with no request. If a ball is missing, or its score differs from the one in the message, it keeps the server's last state and asks once for a new one.

**A deploy.** The old and the new server overlap, and only one may bowl. The new one, as long as it has a fan and not the match, asks for it over Postgres `NOTIFY`. The old one finishes its ball, frees the lock and closes its sockets with code 1012; those fans reconnect to the new server with `since`. On SIGTERM a server does the same and exits. On taking over, a server scores overs that finished but weren't scored, voids predictions for overs that will never be bowled, and gives a line to balls left without one.

**Reconnect without missing a ball.** The client remembers the end of the unbroken run of balls it has received (not the newest `seq` it has heard of) and reconnects to `/ws?matchId=demo&since=<seq>`. The hub then works in four steps:
1. It adds the socket to the room in *catching-up* mode, so live balls are **buffered**.
2. It reads `balls WHERE seq > since ORDER BY seq` and sends them.
3. It flushes the buffer, skipping any `seq` it has already sent.
4. It switches the socket to live mode.

If a live ball ever doesn't follow the last one sent to a fan, the hub runs steps 2 to 4 again for that fan before sending it.

**Without a socket.** Some networks block WebSockets. The page then asks `/balls?since=<seq>&after=<n>` once a second. While somebody does, the hub keeps the last hundred other messages of that match (chat, points, commentary, summaries), numbered by the clock, and puts those after `n` into the reply. The page hands them to the code that handles socket messages. If the server can't be sure what a page has missed, because it was away too long or the server is new, it says `again` and the page reads the match, the chat and the leaderboard once more.

Both the client and the server drop duplicates by `seq`. If a replay fails, the hub closes the socket instead of going live with a hole, and the client retries with the same `since`. The tests check that the reconnect stream is contiguous, from `since+1` onwards.

**Predictions lock.** A pick is checked against the match in memory: if any ball exists for that over (or a later one), it is rejected with 409. Then one statement locks the match row `FOR SHARE` and saves the pick only if the match is still at the ball the check looked at. Storing a ball updates that same row, so a pick and the first ball of its over can't interleave. If the match has moved on, the check runs again.

Everybody predicts at the same moment, between two overs. So picks that arrive while others are being saved wait for that statement and go out together in the next one: 500 at once are a few statements, not 500 transactions queueing for the match row in front of the next ball.

An over is scored when its 6th legal ball lands, or when the innings ends early. Scoring is 10 points for the exact bucket and 3 for the adjacent one. It is idempotent: it only updates predictions where `points IS NULL`.

The demo's next match starts one ball interval after the last, too quickly to pick its first over in between. So that over opens during the second innings, stored under the next `cycle`. The request must name that cycle, which keeps a late prediction for this match from landing in the next one.

The page works out a pick's points from the overs, with the function the server scores by (`overOutcome` in `scorecard.ts`). So a pick whose over ended while its fan was offline is settled as soon as the missed balls arrive.

**Stopping the AI from inventing stats.** In "Ask the match" the AI never writes an answer, so there is nothing to invent:
1. *Parse:* `ask-parse.ts` (vocabulary in `ask-words.ts`; Hindi script is first swapped word by word in `ask-hindi.ts`) splits the question into players, teams, over, innings and the words that matter, and keeps their order: "who bowled X" is not "who did X bowl". A name that isn't in the match is refused by name.
2. *Compute:* `ask-match.ts`, `ask-player.ts` and `ask-more.ts` answer from the stored balls and note which ones they used (shown under the answer), but only if **every** word of the question was understood. A leftover word means no answer, not an answer to a similar question. Where a term needs a convention, the answer states it: "Powerplay (overs 1 to 3)".
3. *Rephrase:* if the code doesn't recognise the wording, the LLM may pick one of the known question forms or say `UNANSWERABLE`. Its choice goes back through steps 1 and 2, and is rejected if it changes the players, teams, over, innings or statistic. The reading is remembered, so the same question gets the same treatment.
4. *Out of scope:* the weather, who will win, careers and similar topics are refused without calling the LLM.
5. *Not understood is not the same as not in the data.* A question the code couldn't read gets "I don't understand that question yet", and only one the data can't answer is told so.

Commentary and innings summaries are written by the LLM, so they are checked (`commentary-check.ts`, `grounding.ts`): every number, in digits or words, must be in the facts; in a summary each figure must belong to the player or team it is attached to, and every word must be one that states the facts (`summary-check.ts` lists the words that may be used, because no list of forbidden ones can hold every story a model makes up); and nobody outside the ball or the match may be named. A commentary line is made of plain cricket words and the players' names (`commentary-words.ts`): a line with any other word ("six on the rooftop") is refused. It also may not say anything one ball can't confirm: a milestone, another ball, a dropped catch, or the kind of delivery. Nor may it make no cricket sense: a pull goes to the leg side, an outside edge to the off side, a ball the keeper holds is not a single, a dot ball gets past nobody and goes to one fielder, nobody runs a four, and the bat never touches a wide. When a line that passes repeats a word from the last few ("they scamper"), one of three such words is swapped for a synonym, and the line is checked again. On a dot ball it may not say that the batter missed, because the data only says there was no run. Runs belong to the batter, never to the bowler, and extras to neither. A summary that fails is asked for again up to twice, told what was wrong, then a template is used. The limit: descriptions of the shot ("through the covers") are colour, because the data doesn't record where the ball went.

Rules say what is wrong with a line, not whether it is any good, and a small model finds new ways to be odd ("Harish Babu's brilliant stumps grab the wicket!"). When it was asked for longer lines, only about a third of what it made up sounded like a commentator. It is good at changing a line, though. So a request holds the ball and five of 320 lines written in advance for this kind of ball (`commentary-voice.ts`), others each time, and the model says each of them again in its own way: another shot, another place, another verb. What comes back is checked twice:

1. `commentary-check.ts` compares it with the ball, as above.
2. `commentary-familiar.ts` takes it apart ("Menon works it past cover" / "and they trot across for one") and lets it through only if each part was read and approved in a line about the same kind of ball. Every shot counts as the same word there, and so does every way of running and every place on the field; whether this shot can go to that place is a matter for the rules.

Of the lines that pass, the one that says the most and repeats the last few balls the least is shown. If none passes, the model is asked about five other lines and told to change no more than a word or two. After three requests (four for a wicket, a four or a six) or 2.5 seconds the ball gets one of the written lines, without the AI label.

The approved parts come from reading. `node checks/commentary.mjs lab 200` bowls a private match on the live site and prints every line the model wrote, shown or not, with the verdict. A person marks the new ones, the marks go into `server/test/fixtures`, and `npm run learn` turns them into `commentary-heard.ts`. On 25 December four such rounds of about 200 balls, each new to the version that was tried, took the share of balls with a good line among the first five from 47% to 85%, and the requests from 1.9 a ball to 1.2.

The second half of a line is not the model's at all: "Menon drives it wide of long-off, and they come back for two. *That takes him to 23 off 14.*" A model that is given numbers gets some of them wrong, so it is given none. `commentary-facts.ts` works out what else is true after this ball, from the scorecard as it stood then (his score, the end of an over, a milestone, the chase, a run of dots), and adds the fact that matters most and was heard least lately. The test counts every number again from the balls, with other code.

**Bad input can't stop the server.** Socket and WebSocket `error` listeners are attached before anything is awaited, `/ws` URLs are parsed without throwing, and frames over 4 KB are refused. If the database drops the simulator's lock connection, the instance stops bowling, queues for the lock again and resumes the match from its stored balls.

**Whose rate limit?** On Render every request arrives through a shared proxy, so limits are keyed on the visitor's address from Cloudflare's `CF-Connecting-IP`. That header is trusted only on Render, because elsewhere a visitor could write it.

**One visitor can't take the match down.** Per address: 300 requests a second about matches, with bursts of up to 1,500, and 500 open sockets. That is generous because a whole venue can share one address and opens the page at the same moment. Beyond it a page waits a moment and tries again, and a socket falls back to polling. Reading back thousands of old balls is limited separately (20 such requests per 10 s).

**Logins.** Only wrong passwords count towards the limit: 10 per account per IP and 100 per IP in 15 minutes. The account limit is per IP, so nobody can lock another person out. Passwords are hashed on Node's worker threads, so a crowd signing up doesn't hold up the match.

**Chat.** A sliding-window limit of 5 messages per 10 s per user returns 429 with `Retry-After`. Then a message is moderated in three steps:
1. *Rules* (`moderation-rules.ts`) catch abuse, threats, death wishes and hate in English and Hindi. They see through leetspeak, spaced-out letters and look-alike letters from other alphabets, and they still work when the AI is down. They match whole words, so "skill you" is not "kill you", and talk between teams ("we will beat them") is not a threat.
2. *An AI classifier* judges what the rules let through, and is asked again once if it gives no verdict.
3. *If there is still no verdict*, a message aimed at a person or a group ("you", "your", a religion) is held: nothing is posted, and the fan is asked to send it again. Anything else ("what a six!") goes through, so chat stays usable during an outage.

Display names go through the same rules at sign-up (`services/names.ts`), without the AI, and are checked again wherever they are shown, so an account from before the rules can't put abuse on the page. Characters nobody can see, or that turn text back to front, are removed.

A blocked message gets 422 and is never stored or broadcast. The last part of each provider's daily AI budget is kept for moderation alone, and commentary, Ask and moderation have separate rate-limit pauses. So neither a flood of questions nor a busy commentary can switch chat safety off.

## Trade-offs

- **Postgres row counter for `seq`, not an in-memory counter.** It is correct across restarts and multiple instances, at the cost of one extra row lock per ball, which is trivial at one ball every 2.8 s.
- **The scorecard is derived, not stored.** Recomputing from the balls (about 130 rows per match) means the scorecard can never drift from the feed. It is cached per `last_seq`.
- **The demo loops by `cycle` under the same match id.** `seq` never goes backwards, so a fan reconnecting across matches still gets a correct replay. Balls from old cycles are pruned (`KEEP_CYCLES`) so the database stays small until the end of January.
- **Without an AI verdict, chat errs on the side of holding what is aimed at someone.** During an outage that also holds some friendly messages to "you", and the fan has to send them again. Until 23 Dec such messages were let through.
- **The chat rate limit is shared through Redis when `REDIS_URL` is set.** It counts and records in one step inside Redis, so 5 per 10 s holds across all instances even for messages sent at the same moment. Without Redis each instance carries on by itself.
- **Matches are read from memory, one second behind the database at worst.** Only balls stored by a server we can't hear can be that late, which happens for a moment during a deploy. In return a thousand fans cost one small query a second. Only balls older than the last 5,000 come from Postgres. `/api/admin/stats` shows where replays came from.
- **Web Push VAPID keys are generated once and stored in Postgres.** There is zero setup, and subscriptions survive redeploys. Wicket pushes are sent from the after-ball hook on the instance that stored the ball, so each one is sent exactly once.
- **A single process serves the API, WebSockets and the static client.** One origin means no CORS or WebSocket-URL problems, and it is one deployment to keep alive.
- **The live site runs one server, without Redis.** Render's free plan runs one instance, so Redis would have nothing to connect. Two servers sharing a match through Redis are tested on every push (`redis.test.ts`).
- **Every byte the server sends is counted.** Render's free plan includes 5 GB a month and stops the site after that. So an unused tab pauses (`shouldRest` in `useMatchSocket.ts`) and catches up when the fan returns, the two statements that run on every ball are prepared so that their text is sent once, an AI request carries the five or six examples closest to the ball instead of all ten, and page files are compressed at build time rather than by the server's tenth of a CPU.
- **The LLM runs on a budget.** The demo bowls about 31,000 balls a day, far more than a free LLM tier allows. So commentary runs on Amazon Bedrock (Nova Micro) for every ball while at least one fan is watching; nobody watching means no calls. Without Bedrock it uses the free LLM only for wickets, fours and sixes and a template line for other balls. A daily cap reserves calls for user-facing work (Ask, moderation). Over budget, or on a 429, the call is skipped and the deterministic path answers, so features never go down. A second provider is tried before giving up.
- **Few database connections: 4 for fans, 2 for the simulator.** Aiven's free plan has 20 and keeps some for itself, and two servers overlap during a deploy. So the design avoids queries rather than adding connections.

## What breaks first at 100,000 fans

I haven't measured 100,000, so this is the order I expect, with what I did measure ([README](README.md#measured)).

1. **The database connections. This broke first, at about 200 fans, and is fixed.** Opening a page, polling and predicting shared a few connections with the code that stores each ball. With the database 40 ms away, 200 fans polling delayed a ball by 4 seconds, 200 opening the page together stopped the match for 12, and 200 predicting together held the next ball up for 15. Now reads come from memory, picks are saved in groups, and the simulator has connections of its own. With the same crowds every ball is on time, and so it is with 1,000 opening the page, 1,000 polling or 500 predicting.

   Until 22 Dec every page also asked for the match again after every ball. Pages now make no request per ball.
2. **WebSocket fan-out on one Node process.** A ball is prepared once and written to every socket. Measured up to 3,000 sockets on a 2-core machine. At 100,000 I expect one process to run out of time and memory; I haven't measured where. *Fix:* several instances behind a load balancer, sharing balls through Redis pub/sub. That path is built and tested with two servers.
3. **The reconnect storm.** If the network blips, 100k clients reconnect with `since`. *Mitigated:* replays come from memory, clients come back at different moments (jittered exponential backoff), and very long replays are limited so they can't crowd out short ones. *Next:* spread the sockets over instances.
4. **Writes: logins, picks and chat.** These do reach Postgres. *Fix:* PgBouncer and a paid database plan.
5. **LLM rate limits.** Commentary is one to four calls per ball (1.2 on average) however many are watching, and Ask's answers cost nothing to compute. *Fix:* a provider quota that covers chat moderation, which grows with the number of messages.
