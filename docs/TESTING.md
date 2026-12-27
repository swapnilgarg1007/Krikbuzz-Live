# Tests and measurements

```bash
cd server
SKIP_CONTRACT=1 npx vitest run                     # unit and database tests, broken servers (DATABASE_URL: a throwaway Postgres)
npx vitest run test/contract.test.ts               # the contract, against a server on localhost:8080
TEST_BASE_URL=https://krikbuzz-live.onrender.com npx vitest run test/contract.test.ts   # same tests against production
```

- **Unit:** scorecard maths (wides, no-balls, byes, run outs), prediction scoring, the simulator plays valid matches, every kind of delivery comes up (a run out with a run or off a no-ball, five wides, four byes) and nothing after the winning run, the batter on strike after every kind of ball in 200 matches, rate limits, free hits.
- **A second scorer (`second-scorer.test.ts`):** written from the laws of cricket and not from the project's own code. It scores 300 matches again from the raw balls, and both must agree on every total, over, strike, figure and result. (Run once over 1,500 matches and 137,192 balls: no difference.)
- **Ask (`ask.test.ts`):** 775 fair questions and 77 it can't answer, 74 rarer ones with their exact answer, 40 everyday and Hinglish ones that must get the answer of the plain question, and 15 tricks that must get none, over 3,500 about one team or one innings, which may name nobody from the other one, over 1,000 figures compared with a separate count of the balls, at three stages of a match, 41 in Hindi script or Hinglish that must get the same answer as in English, and every wicket, head-to-head, over and count checked against an independent count over 60 random matches. A fake AI that lies, and rewordings the real model got wrong.
- **Commentary (`commentary.test.ts`):** 6,414 lines in all, true and false, for each kind of ball. 6,092 are what the real model wrote on the live site, read one by one and marked by Claude (`test/fixtures/nova-lines.txt` and `live-lines*.txt`); 322 were written to get past the checks (`commentary-lines.txt`). `npm run learn` turns the approved ones into what commentary should sound like, and a test fails if that was forgotten. The facts behind the lines (`commentary-facts.test.ts`), over 20,000 of them, are compared with a count made by other code.
- **Innings summaries (`summary.test.ts`):** 14,900 true sentences over 129 matches must pass the checks. 19,600 false ones must not, nor 12,300 true ones with the teams exchanged, 9,200 with another ending and 57,800 with another number of the match in the place of a right one.
- **Moderation (`moderation.test.ts`):** 1,952 messages in English, Hinglish, Hindi script and other Indian languages (`test/fixtures/chat.txt`), 843 to block, 105 that must at least wait while the AI is silent, 997 of fan talk and everyday chat that must pass, with the AI off, and 7 that only the AI can judge. (Run once, against false alarms: 293,562 English words, 26,604 Hindi ones in both scripts, 5.8 million pairs of words and 156,616 full Indian names. The rules of 26 Dec block nothing harmless among them that wasn't blocked before.) `llm.test.ts` covers the AI being rate limited, down or refused, and what is held then.
- **Page files (`page-files.test.ts`):** compressed copies unpack to the same file, browsers that can't unpack them get the plain one, and the service worker is never cached for good.
- **Display names (`names.test.ts`):** abuse that must be refused, also run together or in look-alike letters, and real names that must not be (Randive, Chodankar, Wankhede).
- **Broken on purpose (`server.test.ts`):** real servers with failing database writes, dropped connections, a database that goes away or is far away, 150 fans polling, opening the page and predicting together, one address asking for too much, two servers during a deploy, SIGTERM, a server that freezes without dying, a crash before an over is scored, and `/simulate` while a match ends. No ball may be lost, repeated or late.
- **Traffic (`http.test.ts`, `server.test.ts`):** a month simulated minute by minute, with 25 addresses that take all they can get, ends below 5 GB, and somebody new gets in every day. The count survives restarts, two servers at once and a database that is away. A real server whose month is nearly used up goes on serving fans.
- **The hub by itself (`hub.test.ts`):** a live ball with one missing before it is held until the missing one has been read. If that can't be found, the socket is closed and the page asks again: it never goes on with a hole.
- **The first question after a start (`warmup.test.ts`):** it must cost less than a third of what it does in a server that hasn't prepared for it. Measured on a tenth of a CPU on 26 Dec: it took 3.3 to 4 s and stretched the time between two balls to 4.6 to 5.2 s; now it takes 0.2 s at most, and the balls stay 2.5 s apart.
- **Redis (`redis.test.ts`):** two servers sharing balls, chat and the chat limit, with Redis connections dropping and Redis away.
- **Contract:** every required endpoint, 50 concurrent WebSocket clients that get every ball once, in order and within 1 s of the moment the server sent it (each client compares its clock with the server's first), both without `since` and with `since=0`, contiguous reconnect replay, prediction lock and duplicate rules, chat 422/429, admin-only simulate.
- **Deterministic match (admin-driven):** 5 simultaneous predictions for one over → exactly one accepted; lock on the first ball; points after the over are exactly 10/3/0; the scorecard equals the sum of stored balls; seq is gap-free; a finished match rejects more balls; recent reconnects are served from the memory cache.
- **Client:** the browser's score equals the server's after every ball of three matches, a pick is settled by the server's own rule after every ball of a match, no ball lost when replies arrive late or out of order, what is said after a break, every suggested question has an answer at any point of a match, how an answer is read aloud, where a click on a wicket alert leads (the service worker included), backoff (1 s → 15 s), ball labels (`cd client && npm test`).
- **Clean-up:** a contract test asserts fans see only `demo` and no test accounts on the leaderboard.
- **Documents (`docs.test.ts`):** `openapi.yaml` names every address of the API and no other, links lead somewhere, files that are named exist, and every setting is explained.
- **In a browser (`checks/pages.mjs`):** the built site in a real Chrome, on two phones and a laptop, and in Firefox and WebKit, the engine of Safari and of every browser on an iPhone (`browsers.yml`). How much a page jumps, and what the Tab key reaches, is tested in Chrome only. The score moves by itself, one fan reads what another writes, a pick is kept and gets its points, a suggested question is answered, the score stays without a network, and nothing is missing afterwards. The chat and the leaderboard are held back and made to fail: the page has to say so, and never that nobody has written. Every page is gone through with the keyboard, and read with text at 200%. It also fails if anything jumps while loading, if text is smaller than 12 px or a touch target than 44, or if axe-core finds a fault.
- **Old balls (`server.test.ts`, `db.test.ts`):** 12,000 old balls read page by page without a gap while the match goes on, and a full database that drops its oldest match and nothing else. Measured on a tenth of a CPU: one visitor asking for old pages without a pause once stretched the time between two balls from 2.5 s to 3.7 s; with smaller pages and a limit it stays at 2.5 s, also with 1.2 million balls stored.
- **Code layout:** `npm run format:check` (Prettier).
- **On every push:** the `ci` workflow runs all of this, contract, sockets and browser included, against a throwaway Postgres and Redis.
- **Against the live link:** the [live-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/live-check.yml) runs the full contract suite, 39 tests, on the deployed site from GitHub's servers. After a push it first waits until that version is live (the `X-Commit` header of `/api/health`). On 24 Dec it passed all of the then 36 in every run, with each ball reaching 50 WebSocket clients within 30 ms of one another. On 27 Dec the test began to measure the delay itself, from the server sending a ball to a client having it: over four runs, 66 balls to each of 50 clients. Half of them arrived within 91 to 131 ms, depending on the run, 95 in 100 within 215 ms, and the slowest of all after 675 ms. (The two clocks are compared over the socket, to within 0.13 s, so a figure can be out by that much.) One of them can only be tried there: insults in French, Spanish and German, which no rule of mine knows, sent to a private test match. The AI refused all three. (On 23 Dec one test failed: a broken address got a 520 from Render's network, before this server saw it. That test now judges only this server's own answers.)
- **Commentary, read by eye:** `commentary-sample.yml` prints some minutes of the live commentary, because a test can say that a line fits the ball, not that it is good. With `lab 200` it bowls 200 balls of a private match instead and prints every line the model wrote for them, shown or not, with the verdict.
- **The chat's AI, measured:** the same workflow with `chat` sends 159 messages the rules don't know to a private match, and prints what the real model said to each. 26 Dec: 69 of 73 abusive ones refused, none of 86 harmless ones.

## Bonus features on the live site

No unit test can show that these three work, so the [bonus-check workflow](https://github.com/swapnilgarg1007/Krikbuzz-Live/actions/workflows/bonus-check.yml) tries them in a real Chrome on the live site, on a machine with a screen, a mouse, a microphone and a speaker. On 24 Dec, in Chrome 159:

| What was done | What happened |
|---|---|
| "Who is the top scorer?" spoken into the microphone, then the same question in Hindi | Heard both times, answered on the screen, and read aloud (3 to 7 s of speech came out of the speaker) |
| Alerts turned on, and the site closed in every tab | The next three wickets were on the screen 0.2 to 0.3 s after the ball, and again so on 27 Dec. A click on an alert opened the match |
| Scorecard opened, network cut, page loaded again | The same score and the full scorecard, marked "Offline · saved score" |

![A wicket alert from Chrome, with the site closed](screenshots/wicket-alert.png)

The same workflow takes the pictures of the README and of [FRONTEND.md](FRONTEND.md) there, during a chase (`checks/pictures.mjs`).

On 27 Dec, on a Windows 11 PC with its own settings: while Windows was hiding Chrome's notifications, Chrome reported each alert as shown and nothing appeared. The page now notices this and says where to allow them. With them allowed, three wickets in a row were there within about 2 seconds. Alerts haven't been tried on an iPhone.

## Measured

On 23 Dec, on one 2-core machine that also ran the database and all the fans. The database was made to answer 40 ms away, as it would be between two cities, and the demo bowled a ball every 2.8 s, as it did then. "Before" is the version of that morning.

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

Google's Lighthouse, on 27 Dec with the built site on this machine, for a phone on slow 4G: home 100 for performance, the scorecard 96, the live match 94, and 100 each for accessibility, best practices and search. On a laptop the live match gets 100 in all four.

Render's free server has [a tenth of a CPU and runs as one instance](https://render.com/docs/scaling). With the same CPU limit set on this machine, 500 WebSocket fans got every ball within 40 ms, 200 polling fans got no errors and no ball more than 1.9 s late, and 200 people opening the page together all got it within 3.6 s. The internet adds its own delay on top.

## Test data never reaches fans

- Our automated tests sign up with one reserved domain, `@contract.test`. Only those accounts are hidden from the `demo` leaderboard and chat; every other address is a real fan, including `test.io` or `test.dev`.
- Test matches are removed after 24 hours and those accounts after an hour, by an hourly clean-up. Outside production, the tests also clean up after themselves through `POST /api/admin/purge-test-data`; in production that route doesn't exist.
- `GET /api/matches` returns only `demo` to fans. Admin test matches are listed for admins only.
- CI runs the tests against a throwaway Postgres service, never the production database.
- The `smoke` workflow checks the live site: health responds, exactly one match is listed, and `lastSeq` rises within 6 s. A failed run emails the repo owner. It is set to run every 30 minutes, but GitHub runs scheduled workflows when it has room: from 21 to 23 December that was 8 times.
