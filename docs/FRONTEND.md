# Frontend (`client/src/`)

| Home (desktop) | Live (phone) | Scorecard (phone) |
|---|---|---|
| ![Home](screenshots/home-desktop.png) | ![Live](screenshots/live-phone.png) | ![Scorecard](screenshots/scorecard-phone.png) |

- **Design system:** `styles/tokens.css` (near-black `#080C13` surfaces, lime `#B5D334` only for active and selected states, red `#F05A67` only for live and wickets), then one file for each part of the page (`parts`, `layout`, `scoreboard`, `match`, `fans`, `ask`, `home`). A class is defined in one place; what a finger needs is in `touch.css`. Sections are separated by hairlines and type, not boxes. Manrope headings, Inter text, JetBrains Mono numbers with tabular figures. Fonts are bundled, so the offline scorecard keeps them.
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

- **During an update:** a page opened a moment before a new version may ask for files that are gone. `public/boot.js` notices that and loads the page again, up to four times.
- **Loading, empty, failed (`hooks/useList.ts`):** the match, the chat, the leaderboard and the fan's picks each say which of the three they are. "Nobody has written yet" is said only when the server has said so. What fails is asked for again by itself, after 2, 4, 8 seconds and so on, half a minute at most, and there is a button for those who don't want to wait. A list that was read once stays on the page if it can't be read again.
- **Chat box (`hooks/useChatBox.ts`):** each message is checked before anybody sees it, which takes a moment. So it leaves the box at once and stands in the list as "Checking…". Messages go one after another, in the order they were written, and one that is turned down stays there with the reason and a way to edit it or try again. What was typed, sent and asked is kept when the fan changes tabs.
