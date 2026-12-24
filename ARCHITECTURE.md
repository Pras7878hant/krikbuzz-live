# Architecture

## Single-origin deployment

The Render Blueprint creates one Node web service. The production Express process serves the built `client/dist` assets and `/api` routes from one origin, and upgrades `/ws` requests on that same HTTP server. This keeps browser API and WebSocket traffic same-origin. Vite proxies `/api` and `/ws` to `localhost:4000` during development.

The service connects to external MongoDB through `MONGODB_URI`. A single Render instance needs no Redis. The demo simulator is enabled by default in the Blueprint; production secrets and optional integrations are supplied as environment variables. The service listens on `PORT`, using 4000 locally and Render's configured service port in production.

## System flow

```mermaid
flowchart LR
  Browser[React client / PWA]
  API[Express API]
  Hub[WebSocket Hub]
  Ring[Per-match 500-ball ring buffer]
  Simulator[Ball Simulator]
  Mongo[(MongoDB Atlas)]
  AI[Groq / Gemini]
  Redis[(Optional Redis Pub/Sub)]

  Browser -->|REST /api| API
  Browser <-->|WebSocket /ws| Hub
  Hub <--> Ring
  API <--> Mongo
  Simulator -->|persist balls| Mongo
  Simulator -->|broadcast balls| Hub
  API -->|grounded Ask the Match| AI
  Hub -->|replay on cache miss| Mongo
  Hub <-->|cross-instance fan-out| Redis
  Simulator -->|commentary when viewers are active| AI
```

## Data model and indexes

| Collection | Purpose | Indexes |
| --- | --- | --- |
| `users` | Fan/admin identity and password hash | Unique `email` |
| `matches` | Current cycle, innings, score state, and last sequence | String match `_id` |
| `balls` | Ordered delivery facts, commentary, and score snapshots | Unique `{ matchId, seq }`; `{ matchId, innings, over }` |
| `predictions` | One prediction per user, match, cycle, innings, and over | Unique `{ matchId, userId, cycleNumber, innings, over }` |
| `messages` (`Message` model) | Persisted fan chat | `{ matchId, createdAt: -1 }` |
| `inningssummaries` | Generated/fallback innings summary and highlights | Unique `{ matchId, cycleNumber, innings }` |
| `pushsubscriptions` | Web Push endpoint and encryption keys | Unique `endpoint` |
| `simulatorleases` | Single-writer lease and pause state for the demo simulator | String `_id` (`demo`) |

The ball sequence is monotonic for a match and does not reset between cycles. Every 200th saved ball triggers deletion of records where `seq < currentSeq - 2000`. Because the cutoff is exclusive, the steady retention window is 2,001 sequence values per match, plus at most 199 newer records between prune points: about 2,001–2,200 balls. At the simulator's 2.8-second interval this is roughly 93 minutes of balls before the extra prune interval. The bound applies only to balls; chat and other collections need their own retention policy and Atlas storage monitoring.

## WebSocket delivery and replay

Each process maintains a per-match ring buffer capped at 500 balls. On connection, a client with a `since` cursor enters `REPLAYING`; the hub replays newer balls from the ring buffer or queries MongoDB when the requested range is not cached. Concurrent live frames are queued while replay runs. The hub flushes that queue, skips any sequence already sent, and only then transitions the connection to `LIVE`. Ball frames therefore remain strictly ordered across the replay/live boundary.

The WebSocket hub shares the HTTP server at `/ws`. It also answers protocol pings and closes connections that exceed the configured backpressure threshold. Clients can reconnect with `?matchId=demo&since=<lastSeq>` to request missing balls.

## Redis Pub/Sub scaling

With multiple app processes, the simulator writes each ball once to MongoDB, broadcasts it locally, then publishes the event to Redis. Other processes add the ball to their local ring buffer and broadcast to their own connected clients. Redis uses channels under `krikbuzz:match:<matchId>`; it is an event fan-out path, not durable storage. MongoDB remains the replay source when a process's 500-ball ring cannot satisfy a cursor.

[`docker-compose.scale.yml`](./docker-compose.scale.yml) runs Redis, two app instances, and Nginx. Only `app1` runs the simulator; both instances use the same MongoDB and Redis. [`nginx.scale.conf`](./nginx.scale.conf) load-balances HTTP traffic and forwards WebSocket Upgrade headers and long-lived connections.

## Grounded Ask the Match

Ask the Match follows three checks:

1. **Facts:** `buildMatchFacts` loads the active match cycle's balls and derives scorecard totals, batter/bowler rankings, over totals, and the last 12 deliveries.
2. **Restricted generation:** The AI is instructed to answer only from `MATCH_FACTS`, do no arithmetic, and use the exact refusal for unsupported topics. Clearly out-of-scope requests are refused before the AI call.
3. **Numeric verification and fallback:** Every number in a draft must occur in the facts (with innings ordinals 1 and 2 allowed). A failed, unavailable, or ungrounded draft is replaced by a deterministic response for supported intents, otherwise the fixed refusal.

## Active-viewer commentary

The live ball frame is persisted and broadcast before commentary generation starts. With no connected viewers, commentary uses a deterministic template without calling an AI provider. With viewers present, the router gets only the current ball facts and has a short timeout. Its result or template fallback is persisted to the ball and ring buffer, then broadcast as a separate commentary event. This keeps AI latency out of the delivery feed.

## Engineering trade-offs

- **Single-instance simplicity vs. horizontal fan-out:** The in-memory ring provides fast replay without Redis on the single-instance Render service. Optional Redis Pub/Sub forwards events between app instances; MongoDB remains the durable replay source.
- **Deterministic score math vs. LLM output:** Runs, wickets, overs, run rates, scorecards, and replay sequence ordering are computed from stored delivery facts. LLMs provide commentary, borderline moderation, and grounded answers, not score calculations.
- **Active-viewer gating:** Commentary generation calls an AI provider only while clients are watching; without viewers it uses a deterministic fallback to control latency and provider cost.
- **Replay state machine:** New clients enter `REPLAYING`, queue concurrent live frames, deduplicate by sequence, flush pending events, then enter `LIVE`. This avoids gaps or duplicates at the replay/live boundary.

## What breaks first at 100,000 concurrent fans

The 50-client load script is a functional/latency check, not a 100,000-connection capacity claim. At that scale the first pressure points are likely to be:

1. **Socket fan-out and process resources:** Each Node process owns its sockets and serializes/broadcasts every match event to local subscribers. File descriptors, memory per connection, event-loop time, and outbound network bandwidth become limiting; a slow client can also build buffered data.
2. **Cross-instance amplification:** A Redis Pub/Sub event reaches every subscribing process, and each process fans it out locally. More instances increase the number of Redis deliveries per event even when only some instances have interested clients.
3. **Ingress and reconnect bursts:** The load balancer, WebSocket handshake path, and replay queries can be overloaded by reconnect storms. MongoDB becomes the fallback for cursors outside the local 500-ball ring.
4. **Shared data and social endpoints:** API polling, chat writes, and unbounded chat/history retention add MongoDB load and storage beyond the rolling ball window. The chat limiter is currently process-local, so each instance would enforce a separate quota.
5. **Single simulator ownership:** Multiple simulator-enabled instances could generate competing streams. The current scale Compose setup avoids this by enabling it only on `app1`; a production worker should use explicit leader election or a single-writer queue.

Scale in stages: benchmark realistic fan-out and reconnect patterns; set per-instance connection and egress budgets; horizontally scale WebSocket gateways behind an Upgrade-capable load balancer; shard/partition connections by match; and use a dedicated event backbone with controlled fan-out rather than broadcasting every match to every gateway. Move rate limits to shared Redis, keep simulator writes single-owner, add replay pagination/retention policies, and autoscale on connection count, buffered bytes, event-loop lag, and network throughput. Validate each stage with production-like 50, 500, and larger-client tests before projecting capacity.
