-- Day 2-4: daily spend caps, merchant/category rules, and webhook audit log.
-- Apply with psql "$DATABASE_URL" -f drizzle/0001_guard_audit.sql

ALTER TABLE cards ADD COLUMN IF NOT EXISTS daily_spend_usd numeric(18, 2) NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS daily_spend_date text;

ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS daily_cap_usd numeric(18, 2);
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS merchant_blocklist jsonb;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS category_allowlist jsonb;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS category_blocklist jsonb;

CREATE TABLE IF NOT EXISTS webhook_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_id text NOT NULL,
  event_id text,
  event_type text,
  card_id text,
  livemode boolean,
  signature_valid boolean NOT NULL,
  hmac_verify_ms real NOT NULL,
  guard_decision_ms real NOT NULL,
  decision text NOT NULL,
  reasons jsonb NOT NULL,
  charge_usd numeric(18, 2) NOT NULL DEFAULT 0,
  merchant text,
  category text,
  http_status integer NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS webhook_audit_logs_audit_id_uidx ON webhook_audit_logs (audit_id);
CREATE INDEX IF NOT EXISTS webhook_audit_logs_card_id_idx ON webhook_audit_logs (card_id);
CREATE INDEX IF NOT EXISTS webhook_audit_logs_received_at_idx ON webhook_audit_logs (received_at DESC);
