import { pool } from "./client.js";
import { migrate } from "./migrate.js";

try {
  const applied = await migrate(pool, { log: (message) => console.log(message) });
  console.log(
    applied.length === 0 ? "Database is up to date" : `Applied ${applied.length} migration(s)`,
  );
} catch (error) {
  console.error("Migration failed", error);
  process.exitCode = 1;
} finally {
  // Without this the open pool keeps the process alive and the command never returns.
  await pool.end();
}
