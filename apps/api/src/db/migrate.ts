import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type pg from "pg";

// Arbitrary constant that identifies "the migration lock" among all advisory locks in this database.
// Every instance must use the same number, and nothing else in the app may use it.
const MIGRATION_LOCK_KEY = 727_001;

const DEFAULT_MIGRATIONS_DIR = new URL("./migrations/", import.meta.url);

interface MigrateOptions {
  migrationsDir?: URL;
  log?: (message: string) => void;
}

export async function migrate(pool: pg.Pool, options: MigrateOptions = {}): Promise<string[]> {
  const { migrationsDir = DEFAULT_MIGRATIONS_DIR, log = () => {} } = options;

  // Advisory locks belong to a *session* (one connection), so the lock, every migration and the
  // unlock must all go through this one client. Calling pool.query() would hop between connections.
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    // Migrations can legitimately run longer than the pool's 10s statement_timeout (index builds, backfills).
    await client.query("SET statement_timeout = 0");

    // Blocks (rather than fails) if another instance is migrating. When it finishes, we get the lock,
    // see its rows in _migrations, and have nothing left to do. Two instances can't both apply 0001.
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);

    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS _migrations (
          name        text PRIMARY KEY,
          checksum    text NOT NULL,
          applied_at  timestamptz NOT NULL DEFAULT now()
        )
      `);

      const done = new Map<string, string>(
        (
          await client.query<{ name: string; checksum: string }>(
            "SELECT name, checksum FROM _migrations",
          )
        ).rows.map((row) => [row.name, row.checksum]),
      );

      const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();

      for (const file of files) {
        const sql = await readFile(new URL(file, migrationsDir), "utf8");
        const checksum = createHash("sha256").update(sql).digest("hex");
        const previous = done.get(file);

        if (previous !== undefined) {
          // An applied migration must never be edited: the schema in the database would no longer
          // match the file, and a fresh database would silently differ from production.
          if (previous !== checksum) {
            throw new Error(
              `Migration ${file} was modified after it was applied. Write a new migration instead.`,
            );
          }
          continue;
        }

        // The migration and its _migrations row commit together or not at all, so a crash can never
        // leave a half-applied migration that looks applied (or an applied one that looks pending).
        try {
          await client.query("BEGIN");
          await client.query(sql);
          await client.query("INSERT INTO _migrations (name, checksum) VALUES ($1, $2)", [
            file,
            checksum,
          ]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw new Error(`Migration ${file} failed and was rolled back`, { cause: error });
        }

        applied.push(file);
        log(`applied ${file}`);
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
    }
  } finally {
    // Undo our session settings before the connection goes back into the pool.
    await client.query("RESET statement_timeout").catch(() => {});
    client.release();
  }

  return applied;
}
