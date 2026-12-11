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
