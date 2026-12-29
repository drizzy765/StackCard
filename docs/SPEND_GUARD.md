# Spend Guard

Spend Guard is StackCard's deterministic anti-fraud engine (`src/lib/guard/engine.ts`). It runs inside the signed Vibed webhook handler on every approved `card.transaction` event and freezes the virtual card immediately when any rule trips.

## Rules and trigger conditions

All money comparisons use integer cents (`src/lib/money.ts`). The engine evaluates every rule and returns all matching reason codes; any reason makes the decision `freeze`.

| Rule | Rule field(s) | Default | Freeze trigger | Reason code |
|---|---|---|---|---|
| Per-transaction cap | `singleChargeLimitUsd` | Suggested default `25`; required by the guard rule parser and MCP | Charge amount is greater than the per-transaction cap | `PER_TX_CAP_EXCEEDED` |
| Lifetime cap | `cumulativeCapUsd` | Suggested default `200`; DB column required | `priorCumulativeSpendUsd + chargeUsd` is greater than the lifetime cap | `LIFETIME_CAP_EXCEEDED` |
| Daily cap | `dailyCapUsd` | Suggested default `50`; optional/nullable | `priorDailySpendUsd + chargeUsd` is greater than the daily cap | `DAILY_CAP_EXCEEDED` |
| Merchant allowlist | `merchantAllowlist` | Empty (no allowlist enforcement) | Allowlist is non-empty and the merchant is not an exact case-insensitive member | `merchant_not_allowed` |
| Merchant blocklist | `merchantBlocklist` | Empty | Merchant exactly matches or contains a blocklist entry (case-insensitive) | `MERCHANT_BLOCKED` |
| Category allowlist | `categoryAllowlist` | Empty | Allowlist is non-empty and the transaction category is not an exact case-insensitive member | `category_not_allowed` |
| Category blocklist | `categoryBlocklist` | Empty | Category matches or contains a blocklist entry (case-insensitive) | `category_blocked` |
| Single-merchant lock | `singleMerchantLock` | `null` (off) | Lock is set and the normalized lock does not equal the normalized merchant | `MERCHANT_LOCK_VIOLATION` |
| Micro-probe protection | `microProbeProtection`, `microProbeThresholdUsd` | On (`true`), threshold `2.00` | Charge is at or below the threshold and the merchant is **not** in `merchantAllowlist` | `MICRO_PROBE_DETECTED` |
| Velocity burst breaker | `velocityMaxTx`, `velocityWindowSec` | `3` transactions per `60` seconds | Incoming charge plus prior timestamps inside the sliding window is greater than `velocityMaxTx` | `VELOCITY_BURST` |

Notes from the engine:

- Small charges from allowlisted merchants are allowed by the micro-probe detector; a non-allowlisted merchant at or below the threshold triggers it. Without an allowlist, no merchant is authorized.
- Micro-probe protection is on unless `microProbeProtection === false`; the default threshold is `2.00` when the configured value is missing or invalid.
- The velocity window count uses `cards.recent_tx_timestamps` (JSONB epoch milliseconds) filtered to `[nowMs - velocityWindowSec * 1000, nowMs]`. Timestamps are retained for 24 hours, capped at 1,000 entries in `MemoryWebhookStore`. The engine treats `velocityMaxTx <= 0` as disabled; the guard rule parser accepts integers `1–1000` for `velocityMaxTx` and `1–86400` for `velocityWindowSec`.
- `cards.daily_spend_usd` resets to 0 when `cards.daily_spend_date` differs from the current UTC date (`utcDateKey()`).
- `autoFreeze` exists in the rules payload and defaults to `true` in `guard_rules`; the current webhook handler freezes whenever `evaluateSpendGuard` returns `action: "freeze"`.

MCP-requested virtual cards (`request_bounded_virtual_card`) always require explicit `perTxCapUsd` and `dailyCapUsd`, default `lifetimeCapUsd` to `dailyCapUsd`, require a non-empty merchant allowlist, force `microProbeProtection: true`, and force `velocityMaxTx: 3` / `velocityWindowSec: 60`. See [MCP.md](./MCP.md).

## Sandbox scenarios

`POST /api/sandbox/demo` accepts an optional `scenario` and evaluates every charge with `evaluateSpendGuard` at fixed timestamps (`src/lib/sandbox-scenarios.ts`); results are never hardcoded. Unknown scenario names return HTTP 400.

| Scenario | Charges | Expected guard result |
|---|---|---|
| `overage` (default) | `$120` at `CURSOR` after `$100` prior spend | `PER_TX_CAP_EXCEEDED` + `LIFETIME_CAP_EXCEEDED`, virtual card frozen |
| `micro_probe` | `$0.62` at `Unknown Merchant`, `$2` threshold | `MICRO_PROBE_DETECTED`, virtual card frozen |
| `merchant_drift` | `$2.20` at `DeepSeek` (allowed), then `$8.00` at another merchant with a DeepSeek merchant lock | `MERCHANT_LOCK_VIOLATION`, virtual card frozen |
| `velocity_burst` | Four `$3.00` charges 10 seconds apart, `3` transactions per `60` seconds | `VELOCITY_BURST` on the fourth charge, virtual card frozen |

The sandbox demo runs in local in-memory sandbox storage (`storage: "sandbox_memory"`) and never moves funds. A successful run records one anonymous `sandbox_visitors` row keyed by a SHA-256 hash of a random first-party cookie plus a timestamp; it never stores IP addresses, and the demo keeps working if the table or database is unavailable.

## What triggers a freeze

1. Vibed sends an HMAC-verified `card.transaction` webhook.
2. The handler ignores declined/failed transactions, charges `<= 0`, cards that are already frozen (`card_already_frozen`), and cards with no stored guard state (`no_guard_rules`).
3. For an approved charge on an active stored virtual card, `evaluateSpendGuard` receives current rules, prior cumulative and daily spend, the charge, merchant/category, and recent transaction timestamps.
4. If any reason code matches, the handler calls Vibed `POST /api/v1/cards/{id}/freeze` with the idempotency key `freeze-${event.id}`.
5. On success it records the spend and timestamp, marks the stored virtual card frozen, appends a `freeze_audit_logs` row, and writes the `webhook_audit_logs` verdict (`decision: "freeze"`). The webhook returns HTTP 200 with `frozen: true` and the guard reasons.
6. If the freeze call fails, the handler releases the `webhook_events` claim so Vibed's retry with the same event id re-evaluates the guard and retries the freeze; it returns HTTP 502 with `error: "freeze_failed"`.

An allowed charge records spend and its timestamp, returns `frozen: false`, and writes an audit row with `decision: "allow"`.

## Why these rules exist

- **Card-testing / micro-probe fraud**: attackers make tiny charges from unknown merchants to check whether a stolen virtual card is live before attempting larger purchases. `MICRO_PROBE_DETECTED` freezes any at-or-below-threshold charge from a merchant that is not explicitly allowlisted.
- **Merchant drift**: a legitimate merchant charge can be followed by a secondary merchant piggyback on the same virtual card. `MERCHANT_LOCK_VIOLATION` and the required merchant allowlist stop secondary vendors.
- **Runaway spend**: per-transaction, daily, and lifetime caps bound the maximum exposure even if a merchant is authorized.
- **Rapid-fire testing**: `VELOCITY_BURST` stops bursts once more than `velocityMaxTx` charges arrive inside the sliding window.

Measured results in `benchmarks/latest.json` (run timestamp `2026-12-28T19:11:15.619Z`): `fraud_auto_freeze_rate_percent: 100`, `benign_false_freeze_rate_percent: 0`, `spoofed_signature_rejection_percent: 100`, `replay_deduplication_percent: 100`; Spend Guard engine latency p99 `0.2291 ms` (n=1350) and end-to-end webhook decision p99 `1.9144 ms` (n=1649). See [BENCHMARKS.md](./BENCHMARKS.md) for the full tables.
