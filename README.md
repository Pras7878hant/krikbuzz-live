# Krikbuzz Live

A single-origin, mobile-first live cricket match centre. Express serves the API, WebSocket feed, and built React app; MongoDB stores match and social data, with optional Redis Pub/Sub for multi-instance fan-out.

**Live Demo:** [https://krikbuzz-live-o2c8.onrender.com](https://krikbuzz-live-o2c8.onrender.com)

## Run locally

Requires Node.js 22+ and a reachable MongoDB instance (local or Atlas).

```powershell
Copy-Item .env.example .env
npm run install:all
npm run dev
```

Set `MONGODB_URI` and `JWT_SECRET` in `.env`. The development client runs on Vite and proxies `/api` and `/ws` to the server on port 4000. To run the production-shaped app locally:

```powershell
npm run build
npm start
```

The server serves `client/dist` from the same origin when it exists. `ENABLE_SIMULATOR=true` starts the demo match feed.

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP and WebSocket listener port | `4000` locally; Render supplies its service port |
| `MONGODB_URI` | MongoDB connection string | Required |
| `JWT_SECRET` | Signs authentication tokens | Required |
| `ADMIN_EMAIL` | Seeded administrator email | `admin@krikbuzz.live` |
| `ADMIN_PASSWORD` | Seeded administrator password | Empty; configure for admin access |
| `GROQ_API_KEY` | Groq AI provider credential | Optional |
| `GROQ_FAST_MODEL` | Groq commentary/moderation model | `llama-3.1-8b-instant` |
| `GROQ_SMART_MODEL` | Groq Ask/summary model | `openai/gpt-oss-120b` |
| `GEMINI_API_KEY` | Google AI Studio fallback credential | Optional |
| `GEMINI_FALLBACK_MODEL` | Gemini commentary/moderation fallback | `gemma-4-31b-it` |
| `GEMINI_QA_FALLBACK_MODEL` | Gemini Ask/summary fallback | `gemini-3.5-flash-lite` |
| `REDIS_URL` | Optional cross-instance event bus | Unset for a single instance |
| `VAPID_PUBLIC_KEY` | Web Push public key | Optional |
| `VAPID_PRIVATE_KEY` | Web Push private key | Optional |
| `VAPID_SUBJECT` | VAPID contact URI | `mailto:admin@krikbuzz.live` |
| `ENABLE_SIMULATOR` | Starts the demo match simulator | `true` |
| `DEMO_OVERS_PER_INNINGS` | Simulator overs per innings | `10` |

Keep credentials out of source control. AI providers and Web Push are optional; deterministic AI and the rest of the app work without their keys.

## Feature checklist

- [x] **M1 — Monorepo and health API:** Node ESM workspace, Express health endpoint, Vite/React client, and server tests.
- [x] **M2 — Match data and simulator:** MongoDB match/ball storage, scorecard, and demo match simulation.
- [x] **M3 — Live WebSockets:** Native WebSocket delivery, replay from a sequence cursor, bounded in-memory ring buffer, and optional Redis Pub/Sub.
- [x] **M4 — Fan interaction:** Over-run predictions, scored leaderboard, rate-limited chat, and deterministic moderation filter.
- [x] **M5 — AI features:** Multi-provider router, async commentary, grounded Ask the Match, LLM moderation, and innings summaries.
- [x] **M6 — Broadcast client:** Mobile-first match centre, tabs, authentication, admin controls, push alerts, and voice interaction.
- [x] **M7 — Operations and verification:** Contract and WebSocket load scripts, Render Blueprint, and system documentation.
- [x] **G1 — Grounded Ask the Match:** Match-feed-only answers with numeric grounding checks, deterministic answers, and a fixed refusal for out-of-scope requests.
- [x] **G2 — Innings summary:** Persisted summary with three highlights and live broadcast at innings end.
- [x] **Bonus — Offline PWA:** Service-worker precache, network-first match data, cached match view, and reconnect support.
- [x] **Bonus — VAPID Wicket Push:** Optional wicket notifications to registered subscribers.
- [x] **Bonus — Voice Ask:** Speech recognition input and optional spoken answers.

### Submission feature status

- [x] Live scoreboard updates from the WebSocket feed; the demo simulator emits a ball about every 2.8 seconds.
- [x] Full batting/bowling scorecard and responsive over-by-over Manhattan chart.
- [x] Demo ball simulator with admin controls.
- [x] Over predictions and leaderboard.
- [x] Moderated fan chat with deterministic pre-filtering and AI review for borderline messages.
- [x] Database-grounded Ask the Match with numeric verification.
- [x] Offline PWA reload and reconnect support.
- [x] Optional VAPID wicket push notifications.
- [x] Voice Ask input and spoken responses.

## Where AI Is Used (and Where It Is Not)

AI is used for asynchronous ball commentary (Groq/Gemini, gated on active viewers, with deterministic fallback), borderline chat moderation, and database-grounded “Ask the Match” answers with numeric verification.

AI is not used for scorecard math, over/run-rate calculations, WebSocket replay ordering, or the deterministic profanity/spam pre-filter.

## Verification

Run the server test suite and client production build from the repository root:

```powershell
npm test
npm run build
```

Against a running deployment, run the live API contract checks and the 50-client WebSocket latency/reconnect test:

```powershell
npm run test:contract -- https://krikbuzz-live-o2c8.onrender.com
npm run test:load -- wss://krikbuzz-live-o2c8.onrender.com/ws
```

Both scripts default to `http://localhost:4000` and `ws://localhost:4000/ws`. The contract script creates fresh fan accounts and exercises live simulator state; the load script measures broadcast latency and sequence replay.

## Live Production Verification

- **Contract suite:** 15/15 checks passed against https://krikbuzz-live-o2c8.onrender.com.
- **50-client WebSocket load and reconnect:** 50 concurrent clients connected to `wss://krikbuzz-live-o2c8.onrender.com/ws`; calibrated latency p50 513.5 ms / p95 640.5 ms / p99 641.5 ms. Ten reconnecting clients had 0 gaps and 0 duplicates.
- **Server unit/integration suite:** 46/46 at the original submission verification; 47/47 after adding the completed-match Ask AI regression test.

## How to Test

Use **Continue as Demo Fan** for one-click fan access; no production admin credentials are needed. Confirm the **Simulated Live Feed · 2.8s/ball** label, then try the scorecard/chart, predictions, fan chat, and Ask the Match. Also test an offline PWA reload, VAPID wicket push (with VAPID keys and browser permission configured), and Voice Ask.

## Deployment

`render.yaml` describes a single free Node web service. Configure the required MongoDB URI and JWT secret (and any optional provider, Redis, or VAPID credentials) in Render before relying on those features. For the WebSocket replay, scaling, data retention, and high-concurrency design, see [ARCHITECTURE.md](./ARCHITECTURE.md).
