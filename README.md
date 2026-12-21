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
