# ADR 0002: PostgreSQL as the source of truth

- **Status:** Accepted
- **Date:** 2026-12-12
- **Design doc:** §4, §7, §11 (caching), §12 (queues)

## Context

The invariant the whole system is built around: a seat, for a given event, is sold to at most one
order, under any concurrency, crash, duplicate request or retried webhook.

Several other stores will exist later (Redis for caching and coordination, a queue, logs and
metrics). We need one place that is authoritative, so that when those stores disagree or are lost,
there is a single answer.

## Decision

**PostgreSQL holds all authoritative state.** Anything that must never be wrong is enforced there,
as a constraint or a transaction, not in application code alone.

- Invariants are expressed as database constraints: `UNIQUE`, `CHECK`, foreign keys, exclusion
  where needed. For example `users.email` is `citext UNIQUE` and `users.status` has a `CHECK`.
- Concurrency control uses Postgres primitives (row locks, `SELECT ... FOR UPDATE`,
  `FOR UPDATE SKIP LOCKED`, advisory locks), not an external lock service.
- Redis is a **cache and an accelerator**, never the system of record. Losing Redis must degrade
  speed, not correctness.
- Writes that must be followed by a side effect (email, webhook) use a transactional **outbox**
  table in Postgres, so the event and the state change commit together.
- Schema changes are versioned SQL migrations applied by our own runner, with an advisory lock so
  concurrent deploys cannot both apply the same migration (`apps/api/src/db/migrate.ts`).

## Alternatives considered

- **Redis as the primary store for inventory.** Fast, but the guarantee then depends on persistence
  settings and on keeping two stores consistent. That is the exact failure we are designing against.
- **A document database.** The data is relational and the invariants are cross-row. Constraints and
  multi-row transactions are the point.
- **Event sourcing as the source of truth.** Doubles the model count and makes simple queries
  projections. Not justified yet (design doc §17).

## Trade-offs

- All write contention lands on one database. This is acceptable because the contested rows are
  narrow (seats of one event), and we address it with locking and indexes before reaching for
  replicas or sharding.
- Careful transaction design is required. A constraint that is not written is a bug that waits for
  production traffic.

## Consequences

- Every invariant gets a test against a real PostgreSQL, not a mock. This is why Testcontainers is
  in the test plan.
- Readiness (`/health/ready`) reflects the database, because an instance that cannot reach Postgres
  cannot serve correct traffic.
- Migrations are written for zero-downtime deploys: old and new application versions must run
  against the same schema at the same time (NFR-3.4).
