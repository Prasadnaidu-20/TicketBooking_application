import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { createShutdownHandler } from "./shutdown.js";

describe("graceful shutdown", () => {
  let app: ReturnType<typeof buildApp>;
  const exit = vi.fn<(code: number) => void>();

  beforeEach(() => {
    app = buildApp();
    exit.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("closes the app and exits 0", async () => {
    const close = vi.spyOn(app, "close");
    const shutdown = createShutdownHandler(app, { timeoutMs: 1000, exit });

    await shutdown("SIGTERM");

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("ignores a second signal while already shutting down", async () => {
    const close = vi.spyOn(app, "close");
    const shutdown = createShutdownHandler(app, { timeoutMs: 1000, exit });

    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("exits 1 when close() fails", async () => {
    vi.spyOn(app, "close").mockRejectedValue(new Error("boom"));
    const shutdown = createShutdownHandler(app, { timeoutMs: 1000, exit });

    await shutdown("SIGTERM");

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("forces exit 1 when close() hangs past the timeout", async () => {
    vi.useFakeTimers();
    // A hook that never resolves models "something in close() is stuck".
    app.addHook("onClose", () => new Promise<never>(() => {}));
    const shutdown = createShutdownHandler(app, { timeoutMs: 1000, exit });

    void shutdown("SIGTERM");
    await vi.advanceTimersByTimeAsync(1000);

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("lets an in-flight request finish before closing", async () => {
    let handlerEntered!: () => void;
    const entered = new Promise<void>((resolve) => (handlerEntered = resolve));

    app.get("/test/slow", async () => {
      handlerEntered();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { done: true };
    });

    // A real socket is required: inject() bypasses the HTTP server that close() drains.
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const shutdown = createShutdownHandler(app, { timeoutMs: 5000, exit });

    // fetch keeps its socket alive by default, like a load balancer would.
    const inFlight = fetch(`${address}/test/slow`);
    await entered;
    const shuttingDown = shutdown("SIGTERM");

    const response = await inFlight;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ done: true });

    await shuttingDown;
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  // Kept permanently as the "before the fix" version: a bare Fastify instance shows why the
  // preClose/Connection: close hook in buildApp() exists.
  it("documents the stall: bare Fastify close() waits on a keep-alive socket", async () => {
    let handlerEntered!: () => void;
    const entered = new Promise<void>((resolve) => (handlerEntered = resolve));

    const bare = Fastify();
    bare.get("/slow", async () => {
      handlerEntered();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { ok: true };
    });
    const address = await bare.listen({ host: "127.0.0.1", port: 0 });

    // The socket must be busy when close() starts, then go idle afterwards: that is the case
    // Fastify's close-time idle sweep misses.
    const inFlight = fetch(`${address}/slow`).then((response) => response.json());
    await entered;
    const closed = bare.close().then(() => "closed" as const);
    await inFlight;

    const stalled = new Promise<"stalled">((resolve) => setTimeout(() => resolve("stalled"), 300));
    expect(await Promise.race([closed, stalled])).toBe("stalled");

    // Drop the stuck socket so the test process can exit.
    bare.server.closeAllConnections();
    await closed;
  });
});
