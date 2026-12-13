import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { migrate } from "../db/migrate.js";

export interface TestDatabase {
  // Connection string of the throwaway database.
  url: string;
  pool: pg.Pool;
  db: NodePgDatabase;
  // Closes the pool and drops the database. Always call it (afterAll), or databases pile up.
  drop: () => Promise<void>;
}

interface CreateOptions {
  // Apply all migrations (default). Pass false to test the migration runner itself.
  migrate?: boolean;
}

// Creates an empty, uniquely named database on the server DATABASE_URL points at, so each test
// file gets full isolation and can run in parallel with the others. It needs a role that may
// CREATE DATABASE (the local `postgres` user, or the service-container user in CI).
//
// This is the stand-in for Testcontainers. Callers only see TestDatabase, so swapping the
// implementation for a container later does not touch any test.
export async function createTestDatabase(options: CreateOptions = {}): Promise<TestDatabase> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Integration tests need a running PostgreSQL: set it in the " +
        "repo-root .env (see README) or in the environment.",
    );
  }

  // Random hex only, so the name is safe to put inside a quoted identifier.
  const name = `test_${randomBytes(6).toString("hex")}`;

  const admin = new pg.Pool({ connectionString: baseUrl, max: 1 });
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;

  const pool = new pg.Pool({ connectionString: url.toString(), max: 5 });
  // An error on an idle connection would otherwise crash the test process.
  pool.on("error", () => {});

  const drop = async (): Promise<void> => {
    await pool.end();
    const cleaner = new pg.Pool({ connectionString: baseUrl, max: 1 });
    try {
      // FORCE disconnects anyone still connected, so a leaked connection cannot block cleanup.
      await cleaner.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await cleaner.end();
    }
  };

  try {
    if (options.migrate ?? true) await migrate(pool);
  } catch (error) {
    await drop();
    throw error;
  }

  return { url: url.toString(), pool, db: drizzle(pool), drop };
}
