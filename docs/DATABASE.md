# Database

How the database is set up and changed today. The target schema for later phases is in
[ARCHITECTURE.md §7](ARCHITECTURE.md); this file describes what actually exists.

Decisions behind this: [ADR 0002](adr/0002-postgresql-as-source-of-truth.md),
[ADR 0003](adr/0003-drizzle-over-prisma.md), [ADR 0004](adr/0004-uuidv7-primary-keys.md).

## Connection

Configured by one environment variable, validated at startup by `packages/config/src/env.ts`:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DBNAME
```

The app refuses to start if it is missing or not a URL. `.env` is gitignored; `.env.example` holds
placeholders only.

The pool lives in `apps/api/src/db/client.ts` and exports `pool` (`pg.Pool`) and `db` (Drizzle).

| Setting                   | Value      | Why                                                        |
| ------------------------- | ---------- | ---------------------------------------------------------- |
| `max` / `min`             | 10 / 2     | Bounded so one process cannot exhaust Postgres connections |
| `idleTimeoutMillis`       | 30 000     | Release connections that are not being used                |
| `connectionTimeoutMillis` | 5 000      | Fail fast when the pool is exhausted instead of queueing   |
| `statement_timeout`       | 10 000     | A runaway query cannot hold locks forever                  |
| `application_name`        | ticket-api | Shows in `pg_stat_activity`, to see who holds a lock       |

The pool is closed during graceful shutdown (an `onClose` hook in `server.ts`), after in-flight
requests finish.

## Migrations

Plain SQL files in `apps/api/src/db/migrations/`, named `NNNN_description.sql`, applied in filename
order by `apps/api/src/db/migrate.ts`.

```
pnpm migrate
```

How the runner behaves:

- Takes a PostgreSQL **advisory lock** on one dedicated connection, so two instances migrating at
  once cannot both apply the same file. The second waits, then finds nothing left to do.
- Records each applied file in `_migrations` (`name`, `checksum`, `applied_at`).
- Applies each file and its `_migrations` row in **one transaction**: it all commits or all rolls
  back.
- Stores a SHA-256 **checksum** and refuses to continue if an applied file was edited afterwards.
- Runs with `statement_timeout = 0` on its own connection, since migrations can be slow.

Rules for writing migrations:

1. **Never edit an applied migration.** Write a new one.
2. Deploys are zero-downtime: old and new application versions run against the same schema at the
   same time. Prefer additive changes (add a nullable column, backfill, then tighten) over renames
   and drops in a single step.
3. Express invariants as constraints (`UNIQUE`, `CHECK`, foreign keys), not only in application code.
4. Use `text` + `CHECK` instead of native `ENUM` types, so values can change in a plain migration.

## Current schema

Applied by `0001_init.sql`.

**Extensions:** `pgcrypto`, `citext`.

**`users`**

| Column              | Type          | Notes                                                        |
| ------------------- | ------------- | ------------------------------------------------------------ |
| `id`                | `uuid`        | Primary key. No default: the app generates UUIDv7            |
| `email`             | `citext`      | `NOT NULL UNIQUE`. Case-insensitive by type                  |
| `password_hash`     | `text`        | `NOT NULL`                                                   |
| `display_name`      | `text`        | `NOT NULL`                                                   |
| `email_verified_at` | `timestamptz` | Null until verified                                          |
| `status`            | `text`        | `CHECK` in (`active`, `locked`, `deleted`), default `active` |
| `created_at`        | `timestamptz` | Default `now()`                                              |
| `updated_at`        | `timestamptz` | Default `now()`. Not auto-updated yet (no trigger)           |

**`_migrations`**: the runner's own bookkeeping table. Do not edit by hand.

## Local setup

Create an empty database and point `DATABASE_URL` at it, then run `pnpm migrate`. Names are
case-sensitive when quoted: a database created as `"Ticket_Booking"` must be spelled exactly that way
in the URL.

`docker-compose.yml` defines a PostgreSQL 17 container with a healthcheck, which will become the
standard local setup.

## Tests

Integration tests run against a real PostgreSQL, because the guarantees we care about (constraints,
locks, transactions) are properties of the database and do not exist in a mock.

`apps/api/src/testing/test-database.ts` provides `createTestDatabase()`. It creates an empty,
uniquely named database (`test_<random>`) on the server `DATABASE_URL` points at, applies the
migrations, and returns a pool, a Drizzle instance and a `drop()` function. Each test file creates
its own database in `beforeAll` and drops it in `afterAll`, so files are isolated and run in
parallel. The role in `DATABASE_URL` must be allowed to `CREATE DATABASE`.

- `src/db/migrate.integration.test.ts`: the `users` table's columns and constraints, and the runner
  (ordering, idempotence, rollback, checksum protection, two instances migrating at once).
- `src/health.integration.test.ts`: readiness and `/health` against a live database and against one
  that is unreachable.

`pnpm test` loads the repo-root `.env` (see `apps/api/vitest.config.ts`). In CI, the workflow starts a
PostgreSQL service and sets `DATABASE_URL`.

## Domain model

The rules the booking system must obey, written down before any table or route depends on them
(milestone M1). The target schema is in [ARCHITECTURE.md §7](ARCHITECTURE.md); this section is the
behaviour that schema has to support. It grows one machine at a time.

### How state machines work here

A thing that moves through fixed states (a seat, a reservation, an order, a payment) gets a **state
machine**: a table that says, for each state, which events are allowed and where each one leads.
Reasoning: [ADR 0006](adr/0006-state-machines-keyed-by-event.md).

- **Keyed by (state, event), not (from, to).** The same change can be legal for one reason and illegal
  for another: a refund may free a sold seat, an expiring timer may not. Only the event tells them apart.
- **One module per machine, and only it changes a status.** Code asks `machine.next(state, event)` and
  gets the new state, or an `IllegalTransitionError` (HTTP 409, code `ILLEGAL_STATE_TRANSITION`).
- **Every state is declared.** Leaving a state out of the table is a compile error. A state with no
  events is terminal.
- **Exhaustively tested.** Each machine's test lists the legal transitions by hand, then checks every
  state × event pair: legal ones give the expected state, all others throw. The expected table is
  never read back from the machine.
- **Legal is not the same as atomic.** The machine decides whether a move is allowed. It cannot stop
  two requests from making the same move at once. The database write must still be conditional
  (`UPDATE ... WHERE status = '<expected>'`, or a row lock) so exactly one wins.

The shared primitive is `apps/api/src/shared/state-machine.ts`. Each machine lives in
`apps/api/src/modules/bookings/` as it is added.

## Not built yet

- Drizzle table definitions (`src/db/schema/`). The queries that need them come with auth.
- Tables beyond `users` (sessions, venues, events, seats, reservations, orders, payments, tickets,
  outbox): see ARCHITECTURE.md §7.
- Testcontainers. Integration tests currently use throwaway databases on the PostgreSQL that
  `DATABASE_URL` points at (see Tests below); the harness is written so it can be swapped.
