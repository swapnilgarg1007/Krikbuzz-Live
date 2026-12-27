# Deploy (free, no credit card)

| Piece | Service (free plan) | Why |
|---|---|---|
| App (API + WebSockets + React) | **Render** free web service, Docker, `render.yaml` | Persistent Node process (the simulator never stops), WebSockets, HTTPS, auto-deploy on push |
| Database | **Aiven for PostgreSQL** free, region `do-blr` (Bangalore) | Always on, no expiry, 1 GB, TLS |
| AI | **Gemini** (OpenAI-compatible endpoint), optional Groq fallback | Free tier; a daily call budget keeps us inside it. The live site asks **Amazon Bedrock** first, paid from AWS credits, so that every ball gets an AI line |
| Keep-alive | The server pings its own public URL every 5 min, plus `.github/workflows/keepalive.yml` | Render's free plan sleeps after 15 min without inbound traffic; the demo must stay live |
| Live verification | `.github/workflows/live-check.yml` | Runs the full contract suite (50 WebSocket clients, replay, predictions…) against the live link |

**Why not serverless (e.g. Vercel)?** The always-live simulator and long-lived WebSocket fan-out need a process that never stops. Serverless functions end when their time limit runs out, and reconnecting clients can land on a different instance.

**Free-tier limits I designed around**
- **Render** gives 750 free instance hours per month, enough for one service running 24/7. Keep it the only free service in your Render workspace.
- **Render's free plan also includes [5 GB of outbound traffic a month](https://render.com/docs/outbound-bandwidth).** Everything the server sends counts: pages, live updates, writes to Postgres and requests to the AI. Without a payment method, going over it stops the site until the next month. What Render itself measured up to 26 Dec: 1.2 to 2 MB an hour with nobody watching, nearly all of it to the database, which makes about 1 GB a month; and 5 to 10 MB an hour while somebody watches, most of it the AI's requests. Each further fan adds about 1 MB an hour, and a first visit costs about 0.35 MB. To save, a tab that is in the background for 5 minutes, or untouched for three hours, pauses until the fan is back; page files go out compressed and are kept by the browser; and the AI has a daily cap.
- **Commentary for every ball** runs on Amazon Bedrock (Nova Micro) when `BEDROCK_API_KEY` is set: every ball watched by at least one fan gets an AI line, checked by a guardrail (99 in 100 of them on 25 Dec; the rest get a written one). Without Bedrock, free tiers allow only a few hundred calls a day, so commentary falls back to AI for wickets, fours and sixes and a template line for other balls. `LLM_DAILY_BUDGET` caps calls per day and reserves a share for Ask and moderation. Past the cap, everything falls back to deterministic code. `GET /api/admin/stats` shows today's usage.
- **Aiven's database stays small:** every ball is kept until they fill 300 MB of its 1 GB, and then the oldest go (`KEEP_BALLS_MB`), and the app uses 6 connections, 12 while two servers overlap during a deploy, of the plan's 20.
- **Free hosts sleep** after 15 minutes without a request. The server requests its own public address every 5 minutes, which has kept it awake: between two checks on 22 and 23 December it bowled 34,133 balls in 26.5 hours, one every 2.8 seconds, the interval of that day. The two scheduled workflows are a backup, not a guarantee, because GitHub runs them late.
- **Visitors could use up the month's traffic,** by mistake or on purpose, and then the site would be gone until the next month. So each address is sent 300 MB at most, and from then on 100 MB a day. And the server adds up everything it sends (`services/traffic.ts`; Linux counts it, the total is kept in Postgres) and compares that with an even pace: 0.9 GB in hand, the rest of 4.5 GB spread over the month. When it gets ahead of that, each address may be sent less, down to a fiftieth, and the AI writes lines for the big moments only, then none. In a simulated month, 25 addresses that take all they can get, day and night, end below 5 GB, and somebody new can still open the page and watch. Hundreds of such addresses would get through; that needs a CDN in front, or a paid plan. The admin page shows the month so far.

**Security:** no secrets in the repo; they are set only in the Render dashboard (`sync: false` in `render.yaml`). In production the server refuses to start with a weak `JWT_SECRET`, a weak `ADMIN_PASSWORD` or no `DATABASE_URL`. Postgres traffic is TLS, with full CA verification when `DATABASE_CA` is set. Passwords are hashed with bcrypt, away from the thread that serves the match.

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

## Settings

Copy `.env.example` to `.env`, in the root of the repo, and fill in `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD` (between its quotes, or everything from a `#` on is lost). The server reads that file when it starts; a variable that is already set wins. (Never commit `.env`. For a Postgres on your own machine: run `createdb krikbuzz` and use `postgres://user:password@localhost:5432/krikbuzz`, without `sslmode`. The tables are made at the first start.)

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
| `COMMENTARY_ONLY_WHEN_WATCHED` | Optional | `true` by default: AI commentary is only written while someone is watching. When a fan arrives, the match so far is filled in. `false` writes it for every ball, day and night |
| `COMMENTARY_PER_MINUTE` | Optional | Commentary calls to the AI a minute (default `80`). The live match needs about 30; the rest fills in the balls bowled before a fan came, and half is always kept for the live ones. If the provider answers 429, only the filling in pauses |
| `REDIS_URL` | Optional | Redis URL for multi-instance pub/sub & shared rate limiting |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | Optional | Primary OpenAI-compatible LLM provider (e.g., Gemini) |
| `LLM2_BASE_URL` / `LLM2_API_KEY` / `LLM2_MODEL` | Optional | Optional fallback OpenAI-compatible provider (e.g., Groq) |
| `BEDROCK_API_KEY` / `BEDROCK_REGION` / `BEDROCK_MODEL` | Optional | Optional Amazon Bedrock Converse provider (default Nova Micro). `BEDROCK_REGION` must be the region your AWS account is allowed to use: accounts made with the new AWS sign-up are tied to one home region, and API keys get HTTP 403 (`explicit deny in a service control policy`) elsewhere. The live site uses `ap-southeast-2` |
| `LLM_DAILY_BUDGET` / `LLM_USER_RESERVE` | Optional | Daily call cap for the OpenAI-compatible provider (default `400`), and the share of every provider's cap kept for Ask and moderation (default `0.3`) |
| `LLM_MODERATION_RESERVE` | Optional | The part of that share only chat moderation may use (default `0.15`), so a flood of questions can't switch it off |
| `DB_POOL_MAX` / `DB_FEED_POOL` | Optional | Database connections for fans (default `4`) and for the simulator alone (default `2`) |
| `READS_PER_SECOND` / `SOCKETS_PER_ADDRESS` / `CHAT_PER_ADDRESS` | Optional | Limits per address: requests about matches a second (default `300`, with bursts of 5 times that), open sockets (`2000`), chat messages in 10 s (`60`) |
| `DATA_PER_ADDRESS_MB` / `DATA_PER_ADDRESS_A_DAY_MB` | Optional | How much one address may be sent: so many MB to begin with (default `300`), then so many a day (`100`). It keeps one script from using up the month's traffic |
| `TRAFFIC_A_MONTH_MB` | Optional | How much the whole site may send in a month (default `4500` on Render, no limit elsewhere). When it runs ahead of an even pace, everybody gets less and the AI writes fewer lines |
| `DEMO_EXTRA_BALLS` | Optional | Balls an admin can add to the demo in a minute from one address (default `20`); all admins together three times as many |
| `KEEP_BALLS_MB` / `KEEP_CYCLES` | Optional | Balls are kept until they take up so many MB (default `300`, about three weeks; the rest of the 1 GB is for everything else Postgres writes). From then on the oldest match goes when a new one starts, but so many always stay (`2000`, a week) |
| `BEDROCK_DAILY_BUDGET` | Optional | AI calls a day on Bedrock (default `25000`) |
| `BALL_INTERVAL_MS` | Optional | Demo simulator interval in ms (default and maximum `2500`, so that a ball comes within 3 s even when the server is slow) |
| `DEMO_OVERS` | Optional | Overs per innings for the demo match (default `10`) |
| `PUBLIC_URL` | Optional | Public URL for self keep-alive pings |

Without LLM keys, the server automatically uses template commentary and deterministic scorecard-based Ask answers.

## Docker

```bash
docker build -t krikbuzz-live .
docker run -p 8080:8080 --env-file .env krikbuzz-live
```

Docker takes each line of that file as it is, so for this one leave out the quotes around `ADMIN_PASSWORD`.
