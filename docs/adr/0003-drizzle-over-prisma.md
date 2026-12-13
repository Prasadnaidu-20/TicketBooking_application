# ADR 0003: Drizzle ORM over Prisma

- **Status:** Accepted
- **Date:** 2026-12-12
- **Design doc:** §5.1, §5.2, §20 (decision 1)

## Context

We need a way to talk to PostgreSQL from TypeScript. An explicit goal of the project is to
understand the SQL underneath: query plans, locking, and transaction behaviour. The booking flow
depends on `SELECT ... FOR UPDATE` and `FOR UPDATE SKIP LOCKED`.

## Decision

Use **Drizzle ORM on top of `pg` (node-postgres)**.

- `pg.Pool` is configured explicitly in `apps/api/src/db/client.ts`: `max`, `min`,
  `idleTimeoutMillis`, `connectionTimeoutMillis`, `statement_timeout` and `application_name`.
  Drizzle wraps that pool (`drizzle(pool)`).
- Drizzle is a typed query builder: the code maps almost one-to-one onto the SQL that runs. Row
  locking is first-class, and dropping to `` sql`...` `` for a hand-tuned query is normal.
- **Migrations are plain SQL files we own**, applied by our own runner. Drizzle's schema files and
  `drizzle-kit generate` are a way to produce a first draft of that SQL, which is then reviewed by
  hand. Drizzle does not apply migrations for us.

## Alternatives considered

- **Prisma.** Better ergonomics and a nicer migration workflow, but it puts a query engine and its
  own DSL between the code and the planner. `EXPLAIN ANALYZE` on generated SQL is harder to relate
  back to the code, and the locking primitives we need most are only reachable through raw queries.
- **Kysely.** An even thinner builder with no schema or migration opinion. A reasonable choice, but
  Drizzle's schema-as-code gives us typed table definitions without more machinery.
- **Raw `pg` only.** Maximum transparency, no type safety on results. We can always drop to it
  through the same pool.

## Trade-offs

- Less polish than Prisma: fewer conveniences, and more SQL to write and read.
- Some things Drizzle does not express (extensions, custom column types such as `citext`) have to be
  written as SQL or custom types. `0001_init.sql` is hand-written for this reason.

## Consequences

- Reviewing a migration means reading SQL, which is the intended learning outcome.
- Switching ORM after the schema and repositories exist is expensive (design doc estimates the cost
  becomes significant after M2), so this is a decision to confirm early.
- **Current state:** Drizzle is wired to the pool, but there is no Drizzle schema file yet.
  `users` exists in the database via the hand-written migration. The Drizzle `users` table
  definition will be added when the first queries need it.
