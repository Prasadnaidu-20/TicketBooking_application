import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createPing } from "./db/ping.js";
import { createTestDatabase } from "./testing/test-database.js";
import type { TestDatabase } from "./testing/test-database.js";

// These run against a real PostgreSQL. The mocked versions in health.test.ts prove the route's
// logic; these prove the real ping, the real pool and the real failure mode work together.
describe("health endpoints with a real database", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb.drop();
  });

  it("readiness is 200 and /health reports the database up while PostgreSQL answers", async () => {
    const app = buildApp({ ping: createPing(testDb.db), version: "1.2.3", commit: "abc123" });

    const ready = await app.inject({ method: "GET", url: "/health/ready" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: "ok" });

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      status: "ok",
      version: "1.2.3",
      commit: "abc123",
      checks: { database: { status: "up", latencyMs: expect.any(Number) as number } },
    });

    await app.close();
  });

  describe("when PostgreSQL is unreachable", () => {
    let deadPool: pg.Pool;

    beforeAll(() => {
      // Nothing listens on port 1, so connecting fails at once with ECONNREFUSED: the same thing
      // the API sees when the database is stopped, without stopping anyone's real database.
      deadPool = new pg.Pool({
        connectionString: "postgresql://nobody:nothing@127.0.0.1:1/none",
        connectionTimeoutMillis: 500,
      });
      deadPool.on("error", () => {});
    });

    afterAll(async () => {
      await deadPool.end();
    });

    it("readiness is 503 and says nothing about why", async () => {
      const app = buildApp({ ping: createPing(drizzle(deadPool)) });

      const response = await app.inject({ method: "GET", url: "/health/ready" });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ status: "unavailable" });
      expect(response.body).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|nobody/);

      await app.close();
    });

    it("liveness is still 200: a database outage must not restart healthy processes", async () => {
      const app = buildApp({ ping: createPing(drizzle(deadPool)) });

      const response = await app.inject({ method: "GET", url: "/health/live" });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: "ok" });

      await app.close();
    });

    it("/health is 503 and reports the database down", async () => {
      const app = buildApp({ ping: createPing(drizzle(deadPool)) });

      const response = await app.inject({ method: "GET", url: "/health" });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        status: "unavailable",
        checks: { database: { status: "down" } },
      });

      await app.close();
    });
  });
});
