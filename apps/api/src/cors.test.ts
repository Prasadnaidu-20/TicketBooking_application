import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

describe("CORS allowlist", () => {
  let app: ReturnType<typeof buildApp>;

  afterEach(async () => {
    await app.close();
  });

  it("echoes an allowlisted origin and varies on Origin", async () => {
    app = buildApp({ corsOrigins: ["http://localhost:5173"] });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: "http://localhost:5173" },
    });

    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(response.headers["vary"]).toContain("Origin");
  });

  it("grants nothing to an origin that is not listed", async () => {
    app = buildApp({ corsOrigins: ["http://localhost:5173"] });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: "https://evil.example" },
    });

    // The server still answers: CORS is enforced by the browser, which discards the response
    // because this header is missing. It protects users, not the server.
    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("does not match a lookalike origin by prefix", async () => {
    app = buildApp({ corsOrigins: ["http://localhost:5173"] });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: "http://localhost:5173.evil.example" },
    });

    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("answers a preflight from an allowlisted origin", async () => {
    app = buildApp({ corsOrigins: ["http://localhost:5173"] });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/health/live",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "POST",
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(response.headers["access-control-allow-methods"]).toEqual(expect.any(String));
  });

  it("allows no origin by default", async () => {
    app = buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: "http://localhost:5173" },
    });

    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
