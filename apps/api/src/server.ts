import { buildApp } from "./app.js";
import { env } from "@ticket-platform/config";
import { sql } from "drizzle-orm";
import { db, pool } from "./db/client.js";
import { createShutdownHandler } from "./shutdown.js";

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception", error);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection", reason);
  process.exit(1);
});

const app = buildApp({
  corsOrigins: env.CORS_ORIGINS,
  ping: async () => {
    await db.execute(sql`select 1`);
  },
});

// onClose hooks run during app.close(), after the HTTP server has drained in-flight requests,
// so no request is still using a connection when the pool closes. A container killed mid-transaction
// leaves locks behind, so we hand connections back to Postgres cleanly.
app.addHook("onClose", async () => {
  await pool.end();
});

// Cloud Run and Kubernetes send SIGTERM, then SIGKILL after ~10-30s. Stay under that window.
const shutdown = createShutdownHandler(app, {
  timeoutMs: 10_000,
  exit: (code) => process.exit(code),
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}

try {
  await app.listen({
    //app.listen is used to start the server and listen for
    host: "127.0.0.1", //incoming requests on the specified host and port. also it is asynchronous function that return a promise
    port: env.PORT,
  });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
