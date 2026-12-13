import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase } from "../testing/test-database.js";
import type { TestDatabase } from "../testing/test-database.js";
import { migrate } from "./migrate.js";

// Postgres error codes, so a failing assertion says which constraint fired.
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const NOT_NULL_VIOLATION = "23502";

// Runs a statement that must fail and returns the Postgres error code.
async function failureCode(pool: pg.Pool, text: string, values: unknown[] = []): Promise<string> {
  try {
    await pool.query(text, values);
  } catch (error) {
    return (error as pg.DatabaseError).code ?? "no-code";
  }
  throw new Error(`Expected the statement to fail, but it succeeded: ${text}`);
}

describe("the users table after migration", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb.drop();
  });

  const insertUser = (email: string, extra = "") =>
    testDb.pool.query(
      `INSERT INTO users (id, email, password_hash, display_name${extra ? ", status" : ""})
       VALUES (gen_random_uuid(), $1, 'hash', 'Name'${extra ? `, '${extra}'` : ""})`,
      [email],
    );

  it("has the columns from design doc §7.1", async () => {
    const { rows } = await testDb.pool.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
       WHERE table_name = 'users' ORDER BY ordinal_position`,
    );

    expect(rows.map((row) => [row.column_name, row.data_type, row.is_nullable])).toEqual([
      ["id", "uuid", "NO"],
      ["email", "USER-DEFINED", "NO"], // citext shows up as a user-defined type
      ["password_hash", "text", "NO"],
      ["display_name", "text", "NO"],
      ["email_verified_at", "timestamp with time zone", "YES"],
      ["status", "text", "NO"],
      ["created_at", "timestamp with time zone", "NO"],
      ["updated_at", "timestamp with time zone", "NO"],
    ]);
  });

  it("uses citext for email", async () => {
    const { rows } = await testDb.pool.query<{ udt_name: string }>(
      `SELECT udt_name FROM information_schema.columns
       WHERE table_name = 'users' AND column_name = 'email'`,
    );
    expect(rows[0]?.udt_name).toBe("citext");
  });

  it("rejects a duplicate email regardless of case", async () => {
    await insertUser("Case@Example.com");

    const code = await failureCode(
      testDb.pool,
      `INSERT INTO users (id, email, password_hash, display_name)
       VALUES (gen_random_uuid(), 'case@EXAMPLE.COM', 'hash', 'Other')`,
    );

    expect(code).toBe(UNIQUE_VIOLATION);
  });

  it("rejects a status outside the allowed set", async () => {
    const code = await failureCode(
      testDb.pool,
      `INSERT INTO users (id, email, password_hash, display_name, status)
       VALUES (gen_random_uuid(), 'bad-status@example.com', 'hash', 'Name', 'bogus')`,
    );

    expect(code).toBe(CHECK_VIOLATION);
  });

  it("accepts every allowed status", async () => {
    await insertUser("locked@example.com", "locked");
    await insertUser("deleted@example.com", "deleted");
  });

  it("defaults status to active and fills the timestamps", async () => {
    await insertUser("defaults@example.com");

    const { rows } = await testDb.pool.query<{
      status: string;
      created_at: Date | null;
      updated_at: Date | null;
      email_verified_at: Date | null;
    }>(
      `SELECT status, created_at, updated_at, email_verified_at FROM users
       WHERE email = 'defaults@example.com'`,
    );

    expect(rows[0]?.status).toBe("active");
    expect(rows[0]?.created_at).toBeInstanceOf(Date);
    expect(rows[0]?.updated_at).toBeInstanceOf(Date);
    expect(rows[0]?.email_verified_at).toBeNull();
  });

  it("has no id default: the application must supply the UUIDv7", async () => {
    const code = await failureCode(
      testDb.pool,
      `INSERT INTO users (email, password_hash, display_name)
       VALUES ('no-id@example.com', 'hash', 'Name')`,
    );

    expect(code).toBe(NOT_NULL_VIOLATION);
  });

  it("enables pgcrypto and citext", async () => {
    const { rows } = await testDb.pool.query<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto', 'citext')`,
    );
    expect(rows.map((row) => row.extname).sort()).toEqual(["citext", "pgcrypto"]);
  });
});

describe("the migration runner", () => {
  // Each test starts from an empty database and its own empty migrations folder, so they cannot
  // interfere with each other or with the real migrations.
  let testDb: TestDatabase;
  let folder: string;

  const writeMigration = (name: string, sql: string) => writeFile(join(folder, name), sql);
  const folderUrl = () => pathToFileURL(`${folder}/`);

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "migrations-"));
    testDb = await createTestDatabase({ migrate: false });
  });

  afterEach(async () => {
    await testDb.drop();
    await rm(folder, { recursive: true, force: true });
  });

  it("applies each file once and reports nothing on the next run", async () => {
    await writeMigration("0001_a.sql", "CREATE TABLE a (id int);");
    await writeMigration("0002_b.sql", "CREATE TABLE b (id int);");

    expect(await migrate(testDb.pool, { migrationsDir: folderUrl() })).toEqual([
      "0001_a.sql",
      "0002_b.sql",
    ]);
    expect(await migrate(testDb.pool, { migrationsDir: folderUrl() })).toEqual([]);
  });

  it("applies new files later and leaves earlier ones alone", async () => {
    await writeMigration("0001_a.sql", "CREATE TABLE a (id int);");
    await migrate(testDb.pool, { migrationsDir: folderUrl() });

    await writeMigration("0002_b.sql", "CREATE TABLE b (id int);");

    expect(await migrate(testDb.pool, { migrationsDir: folderUrl() })).toEqual(["0002_b.sql"]);
  });

  it("applies files in filename order", async () => {
    // The second depends on the first: out of order it would fail.
    await writeMigration(
      "0002_child.sql",
      "CREATE TABLE child (parent_id int REFERENCES parent(id));",
    );
    await writeMigration("0001_parent.sql", "CREATE TABLE parent (id int PRIMARY KEY);");

    expect(await migrate(testDb.pool, { migrationsDir: folderUrl() })).toEqual([
      "0001_parent.sql",
      "0002_child.sql",
    ]);
  });

  it("rolls back a failing migration completely and does not record it", async () => {
    // The first statement is valid, the second fails: nothing from this file may survive.
    await writeMigration(
      "0001_bad.sql",
      "CREATE TABLE half_done (id int); CREATE TABLE half_done (id int);",
    );

    await expect(migrate(testDb.pool, { migrationsDir: folderUrl() })).rejects.toThrow(
      /0001_bad\.sql failed and was rolled back/,
    );

    const table = await testDb.pool.query("SELECT to_regclass('half_done') AS t");
    expect((table.rows[0] as { t: string | null }).t).toBeNull();
    const recorded = await testDb.pool.query("SELECT count(*)::int AS n FROM _migrations");
    expect((recorded.rows[0] as { n: number }).n).toBe(0);
  });

  it("stops at the first failure and does not apply later files", async () => {
    await writeMigration("0001_bad.sql", "SELECT 1/0;");
    await writeMigration("0002_never.sql", "CREATE TABLE never (id int);");

    await expect(migrate(testDb.pool, { migrationsDir: folderUrl() })).rejects.toThrow();

    const table = await testDb.pool.query("SELECT to_regclass('never') AS t");
    expect((table.rows[0] as { t: string | null }).t).toBeNull();
  });

  it("refuses to run when an applied migration was edited afterwards", async () => {
    await writeMigration("0001_a.sql", "CREATE TABLE a (id int);");
    await migrate(testDb.pool, { migrationsDir: folderUrl() });

    await writeMigration("0001_a.sql", "CREATE TABLE a (id int, extra text);");

    await expect(migrate(testDb.pool, { migrationsDir: folderUrl() })).rejects.toThrow(
      /modified after it was applied/,
    );
  });

  it("lets exactly one of two simultaneous runs apply a migration", async () => {
    await writeMigration("0001_a.sql", "CREATE TABLE a (id int);");
    // A second pool means a second connection: two instances starting at the same time.
    const otherPool = new pg.Pool({ connectionString: testDb.url, max: 2 });

    try {
      const results = await Promise.all([
        migrate(testDb.pool, { migrationsDir: folderUrl() }),
        migrate(otherPool, { migrationsDir: folderUrl() }),
      ]);

      // Without the advisory lock both would try CREATE TABLE a, and one would fail.
      expect(results.map((applied) => applied.length).sort()).toEqual([0, 1]);
    } finally {
      await otherPool.end();
    }
  });

  it("releases the advisory lock after a failure so the next run is not blocked", async () => {
    await writeMigration("0001_bad.sql", "SELECT 1/0;");
    await expect(migrate(testDb.pool, { migrationsDir: folderUrl() })).rejects.toThrow();

    const locks = await testDb.pool.query(
      "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'",
    );
    expect((locks.rows[0] as { n: number }).n).toBe(0);
  });
});
