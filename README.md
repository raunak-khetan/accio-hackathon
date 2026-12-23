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
