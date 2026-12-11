import { env } from "@ticket-platform/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  min: 2,
  // Close connections that sit idle, so we don't hold Postgres slots we aren't using.
  idleTimeoutMillis: 30_000,
  // Fail fast when the pool is exhausted instead of making requests wait forever.
  connectionTimeoutMillis: 5_000,
  // Postgres kills any query running longer than this, so one runaway query can't hold locks forever.
  statement_timeout: 10_000,
  // Shows up in pg_stat_activity, so you can tell which process is holding a lock.
  application_name: "ticket-api",
});

// Without this listener, a dropped idle connection emits an unhandled 'error' event and crashes Node.
pool.on("error", (error) => {
  console.error("Unexpected error on idle Postgres client", error);
});

export const db = drizzle(pool);
