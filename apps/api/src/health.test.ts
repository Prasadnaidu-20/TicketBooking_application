import { describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";

describe("GET /health/ready", () => {
  it("returns 200 when no ping is configured", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("returns 200 when the database ping succeeds", async () => {
    const ping = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const app = buildApp({ ping });
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(ping).toHaveBeenCalledTimes(1);
    expect(response.statusCode).toBe(200);
  });

  it("returns 503 without leaking the error when the ping fails", async () => {
    const ping = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("password authentication failed for user hunter2"));
    const app = buildApp({ ping });
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "unavailable" });
    expect(response.body).not.toContain("hunter2");
  });

  it("liveness never calls the database", async () => {
    const ping = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("down"));
    const app = buildApp({ ping });
    const response = await app.inject({ method: "GET", url: "/health/live" });

    expect(response.statusCode).toBe(200);
    expect(ping).not.toHaveBeenCalled();
  });
});

describe("readiness timeout", () => {
  // A ping that never settles models a database that accepts the connection and then stalls.
  const hangingPing = () => new Promise<void>(() => {});

  it("reports 503 instead of hanging when the database is too slow", async () => {
    const app = buildApp({ ping: hangingPing, healthTimeoutMs: 50 });

    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "unavailable" });
  });

  it("does not time out a ping that answers in time", async () => {
    const ping = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
    const app = buildApp({ ping, healthTimeoutMs: 500 });

    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(200);
  });
});

describe("GET /health", () => {
  it("reports version, commit, uptime and the database check", async () => {
    const ping = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const app = buildApp({ ping, version: "1.2.3", commit: "abc123" });

    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      version: "1.2.3",
      commit: "abc123",
      uptimeSeconds: expect.any(Number) as number,
      checks: { database: { status: "up", latencyMs: expect.any(Number) as number } },
    });
  });

  it("says 'unknown' for version and commit when none were given", async () => {
    const response = await buildApp().inject({ method: "GET", url: "/health" });

    expect(response.json()).toMatchObject({ version: "unknown", commit: "unknown", checks: {} });
  });

  it("returns 503 and marks the database down, without leaking the error", async () => {
    const ping = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("password authentication failed for user hunter2"));
    const app = buildApp({ ping });

    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "unavailable",
      checks: { database: { status: "down" } },
    });
    expect(response.body).not.toContain("hunter2");
  });

  it("marks the database down when the ping times out", async () => {
    const app = buildApp({ ping: () => new Promise<void>(() => {}), healthTimeoutMs: 50 });

    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ checks: { database: { status: "down" } } });
  });
});
