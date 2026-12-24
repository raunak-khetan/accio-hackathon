# Tomato Backend (Phase 1)

Food-delivery dispatch backend built with Node.js, Express 5 (ESM), PostgreSQL (`pg` with plain SQL), Zod, and JWT.

## Quick Start

1. **Start Postgres 16 & Redis 7**
   ```bash
   docker compose up -d
   ```

2. **Configure environment**
   Copy `.env.example` to `.env` and fill in your values (`JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, etc.).

3. **Install dependencies & run migrations**
   ```bash
   npm install
   npm run migrate
   ```

4. **Run the server**
   ```bash
   npm run dev
   ```
   - Health check: `GET /health`
   - Interactive API docs: `GET /docs` (OpenAPI JSON at `GET /openapi.json`)

5. **Run tests**
   ```bash
   npm test
   ```

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `NODE_ENV` | Runtime environment | `development` |
| `PORT` | HTTP server port | `3000` |
| `DATABASE_URL` | PostgreSQL connection string | `postgres://tomato:tomato@localhost:5432/tomato` |
| `REDIS_URL` | Redis connection string (Phase 2+) | `redis://localhost:6379` |
| `JWT_SECRET` | Secret used to sign and verify JWTs | *(required)* |
| `ADMIN_EMAIL` | Optional email for startup admin bootstrap | `""` |
| `ADMIN_PASSWORD` | Optional password for startup admin bootstrap | `""` |
| `ENABLE_EVAL` | Enables `POST /api/eval/actors` when `'true'` | `false` |

## Order State Machine

| From | To | Allowed Roles |
|---|---|---|
| `PLACED` | `ACCEPTED` | `admin` *(and payment webhook in Phase 2)* |
| `ACCEPTED` | `READY` | `restaurant`, `admin` |
| `READY` | `PICKED_UP` | `rider`, `admin` |
| `PICKED_UP` | `DELIVERED` | `rider`, `admin` |
| `PLACED` / `ACCEPTED` / `READY` | `CANCELLED` | `customer`, `restaurant`, `admin` |

`DELIVERED` and `CANCELLED` are terminal states. Illegal transitions return `409 INVALID_TRANSITION`; unauthorized actors return `403 FORBIDDEN`.

## Design Notes

- **Architecture:** `routes -> controllers -> services -> models`. Only models execute SQL; controllers stay free of business logic.
- **Money:** Stored and returned as integer paise (`total`), with `pg` type parser `20` configured to return `bigint` as JS `number`.
- **Idempotency:** `POST /api/orders` requires `Idempotency-Key` and claims `(customer_id, key)` via `INSERT ... ON CONFLICT DO NOTHING` inside a transaction. Replays return the existing order; mismatched payloads return `422 IDEMPOTENCY_CONFLICT`.
- **Concurrency:** `POST /api/orders/:id/status` locks the order row with `SELECT ... FOR UPDATE`, validates ownership and state transitions, writes `order_events`, and emits post-commit events via `src/utils/events.js`.
- **Standard Error Shape:** All errors return `{"error":{"code","message","details?","request_id"}}`.

## Phase 2

### Environment Variables
| Variable | Description | Default |
|---|---|---|
| `WEBHOOK_SECRET` | HMAC secret for verifying payment webhooks | `whsec_aiopen_r2_test` |
| `RIDER_OFFLINE_SECONDS` | Seconds before an idle rider is marked offline | `60` |

### Payment Webhook Signing
- `POST /api/payments/webhook` authenticates via `X-Signature: t=<unix>,v1=<hex>`.
- The signature is `HMAC-SHA256(WEBHOOK_SECRET, "<t>.<rawBody>")` checked with `crypto.timingSafeEqual` against `req.rawBody`.
- Events are deduplicated in `payments` (`ON CONFLICT DO NOTHING`) and transition `PLACED` orders to `ACCEPTED` as `system`.

### Rider Locations & Offline Detection
- `POST /api/riders/:id/location` writes to Redis only (no Postgres write) in a single pipeline:
  - `riders:geo` (`GEOADD` with longitude, latitude, rider ID)
  - `riders:lastseen` (`ZADD` with millisecond timestamp)
- `src/workers/offlineSweeper.js` runs every 5 seconds and removes riders whose `riders:lastseen` timestamp is older than `RIDER_OFFLINE_SECONDS` from both Redis keys.
- `findNearestRiders(lat, lng, radiusKm, limit)` queries `GEOSEARCH ... FROMLONLAT BYRADIUS ... ASC WITHDIST` and filters to online riders.

## Phase 3

### Environment Variables
| Variable | Description | Default |
|---|---|---|
| `OFFER_TTL_SECONDS` | Seconds a rider has to accept an offer | `30` |
| `DISPATCH_RADIUS_KM` | Initial search radius around the restaurant | `5` |
| `DISPATCH_MAX_RADIUS_KM` | Expanded fallback search radius | `10` |
| `DISPATCH_CONCURRENCY` | BullMQ worker concurrency | `10` |
| `DISPATCH_RETRY_SECONDS` | Interval for the safety-net dispatch sweeper | `10` |
| `DISPATCH_GIVE_UP_MINUTES` | Max age for retrying unassigned `READY` orders | `10` |
| `BATCH_NEAR_RULE_ENABLED` | Enables nearness check for a rider's second order | `true` |
| `BATCH_MAX_PICKUP_KM` | Max pickup distance for batching | `1.5` |
| `BATCH_MAX_DROP_KM` | Max drop-off distance for batching | `2.5` |

### Dispatch Flow
When an order transitions to `READY`, the post-commit event listener enqueues a deduplicated `dispatch-order` job on BullMQ. The worker finds the nearest online riders via Redis `GEOSEARCH`, atomically creates one `PENDING` offer in Postgres for the first eligible rider, and schedules an `expire-offer` job after `OFFER_TTL_SECONDS`. If the rider accepts in time, the offer is marked `ACCEPTED` and the rider is assigned; if it expires or the rider is busy, the order is re-dispatched to the next candidate.

### Concurrency & Correctness Q&A

1. **How do you prevent double assignment?**
   Every offer creation and acceptance locks the `orders` row first with `SELECT ... FOR UPDATE`, ensuring concurrent workers or riders serialize on the same order. Assignment uses a conditional update (`WHERE assigned_rider_id IS NULL AND status = 'READY'`) and marks the offer `ACCEPTED` (`WHERE status = 'PENDING'`). On top of row locks, Postgres partial unique indexes enforce at most one `PENDING` offer and one `ACCEPTED` offer per order at the database level.

2. **What happens when a rider accepts after the timeout?**
   Inside `acceptOffer`, the locked offer's `expires_at <= now()` check detects the expiry, updates the offer to `EXPIRED`, and commits that update before returning. After the transaction commits, the service enqueues a fresh `dispatch-order` job so the order is immediately offered to another rider. The late rider receives `409 OFFER_EXPIRED`, and the `EXPIRED` state is preserved instead of being rolled back.

3. **How does a rider never exceed capacity under parallel dispatch?**
   `tryCreateOffer` locks the `riders` row with `SELECT ... FOR UPDATE` after locking the order, serializing all concurrent offers for that same rider. Inside that same locked transaction, it counts both live assigned orders (`READY`, `PICKED_UP`) and unexpired `PENDING` offers (`expires_at > now()`), and rejects if `load >= capacity`. Because the count and the `INSERT INTO offers` happen in the same locked transaction, parallel dispatches can never overbook a rider.

## Phase 4

### Live Tracking Contract (`GET /api/orders/:id/track`)
- **Auth:** `Authorization: Bearer <token>` header or `?token=<jwt>` query parameter (for browser `EventSource`). Same visibility rules as `GET /api/orders/:id` (customer, restaurant, assigned rider, or admin).
- **Stream format:** `text/event-stream` unnamed events (`data: <json>\n\n`), with `: ping` heartbeats every `SSE_HEARTBEAT_SECONDS` (default `15`).
- **Five message types:**
  1. `snapshot` (sent immediately on connect):
     ```json
     {"type":"snapshot","order_id":"...","status":"READY","rider_id":null,"rider_location":null,"eta_seconds":null,"at":"2026-12-23T06:00:00.000Z"}
     ```
  2. `status` (order status change):
     ```json
     {"type":"status","order_id":"...","status":"PICKED_UP","rider_id":"...","rider_location":{"lat":12.9716,"lng":77.5946},"eta_seconds":420,"at":"2026-12-23T06:01:00.000Z"}
     ```
  3. `rider_assigned` (rider accepted offer):
     ```json
     {"type":"rider_assigned","order_id":"...","status":"READY","rider_id":"...","rider_location":{"lat":12.965,"lng":77.5946},"eta_seconds":610,"at":"2026-12-23T06:02:00.000Z"}
     ```
  4. `location` (rider GPS ping):
     ```json
     {"type":"location","order_id":"...","status":"PICKED_UP","rider_id":"...","rider_location":{"lat":12.978,"lng":77.5946},"eta_seconds":210,"at":"2026-12-23T06:03:00.000Z"}
     ```
  5. `end` (sent when order is `DELIVERED` or `CANCELLED`, then stream closes):
     ```json
     {"type":"end","order_id":"...","status":"DELIVERED","rider_id":"...","rider_location":{"lat":12.9816,"lng":77.5946},"eta_seconds":0,"at":"2026-12-23T06:05:00.000Z"}
     ```

### ETA Formula
- `eta_seconds = Math.round((km * ROAD_DISTANCE_FACTOR / AVERAGE_SPEED_KMH) * 3600)`
- Before `PICKED_UP`: `km = distance(rider -> restaurant) + distance(restaurant -> delivery)`.
- At `PICKED_UP`: `km = distance(rider -> delivery)`.
- `DELIVERED` returns `0`; `CANCELLED`, unassigned, or offline/missing rider location returns `null`.
- Env defaults: `AVERAGE_SPEED_KMH=25`, `ROAD_DISTANCE_FACTOR=1.3`.

### How Location Writes Scale
- `POST /api/riders/:id/location` writes **only to Redis** (no Postgres write) in a single pipeline: `GEOADD riders:geo`, `ZADD riders:lastseen`, and `PUBLISH rider:<riderId>:location`.
- A single dedicated `redis.duplicate()` subscriber in `trackingHub.service.js` fans out updates in memory to all connected SSE clients on a channel and unsubscribes when the last client disconnects.

### Rate Limiting
| Scope | Limit | Key | Exempt |
|---|---|---|---|
| `/api/auth/*` | `RATE_LIMIT_AUTH_PER_MINUTE` (`20`/min) | Client IP | When `RATE_LIMIT_ENABLED=false` |
| Write methods (`POST`, `PUT`, `PATCH`, `DELETE`) | `RATE_LIMIT_WRITES_PER_MINUTE` (`300`/min) | Authenticated user ID (fallback: IP) | `GET` requests, `/api/payments/webhook`, `/api/eval/*` |

### Simulator
1. Start the server with `ENABLE_EVAL=true` (`npm run dev` or `npm start`).
2. Run `npm run simulate` (optional overrides: `BASE_URL`, `RIDERS`, `ORDERS`, `ORDER_SPREAD_SECONDS`, `SIM_SPEED_KMH`, `PING_INTERVAL_SECONDS`, `TRACK_SAMPLE`, `WEBHOOK_SECRET`).

## Support Bot

### Why Tool Calling Instead of RAG
Order status, rider assignment, live ETA, and stage delays change every few seconds in Postgres and Redis. Storing live operational state in a vector database would go stale immediately; instead, Gemini calls typed tools that query live Postgres/Redis data on every question and formats its answer strictly from those tool results.

### Support Tools & Ownership Rule
- `get_order({ order_id })`: returns status, total, timestamps, and `rider_assigned`.
- `get_order_timeline({ order_id })`: chronological `order_events` list.
- `get_tracking({ order_id })`: live `rider_location` and `eta_seconds`.
- `get_delay_analysis({ order_id })`: `classifyDelay` output for the order.
- `list_my_recent_orders({})`: caller's 5 newest orders (empty list for `admin`).
- **Ownership:** Customers can only read their own orders (`admin` can read any). Missing, malformed, or another customer's order IDs all return the exact same `{ error: "ORDER_NOT_FOUND" }` object so no order existence leaks.

### Deterministic Fallback
If Gemini is unconfigured, times out, returns an error/rate limit, answers without calling a tool, or hits the 4-call loop limit, `supportFallback.service.js` answers directly from the same tools using fixed, factual templates (`source: "fallback"`).

### Delay Categories & Thresholds
| Category | Stage | Env Threshold (default) |
|---|---|---|
| `PAYMENT_DELAY` | `PLACED -> ACCEPTED` | `DELAY_PAYMENT_SECONDS` (`120`s) |
| `RESTAURANT_SLOW` | `ACCEPTED -> READY` | `DELAY_PREP_SECONDS` (`900`s) |
| `NO_RIDER_AVAILABLE` | `READY -> rider_assigned` | `DELAY_DISPATCH_SECONDS` (`120`s) |
| `RIDER_SLOW_TO_PICKUP` | `rider_assigned -> PICKED_UP` | `DELAY_PICKUP_SECONDS` (`600`s) |
| `RIDER_SLOW_TO_DELIVER` | `PICKED_UP -> DELIVERED` | `DELAY_DELIVERY_SECONDS` (`1200`s) |

### Environment Variables
`LLM_PROVIDER=gemini`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_TIMEOUT_SECONDS=20`, `SUPPORT_ASKS_PER_MINUTE=20`, plus the five `DELAY_*_SECONDS` thresholds.

### Running the Support Evaluation
1. Start the server with `ENABLE_EVAL=true` and your `LLM_API_KEY` / `LLM_MODEL` in `.env`.
2. Run `npm run support:eval`.

## Deployment (Render / Docker)

- **`Dockerfile` & `.dockerignore`**: Builds a production `node:20-alpine` image (`npm ci --omit=dev`) and runs `npm run migrate && npm start` on startup.
- **`render.yaml`**: Render Blueprint provisioning Postgres (`tomato-db`), Redis (`tomato-redis`), and the `tomato-backend` Docker web service with `/health` check.
- **Deploy steps on Railway / Render:**
  1. Push the repository to GitHub/GitLab.
  2. Create a Docker web service pointing to the repo, attach Postgres (e.g. Neon) and Redis, and set the env vars from `.env.example`.

## Test Logins & Actors

- **Admin login:** Bootstrapped on startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` (`POST /api/auth/login`).
- **Customer signup/login:** `POST /api/auth/register` creates a `customer` account; `POST /api/auth/login` returns a JWT.
- **Bulk test actors (when `ENABLE_EVAL=true`):** Call `POST /api/eval/actors` with `{ riders, restaurants, customers, near, rider_capacity }` to generate ready-to-use `id`s and JWT `token`s for all roles.

## Feature Status

| Feature | Status | Notes |
|---|---|---|
| Auth, roles & OpenAPI `/docs` | Complete | Customer signup, login, admin bootstrap, Swagger UI |
| Orders, state machine & idempotency | Complete | `Idempotency-Key` race protection, `SELECT ... FOR UPDATE` |
| Payment webhook | Complete | HMAC-SHA256 `X-Signature` on `rawBody` + replay deduplication |
| Rider locations & offline sweeper | Complete | Redis `GEOADD`/`ZADD`/`GEOSEARCH`, 5s offline sweeper |
| Dispatch worker, offers & batching | Complete | BullMQ queue, 30s TTL, atomic claim, nearness batching |
| Live SSE tracking & ETA | Complete | `GET /api/orders/:id/track`, Redis pub/sub, `eta_seconds` |
| Simulator & rate limiting | Complete | `npm run simulate`, Redis fixed-window limiter |
| AI Support Bot & delay analytics | Complete | Gemini function calling + deterministic fallback, `/api/support/delays` |

## AI Usage Log

- **Development assistance:** Used AI coding assistant (Antigravity) to scaffold modules, write unit/integration tests, and generate documentation (`README.md`, `ARCHITECTURE.md`) under human review and test verification (`89/89` tests passing).
- **Runtime AI (`POST /api/support/ask`):** Uses `@google/genai` with strict tool calling (`get_order`, `get_order_timeline`, `get_tracking`, `get_delay_analysis`, `list_my_recent_orders`) and a deterministic fallback so no order state is ever hallucinated.
