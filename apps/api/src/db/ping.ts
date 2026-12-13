import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

// Takes the database as an argument (instead of importing the global client) so integration
// tests can run the real ping against a throwaway database.
export function createPing(db: NodePgDatabase): () => Promise<void> {
  return async () => {
    await db.execute(sql`select 1`);
  };
}
