import type { FastifyInstance } from "fastify";

interface HealthRoutesOptions {
    // Resolves if the database answers, rejects if it doesn't. Optional so the app can be built without a DB.
    // "| undefined" is explicit because tsconfig has exactOptionalPropertyTypes: buildApp forwards a possibly-undefined ping.
    ping?: (() => Promise<void>) | undefined;
}

export function healthRoutes(app: FastifyInstance, options: HealthRoutesOptions): void {
    // Liveness: "is the process up?" It must never touch the DB, or a DB outage would make
    // the orchestrator restart healthy API processes.
    app.get("/health/live", () => {
        return {
            status: "ok"
        };
    });

    // Readiness: "can this instance serve traffic?" Needs the DB, so it pings it.
    app.get("/health/ready", async (request, reply) => {
        if (options.ping) {
            try {
                await options.ping();
            } catch (error) {
                // Log the real cause for us; tell the caller only that we're unavailable.
                request.log.error({ err: error }, "Readiness check failed: database unreachable");
                return reply.code(503).send({ status: "unavailable" });
            }
        }
        return { status: "ok" };
    });
}
