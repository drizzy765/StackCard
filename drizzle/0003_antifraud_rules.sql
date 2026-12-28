-- Deterministic anti-fraud detectors for Spend Guard.
-- Idempotent: safe to apply repeatedly via `npm run db:migrate`.

ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS micro_probe_protection boolean NOT NULL DEFAULT true;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS micro_probe_threshold_usd numeric(18, 2) NOT NULL DEFAULT 2.00;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS single_merchant_lock text;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS velocity_max_tx integer NOT NULL DEFAULT 3;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS velocity_window_sec integer NOT NULL DEFAULT 60;

ALTER TABLE cards ADD COLUMN IF NOT EXISTS recent_tx_timestamps jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS pending_card_guards (
  payment_id text PRIMARY KEY,
  rules jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
