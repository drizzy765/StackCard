-- Runtime persistence additions for Neon Serverless Postgres.
-- Idempotent: safe to apply repeatedly via `npm run db:migrate`.

ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS auto_freeze boolean NOT NULL DEFAULT true;
ALTER TABLE guard_rules ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS freeze_audit_logs_event_id_uidx ON freeze_audit_logs (event_id);
CREATE INDEX IF NOT EXISTS payment_intents_pay_address_idx ON payment_intents (pay_address);
CREATE INDEX IF NOT EXISTS bridge_quotes_deposit_address_idx ON bridge_quotes (deposit_address);
CREATE INDEX IF NOT EXISTS webhook_events_processed_at_idx ON webhook_events (processed_at DESC);

CREATE TABLE IF NOT EXISTS card_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vibed_card_id text NOT NULL,
  code text NOT NULL,
  kind text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS card_otps_card_id_received_idx ON card_otps (vibed_card_id, received_at);
