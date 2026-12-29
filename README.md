# Order Queue Service

Microservice-style order processing in Node.js + TypeScript: an **API service** accepts orders instantly and a **worker service** processes them asynchronously from a queue, with retries, exponential backoff, a dead-letter queue, idempotency keys and rate limiting.

Built to show the backend depth behind warehouse/order systems: what happens when 1,000 orders arrive together, a downstream service fails, or a client retries a request.

## Architecture

```mermaid
flowchart LR
  Client -->|POST /api/orders + Idempotency-Key| API[API service]
  API -->|202 Accepted, enqueue job| Q[(Redis queue<br/>BullMQ)]
  API -->|order record| Store[(Redis order store)]
  Q --> W1[Worker 1]
  Q --> W2[Worker 2]
  W1 -->|payment + inventory| Done[completed]
  W1 -->|fail| Retry[retry with<br/>exponential backoff]
  Retry --> Q
  W1 -->|max attempts| DLQ[(Dead-letter queue)]
  Client -->|GET /api/orders/:id| API
```

- **API service** (`src/api-main.ts`) — validates, checks the idempotency key, stores the order as `queued`, enqueues a job, returns `202` immediately. It never waits for payment/inventory.
- **Worker service** (`src/worker-main.ts`) — pulls jobs with configurable concurrency, marks `processing`, simulates payment + inventory reservation, then `completed`. Scale by running more worker replicas.
- **Queue** — BullMQ on Redis in production (`src/queue/bullmq-queue.ts`). The same `OrderQueue` interface has an in-memory driver (`src/queue/in-memory-queue.ts`) for the free live demo and tests, where no paid Redis is available. In-memory jobs/orders do not survive a restart; Redis is what fixes that.
- **Order store** — Redis hash + idempotency keys when `REDIS_URL` is set, so separate API/worker processes share state; in-memory otherwise. In a larger system this would be PostgreSQL with Redis only for the queue.
- **Combined mode** (`src/index.ts`) — API + worker in one process, used for the free demo deploy.

## Reliability patterns

| Pattern | How it works here |
|---|---|
| Async processing | API returns `202` in milliseconds; slow work happens in the worker |
| Retry + backoff | Failed jobs retry up to `MAX_ATTEMPTS` (default 3) with exponential backoff (`BACKOFF_MS` × 2^attempt) |
| Dead-letter queue | Jobs that exhaust attempts move to the DLQ (`GET /api/dlq`) instead of vanishing |
| Idempotency | Same `Idempotency-Key` returns the existing order with `200` and queues no second job — safe client retries |
| Rate limiting | `POST /api/orders` limited per IP (60/min) with standard rate-limit headers |
| Status tracking | `queued → processing → retrying → completed / dead_letter`, with an event history per order |
| Observability | `GET /health`, `GET /metrics` (queue waiting/active/completed/failed/DLQ + orders by status) |

## API

| Method | Route | Description |
|---|---|---|
| `GET` | `/` | Live demo page — submit orders and watch the queue |
| `GET` | `/health` | Health + queue driver |
| `GET` | `/metrics` | Queue and order metrics |
| `POST` | `/api/orders` | Create order (header `Idempotency-Key` optional). `202` new, `200` duplicate, `400` invalid, `429` rate-limited |
| `GET` | `/api/orders` | List orders, newest first |
| `GET` | `/api/orders/:id` | One order with status + events (`404` if missing) |
| `GET` | `/api/queue` | Queue counts |
| `GET` | `/api/dlq` | Dead-letter jobs |

```bash
curl -X POST localhost:3000/api/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-123' \
  -d '{"customer":"Acme Retail","items":[{"sku":"SKU-100","qty":2,"price":499}]}'
```

`simulateFailures` in the body is a demo/testing hook: the worker fails that many attempts before succeeding (`99` = always fails → DLQ).

## Run it

**Demo mode (no Redis):**
```bash
npm install
npm run dev        # API + worker in one process, http://localhost:3000
```

**Microservice mode (Redis, separate API + workers):**
```bash
docker compose up --build   # redis + api + 2 worker replicas
# or manually:
REDIS_URL=redis://localhost:6379 npm run dev:api
REDIS_URL=redis://localhost:6379 npm run dev:worker
```

**Tests** (enqueue, completion, idempotency, retry/backoff, DLQ, validation, metrics):
```bash
npm test
```

## Configuration

| Env | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | API port |
| `REDIS_URL` | unset | Set for BullMQ + Redis store; unset = in-memory demo mode |
| `MAX_ATTEMPTS` | `3` | Attempts before dead-letter |
| `BACKOFF_MS` | `700` | Base retry delay, doubled each attempt |
| `WORKER_CONCURRENCY` | `3` | Jobs processed in parallel per worker |

## Honest limits / next steps

- Demo deploy runs in-memory mode on a free tier: data resets on restart and cold starts take ~50s after idle. Production mode is the Docker Compose / Redis setup above.
- Order store is Redis for simplicity; a real system would keep orders in PostgreSQL (source of truth) and use Redis only for queueing, with an outbox pattern so the DB write and enqueue cannot diverge.
- Next: DLQ replay endpoint, per-tenant rate limits, Prometheus metrics, graceful shutdown draining active jobs.
