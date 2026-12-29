-- Anonymous sandbox visitor counter.
-- Stores only a SHA-256 hash of a random first-party cookie id and a timestamp.
-- Never stores IP addresses. Idempotent: safe to apply repeatedly.

CREATE TABLE IF NOT EXISTS sandbox_visitors (
  visitor_hash text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
