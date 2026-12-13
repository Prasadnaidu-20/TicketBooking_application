# Marquee: Event Ticketing Platform

An event ticketing and reservation platform: organizers publish events, customers hold seats for a
few minutes, pay, and receive tickets that can be scanned at the door.

It is built as a long-term project to learn production-level backend engineering. The hard part is
correctness under concurrency: **a seat, for a given event, is sold to at most one order, under any
concurrency, crash, duplicate request or retried webhook.**

## Status

Under active development. Milestone **M0 (engineering setup)** is nearly done.

Working today:

- Fastify API with security headers, CORS allowlist, request ids and a consistent error format
- Graceful shutdown
- PostgreSQL connection pool, a migration runner, and the first migration (`users`)
- Health endpoints (`/health/live`, `/health/ready`, and `/health` for detail)
- Integration tests against a real PostgreSQL
- A minimal React frontend that shows the API's live health, through a dev proxy
- Lint, typecheck, tests and a frontend build, run in CI

No product routes or screens yet (auth is next).

## Stack

Node.js 22, TypeScript (strict), Fastify 5, PostgreSQL, Drizzle ORM on `pg`, Zod, Vitest, pnpm
workspaces. Frontend: React 19, Vite and TanStack Query. Redis, a queue, Docker and GCP deployment
are planned. The full list is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §5.

## Quickstart

### Prerequisites

- **Node.js 22** (`.nvmrc` pins it)
- **pnpm 10** (`corepack enable` picks the right version from `package.json`)
- **PostgreSQL 17 or newer**, running locally, or Docker (see step 3)

### 1. Install

```
pnpm install
pnpm build:config
```

`build:config` compiles the shared `packages/config` package. The API imports it from its compiled
`dist/`, which is not committed, so run this again after you change anything in `packages/config`.

### 2. Configure the environment

```
cp .env.example .env
```

Edit `.env`. The variables:

| Variable       | Meaning                                                    | Example                                            |
| -------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| `NODE_ENV`     | `development`, `test` or `production`                      | `development`                                      |
| `PORT`         | Port the API listens on                                    | `3000`                                             |
| `DATABASE_URL` | PostgreSQL connection string                               | `postgresql://USER:PASSWORD@localhost:5432/DBNAME` |
| `CORS_ORIGINS` | Comma-separated frontend origins, no paths or trailing `/` | `http://localhost:5173`                            |

The app validates these at startup and refuses to start if one is missing or malformed.

### 3. Start PostgreSQL

**Option A: Docker (recommended).** `docker-compose.yml` runs PostgreSQL 17 with a healthcheck:

```
docker compose up -d
```

Then use this in `.env`:

```
DATABASE_URL=postgresql://ticketing:ticketing_dev_password@localhost:5432/ticketing
```

**Option B: PostgreSQL installed on your machine.** Create an empty database and use its URL:

```
psql -U postgres -c "CREATE DATABASE ticket_booking;"
```

Database names are case-sensitive when quoted. Use the exact spelling in `DATABASE_URL`.

### 4. Apply migrations

```
pnpm migrate
```

Safe to run again: it says "Database is up to date" when there is nothing to apply.

### 5. Run the API

```
pnpm dev
```

The API listens on `http://127.0.0.1:3000` and restarts when files change. Check it:

```
curl http://127.0.0.1:3000/health/live
curl http://127.0.0.1:3000/health/ready
```

`/health/ready` returns `200` when PostgreSQL answers and `503` when it does not. `/health` adds the
version, uptime and the database check with its latency.

### 6. Run the frontend

In a second terminal:

```
pnpm dev:web
```

Open http://localhost:5173. The page shows the API's status and refreshes every 5 seconds, so
stopping PostgreSQL makes it flip to "Degraded", and stopping the API shows "API unreachable".

The browser only talks to the Vite dev server. It forwards `/api/*` to the API on port 3000 (with the
`/api` prefix removed), so there is no CORS to configure in development. If you change `PORT`, update
`API_PORT` in `apps/web/vite.config.ts` to match.

## Everyday commands

| Command             | What it does                             |
| ------------------- | ---------------------------------------- |
| `pnpm dev`          | Run the API with auto-restart            |
| `pnpm dev:web`      | Run the frontend dev server (port 5173)  |
| `pnpm build:web`    | Type-check and build the frontend        |
| `pnpm test`         | Run all tests (Vitest); needs PostgreSQL |
| `pnpm lint`         | ESLint, including type-aware rules       |
| `pnpm typecheck`    | `tsc --noEmit` in every package          |
| `pnpm format`       | Format everything with Prettier          |
| `pnpm format:check` | Check formatting without changing files  |
| `pnpm migrate`      | Apply pending database migrations        |
| `pnpm build:config` | Rebuild the shared config package        |

Tests include integration tests that run against a real PostgreSQL. They create and drop their own
throwaway databases using the server in `DATABASE_URL`, so that role must be allowed to
`CREATE DATABASE` (the default `postgres` user is). CI (`.github/workflows/ci.yml`) runs lint,
typecheck, format check and tests on every pull request, with a PostgreSQL service container.

## Repository layout

```
apps/
  api/                 Fastify API
    src/
      app.ts           buildApp(): the Fastify instance, no listen()
      server.ts        Entrypoint: listens, wires the database, handles shutdown
      routes/          HTTP routes
      errors/          Error types
      db/              Pool, Drizzle client, migration runner, migrations/
      testing/         Test helpers (throwaway test databases)
  web/                 React frontend (Vite)
    src/
      main.tsx         Entry: React Query provider
      App.tsx          The health page
      api/             Typed calls to the API
packages/
  config/              Zod-validated environment, shared by apps
docs/                  Design document, ADRs, database and API notes
```

`buildApp()` is kept separate from `listen()` so tests can call the app with `app.inject()` without
opening a port.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the full design document and roadmap
- [docs/DATABASE.md](docs/DATABASE.md): connection, migrations, current schema
- [docs/API.md](docs/API.md): conventions and endpoints
- [docs/adr/](docs/adr): architecture decision records

## Troubleshooting

- **`database "..." does not exist`:** the name in `DATABASE_URL` does not match an existing
  database. Spelling and capitalization must match exactly.
- **TypeScript says `DATABASE_URL` (or another env variable) does not exist:** the config package is
  out of date. Run `pnpm build:config`, then restart the editor's TypeScript server.
- **The page says "API unreachable" (HTTP 502):** the API is not running on the port the Vite proxy
  expects. Start it with `pnpm dev`, and check `API_PORT` in `apps/web/vite.config.ts`.
- **`EADDRINUSE` on startup:** something already listens on `PORT`. Stop the other process or change `PORT`.
- **`/health/ready` returns 503:** the API cannot reach PostgreSQL. Check that it is running and that
  `DATABASE_URL` is correct. The real cause is in the API log.
