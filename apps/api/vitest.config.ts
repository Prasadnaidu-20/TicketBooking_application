import { defineConfig } from "vitest/config";

// Integration tests need DATABASE_URL. Locally it comes from the repo-root .env, loaded here so
// `pnpm test` just works. In CI there is no .env: the workflow sets the variable instead.
// loadEnvFile never overrides a variable that is already set, so a real environment wins.
try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
});
