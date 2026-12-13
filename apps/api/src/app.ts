import Fastify from "fastify";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import type { IncomingMessage } from "http";
import { randomUUID } from "crypto";
import { healthRoutes } from "./routes/health.js";
import { AppError } from "./errors/app-error.js";

function errorEnvelope(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

// `unknown` is the safe "I don't know what this is yet" type: unlike `any`, the compiler forces
// us to check it (instanceof / `in` / typeof) before touching any property.
function describeError(error: unknown): { statusCode: number; code: string; message: string } {
  if (error instanceof AppError) {
    return { statusCode: error.statusCode, code: error.code, message: error.message };
  }

  // Fastify raises its own 4xx errors (malformed JSON, body too large). Their messages are
  // framework-generated and safe to show; anything else is unexpected and must stay opaque.
  if (
    error instanceof Error &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  ) {
    return {
      statusCode: error.statusCode,
      code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST",
      message: error.message,
    };
  }

  return { statusCode: 500, code: "INTERNAL_ERROR", message: "An unexpected error occurred" };
}

interface BuildAppOptions {
  // Injected rather than read from env so tests can build an app without a .env file.
  corsOrigins?: readonly string[];
  // Injected so the app never imports the DB client directly: tests pass a fake, server.ts passes the real one.
  ping?: () => Promise<void>;
  // Shown by GET /health. Injected for the same reason as corsOrigins.
  version?: string;
  commit?: string;
  // How long a health check waits for the database before reporting it down (default 1000).
  healthTimeoutMs?: number;
}

export function buildApp(options: BuildAppOptions = {}) {
  const { corsOrigins = [], ping, version, commit, healthTimeoutMs } = options;

  const app = Fastify({
    logger: true,

    // Fastify's default is also 1 MiB; stating it makes the limit a decision instead of an
    // accident. Every JSON body is buffered in memory, so an unbounded one is a cheap DoS.
    bodyLimit: 1_048_576,

    genReqId: (req: IncomingMessage) => {
      const incomingReqId = req.headers["x-request-id"];

      if (typeof incomingReqId === "string" && incomingReqId.length > 0) {
        return incomingReqId;
      }

      return randomUUID();
    },
  });

  // close() only drops sockets that are idle at the instant it is called. A keep-alive socket
  // serving an in-flight request goes idle afterwards and would hold shutdown open until the
  // forced-exit timer. preClose fires as close() starts, so we can tell later responses to hang up.
  let closing = false;
  app.addHook("preClose", (done) => {
    closing = true;
    done();
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);

    if (closing) {
      reply.header("connection", "close");
    }

    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    const { statusCode, code, message } = describeError(error);

    // 4xx means the client was wrong (expected, countable); 5xx means we were wrong
    // (page-worthy, needs the stack). Mixing them makes error-rate alerts meaningless.
    if (statusCode >= 500) {
      request.log.error({ err: error }, "Request failed");
    } else {
      request.log.warn({ err: error }, "Request rejected");
    }

    return reply.status(statusCode).send(errorEnvelope(code, message, request.id));
  });

  // Unmatched routes never reach the error handler, so they need their own handler
  // to return the same envelope instead of Fastify's default body.
  app.setNotFoundHandler((request, reply) => {
    return reply.status(404).send(errorEnvelope("NOT_FOUND", "Route not found", request.id));
  });

  // Registered before routes so its onRequest hook covers every response, including 404s and errors.
  app.register(helmet);

  // An array means exact-match allowlist: the plugin echoes the origin back only if listed
  // (and adds Vary: Origin). Never use `true` or "*": that lets any site call us from a user's browser.
  app.register(cors, { origin: [...corsOrigins] });

  app.register(healthRoutes, { ping, version, commit, timeoutMs: healthTimeoutMs });

  return app;
}
