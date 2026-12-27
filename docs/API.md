# API

Base address: `https://krikbuzz-live.onrender.com`. Everything is JSON. For tools and generated clients: [openapi.yaml](openapi.yaml). Signed-in calls carry `Authorization: Bearer <token>`.

| Call                                                                          | Who       | Answer                                                                                                      | Errors beyond 400                                                                                       |
| ----------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                                             | all       | `{ "status": "ok" }`                                                                                        |                                                                                                         |
| `POST /api/auth/signup` `{email, password, name}`                             | all       | `201 { token, user }`                                                                                       | 409 email taken · 422 abusive name · 429                                                                |
| `POST /api/auth/login` `{email, password}`                                    | all       | `{ token, user }`                                                                                           | 401 wrong · 429 after 10 wrong passwords for one account, or 100 in all, from one address in 15 minutes |
| `GET /api/auth/me`                                                            | signed in | `{ user }`                                                                                                  | 401                                                                                                     |
| `GET /api/matches`                                                            | all       | `{ matches }`: the demo, and for admins their test matches                                                  |                                                                                                         |
| `GET /api/matches/:id` `?balls=1`                                             | all       | `{ match, state, predictionWindow, nextMatchWindow, summaries, lastMatch, viewers, balls? }`                | 404                                                                                                     |
| `GET /api/matches/:id/balls` `?since=`                                        | all       | `{ balls, older? }`                                                                                         | 404 · 429                                                                                               |
| `POST /api/matches/:id/predictions` `{innings, over, bucket, cycle?}`         | fan       | `201 { prediction }`                                                                                        | 401 · 409 locked, or already picked                                                                     |
| `GET /api/matches/:id/predictions/me`                                         | fan       | `{ predictions }`                                                                                           | 401                                                                                                     |
| `GET /api/matches/:id/leaderboard`                                            | all       | `{ leaderboard, me, fans }`: the top 20, your own place if signed in, and how many played                   | 404                                                                                                     |
| `GET /api/matches/:id/chat`                                                   | all       | `{ messages }`: the last 50 of three days                                                                   | 404                                                                                                     |
| `POST /api/matches/:id/chat` `{text}`                                         | fan       | `201 { message }`                                                                                           | 401 · 422 turned down · 429 too fast · 503 `{held: true}` it couldn't be checked, send it again         |
| `POST /api/matches/:id/ask` `{question}`                                      | all       | `{ answer, source, basis? }`                                                                                | 404 · 429                                                                                               |
| `POST /api/matches/:id/simulate` `{count?}`                                   | admin     | `201 { balls }`                                                                                             | 401 · 403 · 409 match over · 429                                                                        |
| `POST /api/matches` `{overs?}`                                                | admin     | `201 { match }`: a test match, bowled by `/simulate`, removed after a day                                   | 401 · 403 · 429                                                                                         |
| `GET /api/ai`                                                                 | all       | What the AI did since the server started, and what the checks did about it                                  |                                                                                                         |
| `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe` | all       | Wicket alerts (Web Push)                                                                                    | 429                                                                                                     |
| `GET /api/admin/stats`, `GET /api/admin/commentary`                           | admin     | Connections, AI calls, the month's traffic, and every line and summary the AI wrote lately with the verdict | 401 · 403                                                                                               |

Every `429` has a `Retry-After`. Errors look like `{ "error": "…" }`.

## Balls

`since` is the number (`seq`) of the last ball you have; the answer is every ball after it, in order. `seq` only ever grows, across matches too, and has no gaps. One answer holds the newest 5,000 balls at most; after twenty such long answers in 10 seconds, one address gets this match and the one before it instead. If there are older ones, `older` is the address of the 1,000 before them (six such pages in 10 seconds for one address, twelve for everybody, so that they can't slow the live feed): `/api/matches/demo/balls?since=0&before=27925`.

Two numbers in a ball are easy to get wrong:

- `over` is **0-based**. Ball 3.2 is `over: 3`, and the page calls it "over 4".
- `ballInOver` counts legal balls. After a wide or a no-ball it stays the same and `legal` is `false`.

With `&after=<n>` the answer also holds what a WebSocket would have brought since `n` (chat, points, commentary), and `at`, the next `n`. Pages on networks that block sockets use that.

## Predictions

`bucket` is `"0-5"`, `"6-10"` or `"11+"`. The over that is open is in `predictionWindow` of the match: `{"innings":1,"over":1,"label":"Innings 1, over 2"}`. A refused prediction names it too, as `open`. An over locks at its first ball, wides included. The right range earns 10 points, the one next to it 3.

The demo's next match starts one ball after the last, so its first over opens early, during the second innings. It is in `nextMatchWindow`, and is picked by sending its `cycle` too. Without `cycle` a pick means the match being played.

## Ask

`source` says how the answer came about: `data` (code answered), `ai` (the model reworded the question, then code answered), `refused` (the match data can't answer that) or `unclear` (it wasn't understood). `basis` names the balls the answer was worked out from.

## Live feed

`wss://krikbuzz-live.onrender.com/ws?matchId=demo&since=<seq>`

The server sends one JSON message at a time. First `hello`, then every ball after `since`, then `synced`, then whatever happens:

| `type`                              | When                                | Fields                                                              |
| ----------------------------------- | ----------------------------------- | ------------------------------------------------------------------- |
| `hello`                             | At once                             | `matchId`, `lastSeq`, `cycle`, `firstSeq` (where the replay begins) |
| `ball`                              | Missed balls, then live ones        | the ball, with `seq`; live ones also carry the score after it       |
| `synced`                            | The missed balls have all been sent | `lastSeq`                                                           |
| `commentary`                        | The line about a ball is ready      | `seq`, `text`, `source`: `ai` or `template`                         |
| `over_scored`, `leaderboard`        | An over is done, points are given   | the over and its runs; the top of the table                         |
| `chat`                              | A message passed moderation         | `message`                                                           |
| `innings_summary`                   | An innings is over                  | the text, three highlights, who wrote it                            |
| `new_match`, `match_end`, `viewers` | As they happen                      |                                                                     |

The server remembers the last 5,000 balls, more than three hours. With a `since` in there you get every ball after it. With an older one, `since=0` for example, the feed starts with the match before the one being played, and `firstSeq` says where that is; for older balls ask over HTTP. A replay of more than 1,000 balls may have to wait some seconds when twenty others have just been sent to the same address. Without `since` the feed starts with the next ball. Send `{"type":"ping","t":<number>}` to measure the delay; `pong` brings the number back. A match that doesn't exist is refused with a `404` before the socket opens. More than 20 messages in 10 seconds close the socket. Close code `1012` means the server is being replaced: connect again at once with the same `since`.

## Limits per address

300 requests a second about matches (bursts of 1,500), 2,000 open sockets, 120 questions and 60 sign-ups a minute, 40 chat messages in 10 seconds, and 300 MB of data to begin with, then 100 MB a day. They are generous because a whole venue can share one address. For a load test, run the server yourself and raise them ([settings](DEPLOY.md#settings)).
