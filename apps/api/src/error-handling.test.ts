import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { AppError } from "./errors/app-error.js";

describe("error handling", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();

    // Test-only routes: routes added before the first inject() are still registered.
    app.get("/test/app-error", () => {
      throw new AppError(409, "TEST_CONFLICT", "Already exists");
    });
    app.get("/test/unexpected", () => {
      throw new Error("db password is hunter2");
    });
    app.post("/test/echo", (request) => request.body);
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns the envelope for an unknown route", async () => {
    const response = await app.inject({ method: "GET", url: "/nope" });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
        requestId: response.headers["x-request-id"],
      },
    });
  });

  it("maps an AppError to its status and stable code", async () => {
    const response = await app.inject({ method: "GET", url: "/test/app-error" });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      error: { code: "TEST_CONFLICT", message: "Already exists" },
    });
  });

  it("hides internals of an unexpected error behind a 500", async () => {
    const response = await app.inject({ method: "GET", url: "/test/unexpected" });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("hunter2");
    expect(response.json()).toMatchObject({
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
    });
  });

  it("keeps Fastify's 4xx status for malformed JSON instead of a 500", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/test/echo",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  });
});
