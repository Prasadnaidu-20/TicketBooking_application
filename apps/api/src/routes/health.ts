import type { FastifyInstance } from "fastify";

interface HealthRoutesOptions {
  // Resolves if the database answers, rejects if it doesn't. Optional so the app can be built without a DB.
  // "| undefined" is explicit because tsconfig has exactOptionalPropertyTypes: buildApp forwards possibly-undefined values.
  ping?: (() => Promise<void>) | undefined;
  version?: string | undefined;
  commit?: string | undefined;
  // A probe that hangs is worse than one that fails: the load balancer needs an answer.
  timeoutMs?: number | undefined;
}

const DEFAULT_TIMEOUT_MS = 1000;

type DatabaseCheck =
  { ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: unknown };

// Rejects if `work` has not settled within `ms`. The underlying query is not cancelled (the pool's
// own timeouts bound it), but the caller stops waiting.
function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function checkDatabase(ping: () => Promise<void>, timeoutMs: number): Promise<DatabaseCheck> {
  const startedAt = performance.now();
  try {
    await withTimeout(ping(), timeoutMs);
    return { ok: true, latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    return { ok: false, latencyMs: Math.round(performance.now() - startedAt), error };
  }
}

export function healthRoutes(app: FastifyInstance, options: HealthRoutesOptions): void {
  const { ping, version = "unknown", commit = "unknown", timeoutMs = DEFAULT_TIMEOUT_MS } = options;

  // Liveness: "is the process up?" It must never touch the DB, or a DB outage would make
  // the orchestrator restart healthy API processes.
  app.get("/health/live", () => {
    return {
      status: "ok",
    };
  });

  // Readiness: "can this instance serve traffic?" Needs the DB, so it pings it.
  app.get("/health/ready", async (request, reply) => {
    if (ping) {
      const check = await checkDatabase(ping, timeoutMs);
      if (!check.ok) {
        // Log the real cause for us; tell the caller only that we're unavailable.
        request.log.error({ err: check.error }, "Readiness check failed: database unreachable");
        return reply.code(503).send({ status: "unavailable" });
      }
    }
    return { status: "ok" };
  });

  // Detail for humans: version, uptime and per-dependency status with latency.
  // Not for probes (use /health/live and /health/ready): it is slower and says more.
  app.get("/health", async (request, reply) => {
    const checks: Record<string, { status: "up" | "down"; latencyMs: number }> = {};
    let healthy = true;

    if (ping) {
      const check = await checkDatabase(ping, timeoutMs);
      checks.database = { status: check.ok ? "up" : "down", latencyMs: check.latencyMs };
      if (!check.ok) {
        healthy = false;
        request.log.error({ err: check.error }, "Health check failed: database unreachable");
      }
    }

    // The body never includes the error itself: it is public, and the cause is in the logs.
    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? "ok" : "unavailable",
      version,
      commit,
      uptimeSeconds: Math.round(process.uptime()),
      checks,
    });
  });
}
