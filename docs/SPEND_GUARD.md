# Spend Guard

Spend Guard is StackCard's deterministic anti-fraud engine (`src/lib/guard/engine.ts`). It runs inside the signed Vibed webhook handler on every approved `card.transaction` event and freezes the virtual card immediately when any rule trips.

Spend Guard is rule-based and runs after Vibed has approved a charge. The charge that triggers a freeze still goes through; the freeze blocks later payments.

## Rules and trigger conditions

All money comparisons use integer cents (`src/lib/money.ts`). The engine evaluates every rule and returns all matching reason codes; any reason makes the decision `freeze`.

| Rule | Rule field(s) | Default | Freeze trigger | Reason code |
|---|---|---|---|---|
| Per-transaction cap | `singleChargeLimitUsd` | Suggested default `25`; required by the guard rule parser and MCP | Charge amount is greater than the per-transaction cap | `PER_TX_CAP_EXCEEDED` |
| Lifetime cap | `cumulativeCapUsd` | Suggested default `200`; DB column required | `priorCumulativeSpendUsd + chargeUsd` is greater than the lifetime cap | `LIFETIME_CAP_EXCEEDED` |
| Daily cap | `dailyCapUsd` | Suggested default `50`; optional/nullable | `priorDailySpendUsd + chargeUsd` is greater than the daily cap | `DAILY_CAP_EXCEEDED` |
| Merchant allowlist | `merchantAllowlist` | Empty (no allowlist enforcement) | Allowlist is non-empty and the billed name does not match a configured whole word or prefix (case, spaces, and punctuation ignored; prefixes need 4+ characters) | `merchant_not_allowed` |
| Merchant blocklist | `merchantBlocklist` | Empty | Merchant exactly matches or contains a blocklist entry (case-insensitive) | `MERCHANT_BLOCKED` |
| Category allowlist | `categoryAllowlist` | Empty | Allowlist is non-empty and the transaction category is not an exact case-insensitive member | `category_not_allowed` |
| Category blocklist | `categoryBlocklist` | Empty | Category matches or contains a blocklist entry (case-insensitive) | `category_blocked` |
| Single-merchant lock | `singleMerchantLock` | `null` (off) | Lock is set and the billed name does not match its whole word or prefix (same normalization rules as the allowlist) | `MERCHANT_LOCK_VIOLATION` |
| Micro-probe protection | `microProbeProtection`, `microProbeThresholdUsd` | On (`true`), threshold `2.00` | The second charge at or below the threshold from a merchant outside the allowlist arrives within 10 minutes | `MICRO_PROBE_DETECTED` |
| Velocity burst breaker | `velocityMaxTx`, `velocityWindowSec` | `3` transactions per `60` seconds | Incoming charge plus prior timestamps inside the sliding window is greater than `velocityMaxTx` | `VELOCITY_BURST` |

Notes from the engine:

- A single small charge from a merchant outside the allowlist is allowed by the micro-probe detector. A second qualifying charge within 10 minutes triggers it. Small purchases from allowlisted merchants do not count. Without an allowlist, no merchant is authorized.
- Merchant names are compared without case, spaces, or punctuation. The configured name can match a billed whole word or prefix; prefix matching requires at least four characters. For example, `DeepSeek` matches `DEEPSEEK*API`, while `Deep` does not match by prefix.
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
| `micro_probe` | Two `$0.62` charges at `Unknown Merchant`, five minutes apart, `$2` threshold | First charge allowed; second triggers `MICRO_PROBE_DETECTED` and freezes the virtual card |
| `merchant_drift` | `$2.20` at `DeepSeek` (allowed), then `$8.00` at another merchant with a DeepSeek merchant lock | `MERCHANT_LOCK_VIOLATION`, virtual card frozen |
| `velocity_burst` | Four `$3.00` charges 10 seconds apart, `3` transactions per `60` seconds | `VELOCITY_BURST` on the fourth charge, virtual card frozen |

The sandbox demo runs in local in-memory sandbox storage (`storage: "sandbox_memory"`) and never moves funds. A successful run records one anonymous `sandbox_visitors` row keyed by a SHA-256 hash of a random first-party cookie plus a timestamp; it never stores IP addresses, and the demo keeps working if the table or database is unavailable.

## What triggers a freeze

1. Vibed sends an HMAC-verified `card.transaction` webhook.
2. The handler ignores declined/failed transactions, charges `<= 0`, cards that are already frozen (`card_already_frozen`), and cards with no stored guard state (`no_guard_rules`).
3. For an approved charge on an active stored virtual card, `evaluateSpendGuard` receives current rules, prior cumulative and daily spend, the charge, merchant/category, recent transaction timestamps, and recent qualifying micro-probe timestamps.
4. If any reason code matches, the handler calls Vibed `POST /api/v1/cards/{id}/freeze` with the idempotency key `freeze-${event.id}`.
5. On success it records the spend and timestamp, marks the stored virtual card frozen, appends a `freeze_audit_logs` row, and writes the `webhook_audit_logs` verdict (`decision: "freeze"`). The webhook returns HTTP 200 with `frozen: true` and the guard reasons.
6. If the freeze call or rule initialization fails, the handler releases the `webhook_events` claim so Vibed's retry with the same event id retries the operation; it returns HTTP 502.

An allowed charge records spend and its timestamp, returns `frozen: false`, and writes an audit row with `decision: "allow"`.

## Why these rules exist

- **Card-testing / micro-probe fraud**: attackers make repeated tiny charges from unknown merchants to check whether a stolen virtual card is live before attempting larger purchases. `MICRO_PROBE_DETECTED` freezes on the second at-or-below-threshold charge from outside the allowlist within 10 minutes.
- **Merchant drift**: a legitimate merchant charge can be followed by a secondary merchant piggyback on the same virtual card. `MERCHANT_LOCK_VIOLATION` and the required merchant allowlist stop secondary vendors.
- **Runaway spend**: per-transaction, daily, and lifetime caps bound the maximum exposure even if a merchant is authorized.
- **Rapid-fire testing**: `VELOCITY_BURST` stops bursts once more than `velocityMaxTx` charges arrive inside the sliding window.

Newly issued virtual cards receive saved order rules when present; otherwise Spend Guard uses defaults scaled to the amount loaded. The existing `$25` per-transaction, `$50` daily, and `$200` lifetime values remain fallbacks when the loaded amount is unavailable. Existing owner-saved rules are preserved.

Measured results in `benchmarks/latest.json` (run timestamp `2026-12-28T19:11:15.619Z`): see [BENCHMARKS.md](./BENCHMARKS.md) for the benchmark report and current results.
