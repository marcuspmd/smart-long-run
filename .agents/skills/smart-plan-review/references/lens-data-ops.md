# Lens: Risk & Operations

The Risk & Operations lens evaluates post-merge production realities: zero-downtime database migrations, in-flight state continuity, multi-tenancy isolation, caching failure modes, security/PII protection, and observability.

---

## 1. Database Migrations & Persistence (R3)

Database changes are among the highest-risk operations in modern engineering.

### Zero-Downtime Expand / Contract Pattern
- Does the plan add a `NOT NULL` constraint without a default value or backfill strategy?
- Does the plan drop or rename a column in a single deployment step?
  - *Rule*: Column renames must be a three-step phased deployment (Expand: dual write → Backfill → Contract: drop old column).
- Table Locks:
  - Does the migration add indexes on high-volume tables concurrently (`CREATE INDEX CONCURRENTLY` in Postgres, or online schema change in MySQL)?
  - Will the migration block active transactions during peak hours?
- Rollback Strategy:
  - If the deployment fails after the migration runs, can the previous application version still run against the new schema?
  - Is there an explicit down-migration or safe fallback?

---

## 2. Active Sessions & In-Flight State

- **Session Invalidation**: Does changing a session payload structure crash active user sessions upon deserialization?
- **Async Jobs in Flight**: If a background queue (Celery, BullMQ, Sidekiq) contains jobs enqueued by the old version, will the new consumer fail to parse them?
- **WebSocket / SSE Connections**: If message schemas change, do connected real-time clients break before refreshing their frontend bundle?

---

## 3. Caching & Invalidation Architecture

- **Cache TTL & Expiration**: Does every new cached key have an explicit TTL?
- **Invalidation Triggers**: Who invalidates the cache when the underlying database row mutates? Is invalidation transactional or prone to stale data?
- **Cache Stampede / Dogpiling**: If a high-volume cache key expires, will 1,000 concurrent requests hammer the database simultaneously?
- **Tenant Isolation**: Are cache keys strictly prefixed with tenant ID (`tenant:{id}:resource:{id}`)?

---

## 4. Multi-Tenancy & Data Isolation

- Can data belonging to Tenant A ever be returned to Tenant B?
- Are repository queries scoped with `where tenant_id = ?` by default or via global query filters?
- Does the plan introduce cross-tenant joins or unpartitioned aggregation jobs?

---

## 5. Security & Privacy (PII)

- **Sensitive Attributes**: Does the plan propose logging, caching, or persisting passwords, credit card numbers, tokens, or PII?
- **Encryption**: Is sensitive persistent data encrypted at rest (CMEK / envelope encryption) and in transit?
- **Authorization**: Does the plan specify authorization checks at the boundary (controller/middleware) AND at the domain layer?

---

## 6. Observability & Operational Resilience

- **Failure Visibility**: When a remote dependency fails, will the system emit structured logs with correlation IDs (`trace_id`, `request_id`)?
- **Timeouts & Circuit Breakers**: Does every external HTTP/gRPC call have an explicit timeout? An unbounded HTTP call is a production outage waiting to happen.
- **Rate Limits & Backpressure**: If an external webhook delivers 50,000 requests in 10 seconds, does the plan protect the application from cascading failure?

