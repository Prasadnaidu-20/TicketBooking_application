import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z
    .url()
    .refine((url) => url.startsWith("postgresql://"), "must be a PostgreSQL connection string"),

  // Set by the build or deploy pipeline so /health can say which commit is running.
  GIT_COMMIT: z.string().min(1).default("unknown"),

  // Comma-separated frontend origins. Empty by default: with no allowlist, no browser origin
  // is granted cross-origin access.
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    )
    .pipe(
      z.array(
        // Browsers compare origins exactly, so "http://x.com/" (trailing slash) would never match.
        z
          .url()
          .refine(
            (url) => new URL(url).origin === url,
            "must be an origin: no path, no trailing slash",
          ),
      ),
    ),
});

export const env = envSchema.parse({
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  DATABASE_URL: process.env.DATABASE_URL,
  GIT_COMMIT: process.env.GIT_COMMIT,
  CORS_ORIGINS: process.env.CORS_ORIGINS,
});
