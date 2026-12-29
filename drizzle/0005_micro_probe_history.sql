-- Retain timestamps for non-allowlisted micro-probe charges so one small
-- legitimate purchase does not freeze a virtual card. Safe to apply repeatedly.
ALTER TABLE cards
  ADD COLUMN IF NOT EXISTS recent_micro_probe_timestamps jsonb NOT NULL DEFAULT '[]'::jsonb;
