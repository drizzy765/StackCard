-- StackCard initial schema. Apply with psql "$DATABASE_URL" -f drizzle/0000_init.sql
-- Idempotency: unique event_id, payment idempotency_key, and one quote per payment intent.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_ref text NOT NULL,
  email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_client_ref_uidx ON users (client_ref);

CREATE TABLE IF NOT EXISTS payment_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users (id),
  vibed_payment_id text,
  idempotency_key text NOT NULL,
  mode text NOT NULL,
  card_type text NOT NULL,
  amount_usd numeric(18, 2) NOT NULL,
  pay_amount numeric(18, 6),
  pay_address text,
  status text NOT NULL DEFAULT 'waiting',
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_idempotency_uidx ON payment_intents (idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_vibed_payment_uidx ON payment_intents (vibed_payment_id);

CREATE TABLE IF NOT EXISTS bridge_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_intent_id uuid NOT NULL REFERENCES payment_intents (id),
  source_chain text NOT NULL,
  relay_request_id text,
  deposit_address text,
  trade_type text NOT NULL DEFAULT 'EXACT_OUTPUT',
  use_deposit_address boolean NOT NULL DEFAULT true,
  destination_mint text NOT NULL,
  amount_base_units text NOT NULL,
  status text NOT NULL DEFAULT 'quoted',
  solana_tx_signature text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bridge_quotes_payment_intent_uidx ON bridge_quotes (payment_intent_id);

CREATE TABLE IF NOT EXISTS cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users (id),
  vibed_card_id text NOT NULL,
  mode text NOT NULL,
  card_type text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  frozen boolean NOT NULL DEFAULT false,
  cumulative_spend_usd numeric(18, 2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cards_vibed_card_id_uidx ON cards (vibed_card_id);

CREATE TABLE IF NOT EXISTS guard_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES cards (id),
  cumulative_cap_usd numeric(18, 2) NOT NULL,
  single_charge_limit_usd numeric(18, 2) NOT NULL,
  merchant_allowlist jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS guard_rules_card_id_uidx ON guard_rules (card_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  event_type text NOT NULL,
  livemode boolean,
  payload_hash text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS webhook_events_event_id_uidx ON webhook_events (event_id);

CREATE TABLE IF NOT EXISTS freeze_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid REFERENCES cards (id),
  vibed_card_id text NOT NULL,
  event_id text NOT NULL,
  reason text NOT NULL,
  charge_usd numeric(18, 2) NOT NULL,
  projected_cumulative_usd numeric(18, 2) NOT NULL,
  freeze_idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS freeze_audit_logs_event_id_uidx ON freeze_audit_logs (event_id);

CREATE TABLE IF NOT EXISTS telemetry_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_chain text NOT NULL,
  amount_usd numeric(18, 2) NOT NULL,
  solana_tx_signature text,
  created_at timestamptz NOT NULL DEFAULT now()
);
