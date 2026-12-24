# Tomato Backend Architecture

## System Diagram

```mermaid
flowchart LR
  C["Customer / Evaluator"] -->|HTTP + SSE| API["Express 5 API"]
  R["Rider App"] -->|GPS Pings & Accept| API
  P["Payment Gateway"] -->|HMAC Webhook| API

  API -->|SQL / Transactions| PG[("PostgreSQL 16")]
  API -->|GEO, LastSeen, RateLimit, PubSub| RD[("Redis 7")]
  API -->|Dispatch & Expiry Jobs| Q["BullMQ Queue"]

  Q --> W["Dispatch Worker"]
  W -->|Lock & Offer| PG
  W -->|Nearest Online Riders| RD

  SW["Sweepers (Offline & Dispatch)"] --> RD
  SW --> PG

  API -->|Tool Calling| LLM["Gemini API / Fallback"]
```

## Layers & Module Boundaries

- **Routes (`src/routes/`)**: Mount endpoints, auth middleware, rate limiters, and Zod validators.
- **Controllers (`src/controllers/`)**: Parse request params/body/headers and return HTTP responses (no business logic).
- **Services (`src/services/`)**: Orchestrate transactions, state machine rules, dispatch, ETA, SSE tracking, and AI support tools.
- **Models (`src/models/`)**: Execute all parameterized SQL queries against PostgreSQL (`pg`).
- **Workers (`src/workers/`)**: Run background BullMQ dispatch/expiry jobs and periodic sweepers (`offlineSweeper.js`, `dispatchSweeper.js`).

## Data Model (PostgreSQL + Redis)

### PostgreSQL (Source of Truth)
- **`users`**: `id`, `email`, `password_hash` (nullable for eval actors), `role` (`customer`, `restaurant`, `rider`, `admin`).
- **`customers` / `restaurants` / `riders`**: Role-specific profiles (`default_lat/lng`, restaurant `lat/lng`, rider `capacity`).
- **`orders`**: `id`, `customer_id`, `restaurant_id`, `assigned_rider_id`, `status` (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED | CANCELLED`), `total_paise` (integer paise), `delivery_lat/lng`.
- **`order_items`**: Line items (`name`, `quantity`, `unit_price_paise`).
- **`order_events`**: Immutable audit log of every status transition and `rider_assigned` event.
- **`idempotency_keys`**: `(customer_id, key)` primary key with `request_hash` and `order_id` for safe retries.
- **`offers`**: Dispatch offers (`PENDING`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `CANCELLED`) with partial unique indexes enforcing at most **1 `PENDING`** and **1 `ACCEPTED`** offer per order.
- **`payments`**: `event_id` primary key for replay-safe webhook deduplication.

### Redis (Fast Ephemeral State)
- **`riders:geo`** (`GEOADD` / `GEOSEARCH`): Latest rider coordinates in memory.
- **`riders:lastseen`** (`ZADD` / `ZRANGEBYSCORE`): Millisecond timestamps for 60s offline detection.
- **Pub/Sub (`order:<id>`, `rider:<id>:location`)**: Live fan-out to SSE tracking clients.
- **Fixed-window keys (`rl:*`)**: Per-IP and per-user rate limiting.
- **BullMQ (`dispatch`)**: `dispatch-order` and delayed `expire-offer` jobs.

## Key Trade-offs

1. **Postgres Row Locks + Partial Unique Indexes vs. Distributed Redis Locks:**
   Locking `order -> rider -> offer` in a consistent order inside Postgres transactions guarantees zero double assignments and zero capacity overbooking even under 300 parallel orders, while keeping Redis for fast geo queries and queues.
2. **Redis-Only Location Writes vs. Persisting Every GPS Ping:**
   Writing pings only to Redis (`GEOADD` + `ZADD` + `PUBLISH` in one pipeline) handles 2,000+ sequential pings in ~1s without saturating Postgres; historical GPS breadcrumbs are traded off for write throughput.
3. **SSE + Redis Pub/Sub vs. WebSockets:**
   Tracking is server-to-client only, so SSE (`GET /api/orders/:id/track`) works over standard HTTP with automatic browser `EventSource` support and minimal connection overhead.
4. **Live Tool Calling + Deterministic Fallback vs. RAG:**
   Order status, ETA, and delays change every few seconds, so vector embeddings would go stale. Function calling queries live Postgres/Redis data, and a deterministic fallback ensures answers remain available even when the LLM hits rate limits or timeouts.
