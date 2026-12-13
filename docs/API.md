# API

The HTTP surface as it exists today. This file grows with each route; keep it in step with the code.
The planned surface and the reasoning are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Conventions

### Request IDs

Every response carries an `x-request-id` header. If the client sends one, it is reused; otherwise
the server generates a UUID. The same ID appears in the server logs for that request and in error
bodies, so a bug report can quote one string.

### Error format

Every error response has this shape and no other:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route not found",
    "requestId": "c0001381-559b-48f7-b7e9-8a1fbe919538"
  }
}
```

| Status | `code`              | When                                                   |
| ------ | ------------------- | ------------------------------------------------------ |
| 4xx    | from `AppError`     | The application raised a known error with its own code |
| 400    | `BAD_REQUEST`       | Framework-level client errors, such as malformed JSON  |
| 404    | `NOT_FOUND`         | No route matches                                       |
| 413    | `PAYLOAD_TOO_LARGE` | Request body over the 1 MiB limit                      |
| 500    | `INTERNAL_ERROR`    | Anything unexpected. The message is always generic     |

Unexpected errors never leak internal details to the client. The real cause is logged server-side
with the same `requestId`. 4xx are logged as warnings, 5xx as errors.

### Security headers and CORS

- `@fastify/helmet` sets standard security headers on every response, including 404s and errors.
- In development the frontend does not need CORS: the Vite dev server proxies `/api/*` to the API.
  Cross-origin access is still an allowlist, for any other setup.
- CORS is an exact-match allowlist from the `CORS_ORIGINS` environment variable (comma-separated
  origins, no paths or trailing slashes). With it empty, no browser origin is granted access.

### Limits

JSON request bodies are limited to 1 MiB (`bodyLimit`).

## Endpoints

### `GET /health/live`

Liveness: is the process up? Never touches the database, so a database outage does not cause
healthy API processes to be restarted.

`200`

```json
{ "status": "ok" }
```

### `GET /health/ready`

Readiness: can this instance serve traffic? Runs `select 1` against PostgreSQL and waits at most
1 second for the answer, so a stalled database produces a `503` instead of a hung probe.

`200`

```json
{ "status": "ok" }
```

`503` when the database cannot be reached. The body deliberately omits the cause; it is logged.

```json
{ "status": "unavailable" }
```

### `GET /health`

Detail for humans: which version and commit are running, how long the process has been up, and the
status and latency of each dependency. Probes should use `/health/live` and `/health/ready`
instead, since this one is slower and says more.

`200` when every dependency is up, `503` when one is down:

```json
{
  "status": "ok",
  "version": "0.0.0",
  "commit": "unknown",
  "uptimeSeconds": 42,
  "checks": { "database": { "status": "up", "latencyMs": 3 } }
}
```

`version` comes from `apps/api/package.json`. `commit` comes from the optional `GIT_COMMIT`
environment variable, and is `"unknown"` until the build pipeline sets it. When the database is
down, `status` is `"unavailable"` and `checks.database.status` is `"down"`. As with readiness, the
body never contains the cause: it is in the server log.

## Not built yet

- Authentication and every domain route (auth, events, bookings, payments).
- Zod-based request validation and an OpenAPI document generated from the same schemas.
