# Krikbuzz Live: architecture

One Node process runs a ball simulator, an API and a WebSocket hub, over one Postgres database. Four decisions carry the rest:

1. **The stored balls are the only truth.** Every ball gets the next number (`seq`) in the statement that stores it. Score, scorecard, charts, points and answers are all worked out from those rows, on the server and in the browser by the same code.
2. **Nothing a fan does can delay a ball.** Reads come from memory, the simulator has its own database connections, and everything slow (AI, points, alerts) runs after the ball has gone out.
3. **A fan who comes back says the last number seen** and gets the balls after it, in order, before the live ones.
4. **The AI suggests, code decides.** Every figure on the page is worked out by code. The one place where the model writes figures itself is the innings summary, and there code reads every number and claim before anybody sees it.

**On this page:** [Diagram](#diagram) · [Data model](#data-model) · [Key flows](#key-flows) · [Trade-offs](#trade-offs) · [What breaks first at 100,000 fans](#what-breaks-first-at-100000-fans)

## Diagram

![The parts of the app: browsers, the Node server with its API, hub, simulator and the match in memory, and Postgres, Redis and the AI model around it](docs/architecture.svg)

The green line is a ball: stored (1), sent (2), and only then everything that takes time (3). Dashed lines are for what happens now and then: a fan comes back, memory is compared with the database, several servers share a match.

| Part | Code | What it does |
|---|---|---|
| Ball simulator | [`runner.ts`](server/src/services/runner.ts), [`simulator.ts`](server/src/cricket/simulator.ts) | Bowls a ball every 2.5 s. With several servers, only the one that holds a lock in Postgres does |
| Storing | [`balls.ts`](server/src/services/balls.ts) | Numbers and stores a ball in one statement, then publishes it |
| Bus | [`bus.ts`](server/src/bus.ts) | Takes a ball to the hub: inside the process, or through Redis to the hub of every server |
| WebSocket hub | [`hub.ts`](server/src/hub.ts) | One room per match. Sends balls, chat, points and commentary, and replays missed balls |
| Match in memory | [`live.ts`](server/src/services/live.ts) | The newest 5,000 balls and the score, for pages, polls, replays and Ask |
| API | [`routes.ts`](server/src/routes.ts), [`http.ts`](server/src/http.ts) | The contract, logins, limits |
| AI | [`ai/`](server/src/ai) | Ask, commentary, summaries and moderation, each with the code that checks it |
| Page | [`useMatchSocket.ts`](client/src/useMatchSocket.ts), [`scorecard.ts`](server/src/cricket/scorecard.ts) | Keeps the balls it has, and works the score out with the server's own code |

## Data model

![The nine tables, their columns, and the keys that connect them](docs/data-model.svg)

- **`balls`** is the source of truth. `seq` only ever grows, across matches too. `over` counts from 0.
- **`matches.last_seq`** is the counter that numbers the balls. **`cycle`** goes up each time the demo starts a new match under the same id.
- **`predictions`** has `UNIQUE (user_id, match_id, cycle, innings, over)`, so two picks sent at the same moment can't both get in. `points` stays empty until the over is scored.
- **`chat_messages`** only holds what has passed the limit and the filter.
- **`innings_summaries.source`** says whether the AI or code wrote the text. Only the AI's is labelled AI.
- **`push_subscriptions`** end after `until_cycle`, the match after the one being played. An open page renews them.
- **`logged_out`** holds tokens that were ended before their time, as hashes.
- **`settings`** holds what must survive a restart: the keys for Web Push, a counter that tells an older server from a newer one, and what has been sent this month and asked of the AI today.

Sign-up always makes a `fan`. The admin comes from the environment.

## Key flows

### A ball is bowled

`bowl()` in `runner.ts` asks the simulator for the next ball. One SQL statement (`STORE` in `balls.ts`) adds 1 to the match's `last_seq` and inserts the ball with that number: both are written, or neither. The row lock on the match keeps `seq` growing without a gap, even with several writers. Then the ball is **sent straight away**. Points, commentary, summaries and alerts come afterwards.

The statement also names the last ball and the match (`cycle`) the simulator knows, and stores nothing if either has moved on. Then, or if the write fails, the simulator is thrown away and rebuilt from the stored balls. An error can delay a ball, but it never skips one.

Each match has a queue: a ball is stored and sent before the next one starts, so an admin's `/simulate` and the demo's own ball can't reach fans in the wrong order.

What a ball brings is drawn about as often as in a T20 match, the rare things included: a stumping off a wide, five wides, runs off a no-ball, a run out on the second run. Which side bats first is drawn from the match's number (`battingOrderOf` in `scorecard.ts`), so every server and every page know it without asking.

### Reconnecting without missing a ball

![A fan has balls 810 to 812, loses the network for 20 seconds, comes back with since=812, gets 813 to 820 at once, then 821, which was held back, and is live again from 822](docs/reconnect.svg)

The page remembers the end of the unbroken run of balls it has, not the newest number it has heard of, and reconnects to `/ws?matchId=demo&since=812`. The hub (`catchUp()` in `hub.ts`) then:

1. puts the socket in the room first, and **holds its live balls back**, so none can slip through while it looks for the missed ones;
2. sends every ball after `since`, in order, from memory, or from Postgres if memory doesn't go back that far;
3. sends the balls it held back, without those that were already sent;
4. goes live.

If a live ball ever doesn't follow the last one this fan got, steps 2 to 4 run again before it is sent. If a missing ball can't be found, the hub closes the socket rather than go live with a hole, and the page comes back with the same `since`. The tests check that the balls run on from `since + 1` without a gap or a double.

### Without a socket

Some networks block WebSockets. The page then asks `/balls?since=<seq>&after=<n>` once a second. While somebody does, the hub keeps the last hundred other messages of that match (chat, points, commentary, summaries), numbered by the clock, and puts those after `n` into the reply. The page hands them to the code that handles socket messages. If the server can't be sure what a page has missed, it says `again`, and the page reads the match, the chat and the leaderboard once more.

### The score on screen

A ball's message carries the ball and the score after it. The browser adds the ball to those it has and runs the same `buildMatchState()` as the server, so scorecard, partnership, chase and charts change without a request. If a ball is missing, or its score differs from the one in the message, the page keeps the server's last state and asks once for a new one.

### Predictions lock

A pick is checked against the match in memory: once a ball of that over exists, the answer is 409. Then one statement locks the match row `FOR SHARE` and saves the pick only if the match is still at the ball the check looked at. Storing a ball updates that same row, so a pick can't slip in behind the first ball of its over. If the match has moved on, the check runs again.

Everybody picks at the same moment, between two overs. So picks that arrive while others are being saved go out together in the next statement: 500 at once are a few statements, not 500 transactions queueing for the match row in front of the next ball.

An over is scored at its sixth legal ball, or when the innings ends: 10 points for the right range, 3 for the one next to it. Only picks without points are touched, so scoring twice changes nothing. The page works out a pick's points with the same function (`overOutcome` in `scorecard.ts`), so an over that ended while its fan was offline is settled as soon as the missed balls arrive.

The demo's next match starts one ball after the last, too soon to pick its first over in between. So that over opens during the second innings, and its pick has to name the next `cycle`. A late pick for this match can't land in the next one.

### Stopping the AI from inventing stats

No figure reaches a fan that code hasn't worked out or checked:
- *Ask:* code reads the question, and computes the answer from the stored balls only if it understood **every** word. If it doesn't know the wording, the model may pick one of the known question forms, and that choice goes through the same code again. It is rejected if it changes a player, team, over, innings or statistic. A player who isn't in the match is refused by name.
- *Commentary:* the model gets approved lines for this kind of ball and says them again in its own way. Code throws out what the ball doesn't prove, and adds the figures itself.
- *Summaries:* code writes the facts as plain sentences, the model says them again in its own words, and code reads every number and every claim in that. If it isn't true, fans get the facts as code wrote them.

How each works, how good it is and where it fails: [docs/AI.md](docs/AI.md).

### Reading a match never touches a ball's path

Each server keeps the match in memory (`services/live.ts`), and pages, polls and replays are answered from there.
- A ball this server stores, or hears about through Redis, is added at once.
- A copy that hasn't been confirmed for a second is compared with the database before it is used, with one small query for everybody who is waiting. That finds balls stored by a server this one can't hear, as happens during a deploy.
- If the database is slow or away, a page still opens from the copy (up to a minute old), and a poll gets a 503 rather than a wrong "nothing new".
- The simulator has two database connections of its own, for its lock and its writes. Fans share four others.

### Deploys, crashes, and a server that freezes

- **A deploy:** the old and the new server overlap, and only one may bowl. The new one, as long as it has a fan and not the match, asks for it over Postgres `NOTIFY`. The old one finishes its ball, frees the lock and closes its sockets with code 1012, and those fans reconnect to the new server with `since`. On SIGTERM a server does the same and exits.
- **A crash:** the lock is a Postgres advisory lock on the server's own connection, so it is free the moment the server is gone. The next server rebuilds the match from the stored balls.
- **A freeze:** a server that hangs without dying would keep the lock. So the one that waits looks at the newest ball every five seconds, and when none has been stored for 15, it has the database end the frozen server's session, and bowls.
- **Taking over**, a server scores overs that finished but weren't scored, voids picks for overs that will never be bowled, and gives a line to balls left without one.
- **Bad input can't stop a server:** `error` listeners are attached before anything is awaited, `/ws` addresses are parsed without throwing, and frames over 4 KB are refused.

### Limits and logins

They are generous, because a whole venue can share one address and opens the page at the same moment. The address is the one in Cloudflare's `CF-Connecting-IP`, and only on Render: elsewhere a visitor could write that header.

| What | Limit | Beyond it |
|---|---|---|
| Requests about matches | 300 a second for one address, 1,500 in a burst | `429`; the page waits and asks again |
| Open sockets | 2,000 for one address | `429`; the page polls instead |
| Long lists of old balls | 20 in 10 s for one address; from the database 6, and 12 for everybody | A reconnecting fan waits his turn; other requests get `429` |
| Data | 300 MB for one address, then 100 MB a day | `429`; one script can't use up the month's traffic |
| Wrong passwords | 10 for one account and 100 in all, from one address in 15 minutes | `429`; nobody can lock somebody else out |
| Chat | 5 in 10 s for a fan, 60 for one address | `429` |
| Ask | 120 a minute for one address | `429` |
| `/simulate` on the demo | 6 balls a call; 20 a minute for one address, 60 for all | `429`; test matches have no such limit |

Every `429` has a `Retry-After`. Passwords are hashed with bcrypt on Node's worker threads, so a crowd signing up doesn't hold up the match. A login lasts 7 days. Logging out ends that token on the server and no other login of the same account. With Redis the chat limit holds across servers; the others are counted by each server for itself.

A chat message then meets the rules for known abuse in English and Hindi, and the model judges the rest. A blocked one gets `422` and is never stored or sent on. If the model gives no verdict, a message aimed at somebody is held (`503`, send it again). Display names follow the same rules. [More](docs/AI.md#moderation)

## Trade-offs

| Chosen | Because | The price |
|---|---|---|
| **`seq` from a counter on the match row**, not in memory or from a database sequence | Correct after a restart and with several servers, and without the gaps a sequence leaves | One row lock per ball: nothing, at a ball every 2.5 s |
| **The scorecard is worked out**, not stored | It can't drift from the feed | About 130 balls to go through; the result is kept until the next ball |
| **One match id for ever, with a `cycle`**, not a new id per match | `since` works from one match into the next | Old balls pile up. When they fill 300 MB of the free 1 GB, in about three weeks, the oldest match goes |
| **Reads from memory**, not a query per page | A thousand fans cost one small query a second | Up to a second late, if a server we can't hear stored the ball |
| **Few database connections**, 4 for fans and 2 for the simulator | Aiven's free plan has 20, and two servers overlap during a deploy | Queries have to be avoided or put together |
| **One process** for API, sockets and page | One address, no CORS, one thing to keep alive | They share one processor. The sockets would move out first |
| **One server on the live site**, no Redis | Render's free plan runs one, so Redis would have nothing to connect | A deploy moves every fan. Two servers sharing a match through Redis are tested on every push (`redis.test.ts`) |
| **A small AI model that rewords**, not a large one that writes | It stays free, and a reworded line can be checked | Fewer surprises in the commentary |
| **AI lines for balls somebody watches**, not for all 35,000 a day | The free credit goes to balls that somebody sees. Ask and moderation have a share of their own | A match nobody watched keeps its written lines |
| **Without a verdict, chat holds what is aimed at somebody** | A threat doesn't get through because the AI is away | A friendly message to "you" may have to be sent again |
| **Web Push keys are made once and kept in Postgres** | No setup, and alerts survive a deploy | Whoever can read the database can read them |
| **Every byte sent is counted**, and the month is held against an even pace | Render stops a free site after 5 GB. This one becomes thrifty instead: `services/traffic.ts`, [more](docs/DEPLOY.md) | In such a month everybody is sent less, and the AI writes fewer lines |

If the model fails, is slow or has used up its calls, the call is skipped and code answers: a written line, the facts as a summary, Ask from its own rules. No feature waits for it.

## What breaks first at 100,000 fans

I haven't measured 100,000. This is the order I expect, with what I did measure ([tests and measurements](docs/TESTING.md#measured)).

1. **The hosting plan.** Watching costs about 1 MB per fan and hour, so the free host's 5 GB a month last for about 5,000 fan-hours: 100,000 fans would use them up in three minutes. *Fix:* pay for traffic, and put the page's files behind a CDN.
2. **WebSocket fan-out on one Node process.** A ball is written out once and then sent to every socket, one after another. With 3,000 sockets on a 2-core machine the slowest got it after 81 ms. At 100,000 one process will run out of time and memory; I don't know where exactly. *Fix:* several servers behind a load balancer, sharing balls through Redis. That path is built, and tested with two servers.
3. **The reconnect storm.** If the network blips, everybody comes back with `since` at once. *Already done:* replays come from memory, pages come back at different moments (growing waits with a random part), very long replays wait their turn so they can't crowd out short ones, and `since=0` brings two matches, not weeks of them. *Next:* spread the sockets over the servers.
4. **Writes: sign-ups, picks and chat.** Hashing a password takes processor time on purpose, so a crowd signing up waits: on the free server, 50 at once wait 22 seconds in the middle. Picks are saved in groups and hold up well. *Fix:* more processors, PgBouncer and a paid database.
5. **Chat moderation.** Commentary is one to four AI calls a ball however many are watching, and Ask costs nothing to compute, but moderation grows with the number of messages. *Fix:* a larger quota with the provider.

**What broke first and is fixed: the database connections, at about 200 fans.** Opening a page, polling and predicting shared a few connections with the code that stores each ball. With the database 40 ms away, 200 fans polling delayed a ball by 4 seconds, 200 opening the page together stopped the match for 12, and 200 predicting together held the next ball up for 15. With the same crowds every ball is on time now, and so it is with 1,000 opening the page, 1,000 polling or 500 predicting.
