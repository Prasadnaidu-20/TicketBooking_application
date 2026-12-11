-- 0001_init: foundation extensions and the users table (design doc §7.1).
-- No auth logic, no routes: just the table.

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_bytes for token hashing (used from M3)
CREATE EXTENSION IF NOT EXISTS citext;    -- case-insensitive email

CREATE TABLE users (
  -- No DEFAULT on purpose: ids are UUIDv7, generated in the application (ADR 0004).
  id                 uuid PRIMARY KEY,
  -- citext makes "A@x.com" and "a@x.com" the same value, so uniqueness is a database
  -- guarantee instead of a convention one forgotten toLowerCase() can break.
  email              citext NOT NULL UNIQUE,
  password_hash      text   NOT NULL,
  display_name       text   NOT NULL,
  email_verified_at  timestamptz,
  -- text + CHECK instead of a native ENUM: values can be changed by a plain migration.
  status             text   NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'locked', 'deleted')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
