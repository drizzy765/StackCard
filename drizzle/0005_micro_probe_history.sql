-- Retain timestamps for non-allowlisted micro-probe charges so one small
-- legitimate purchase does not freeze a virtual card. Safe to apply repeatedly.
ALTER TABLE cards
  ADD COLUMN IF NOT EXISTS recent_micro_probe_timestamps jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Distinguish generated starting rules from rules saved by the owner. This
-- lets later payment events replace or rescale defaults without overwriting
-- custom rules. Safe to apply repeatedly.
ALTER TABLE guard_rules
  ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
