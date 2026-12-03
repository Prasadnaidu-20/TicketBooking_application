import type { FastifyInstance } from "fastify";

interface ShutdownOptions {
  timeoutMs: number;
  // Injected so tests can observe the exit code instead of killing the test runner.
  exit: (code: number) => void;
}

export function createShutdownHandler(app: FastifyInstance, options: ShutdownOptions) {
  let shuttingDown = false;

  return async function shutdown(signal: string): Promise<void> {
    // Orchestrators and impatient humans (Ctrl+C twice) send repeat signals; closing twice is a bug.
    if (shuttingDown) return;
    shuttingDown = true;

    app.log.info({ signal }, "Shutdown started");

    // close() waits for in-flight requests. One hung connection would make it wait forever,
    // so we force a non-zero exit before the orchestrator's SIGKILL does it blindly for us.
    const forceExit = setTimeout(() => {
      app.log.error({ timeoutMs: options.timeoutMs }, "Shutdown timed out, forcing exit");
      options.exit(1);
    }, options.timeoutMs);

    try {
      await app.close();
      clearTimeout(forceExit);
      app.log.info("Shutdown complete");
      options.exit(0);
    } catch (err) {
      clearTimeout(forceExit);
      app.log.error({ err }, "Shutdown failed");
      options.exit(1);
    }
  };
}
