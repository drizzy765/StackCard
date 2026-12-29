# Architecture

StackCard turns off-Solana stablecoins into a funded Solana **virtual card** (white-label Vibed Cards API) with cross-chain Relay funding quotes and a deterministic Spend Guard.

## System flow

```mermaid
flowchart LR
  User["User wallet or CEX"] --> Payment["Vibed virtual card payment order<br/>POST /api/cards/payment → POST /api/v1/payments"]
  Payment --> Quote["Relay funding quote<br/>POST /api/quote → Relay POST /quote/v3<br/>EXACT_OUTPUT + useDepositAddress"]
  Quote --> Deposit["Source-chain transfer"]
  Deposit --> Solana["Solana USDC pay_address"]
  Solana --> Webhook["Vibed webhook<br/>POST /api/webhooks/vibed"]
  Webhook --> Verify["HMAC verify + replay dedup<br/>verifyVibedSignature + webhook_events.event_id"]
  Verify --> Guard["Spend Guard engine<br/>evaluateSpendGuard (src/lib/guard/engine.ts)"]
  Guard -->|allow| Allow["Record spend + recent tx timestamps"]
  Guard -->|freeze| Freeze["POST /api/v1/cards/{id}/freeze"]
```

Flow notes (from code):

- `/fund` creates the Vibed payment order first (`POST /api/cards/payment` → Vibed `POST /api/v1/payments`) and receives the Solana USDC `pay_address`. For non-Solana chains it then calls `POST /api/quote`, which asks Relay `POST /quote/v3` for a strict (`strict: true`) `EXACT_OUTPUT` deposit-address quote with `recipient = pay_address` and a valid non-zero origin-chain `refundTo`; quotes whose deposit address type is not `strict` are rejected.
- Solana USDC direct skips Relay and pays the Vibed `pay_address` directly.
- Vibed posts events to `POST /api/webhooks/vibed`. The raw body is verified against `X-Vibed-Signature` with HMAC-SHA256 before the event is parsed; event ids are claimed through `webhook_events.event_id` for replay dedup.
- `payment.completed` / `card.issued` create or update the stored virtual card and apply any pending guard rules under `pending_card_guards`.
- Every approved `card.transaction` runs `evaluateSpendGuard`. A freeze decision calls Vibed's freeze endpoint with the idempotency key `freeze-${event.id}`, marks the stored virtual card frozen, and writes `freeze_audit_logs` plus `webhook_audit_logs`.

## Main routes

| Route | Type | Purpose |
|---|---|---|
| `/` | Page | Landing: virtual card tiers, live `/api/stats` strip, benchmark proof strip, funding chain summary, Spend Guard overview. |
| `/fund` | Page | Pick one of 8 source chains or Solana direct, create the Vibed payment order, request the Relay quote, validate the refund address, and show payment/quote details. |
| `/card` | Page | Look up a virtual card, inspect balance/status, freeze/unfreeze, wallet code, 3DS codes, and cardholder on-demand reveal. |
| `/guard` | Page | Edit Spend Guard rules for an owned virtual card, see active anti-fraud rules, and inspect signed webhook/guard audit verdicts. |
| `/sandbox` | Page | Simulated local Spend Guard scenarios (`overage`, `micro_probe`, `merchant_drift`, `velocity_burst`) via `POST /api/sandbox/demo`; no live keys and no funds moved. |
| `/benchmarks` | Page | Renders measured Part A (live Relay quotes) and Part B (1,000-case fraud/webhook harness) values from `benchmarks/latest.json`. |
| `/mcp` | Page | Explains `stackcard-mcp`, the four MCP tools, safety constraints, and copyable client configs. |

Core API routes backing those pages:

| API route | Purpose |
|---|---|
| `GET /api/pricing` | Live Vibed pricing with a 60-second cache and stale fallback. |
| `POST /api/cards/payment` | Create a Vibed virtual card payment order; sets the `stackcard_client_ref` cookie. |
| `POST /api/quote` | Relay `EXACT_OUTPUT` deposit quote; lowercases EVM `refundTo`, preserves TRON casing. |
| `GET/POST /api/cards`, `GET /api/cards/[id]` | List/look up virtual cards and store the card owner link. |
| `GET/PUT /api/cards/[id]/guard` | Read/update guard rules; requires the client-reference cookie and an owned card. |
| `POST /api/cards/[id]/freeze`, `/unfreeze`, `/reveal`, `/codes`, `/wallet-code`, `/transactions` | Virtual card controls and cardholder details from Vibed. |
| `POST /api/webhooks/vibed` | Signed Vibed webhook receiver; HMAC verification, dedup, guard engine, freeze. |
| `GET /api/guard/audit` | Signed webhook/guard audit log for the owning client. |
| `GET /api/health`, `GET /api/stats` | Configuration/DB health and Postgres `COUNT`-only site stats: live virtual cards issued, live auto-freezes, and anonymous sandbox visitors. Webhook events and unpaid orders are not counted. |
| `GET /api/bridge-status`, `GET /api/telemetry` | Relay deposit status and public telemetry. |
| `/api/sandbox/*` | Sandbox mirrors of card/payment/guard routes using the Vibed test key (or local memory). `POST /api/sandbox/demo` accepts an optional `scenario` (`overage` default, `micro_probe`, `merchant_drift`, `velocity_burst`), returns 400 for unknown names, and evaluates the real Spend Guard engine on fixed timestamps. |

## Persistence: Neon Postgres tables

Schema: `src/lib/db/schema.ts`. Idempotent migrations: `drizzle/0000_init.sql`, `drizzle/0001_guard_audit.sql`, `drizzle/0002_runtime_persistence.sql`, `drizzle/0003_antifraud_rules.sql`, `drizzle/0004_sandbox_visitors.sql`; apply with `npm run db:migrate` when `DATABASE_URL` is set. When `DATABASE_URL` is unset, `createWebhookStore()` falls back to `MemoryWebhookStore` (`src/lib/webhooks/store.ts`).

| Table | Role | Key columns / constraints |
|---|---|---|
| `users` | Cardholder / client grouping | `id`, `client_ref` (unique), `email`, `created_at`. |
| `payment_intents` | Vibed payment order | `idempotency_key` unique, `vibed_payment_id` unique, `user_id`, `mode`, `card_type`, `amount_usd`, `pay_amount`, `pay_address`, `status`, `expires_at`. |
| `bridge_quotes` | Relay deposit quote | `payment_intent_id` unique FK, `source_chain`, `relay_request_id`, `deposit_address`, `trade_type` (`EXACT_OUTPUT`), `use_deposit_address`, `destination_mint`, `amount_base_units`, `status`, `solana_tx_signature`. |
| `cards` | Issued virtual card state | `vibed_card_id` unique, `user_id`, `mode`, `card_type`, `status`, `frozen`, `cumulative_spend_usd`, `daily_spend_usd`, `daily_spend_date`, `recent_tx_timestamps` (JSONB epoch ms array, used by the velocity detector), `created_at`. |
| `guard_rules` | Per-card Spend Guard rules | `card_id` unique FK, `cumulative_cap_usd`, `single_charge_limit_usd`, `daily_cap_usd`, `merchant_allowlist`, `merchant_blocklist`, `category_allowlist`, `category_blocklist`, `auto_freeze` (default `true`), `micro_probe_protection` (default `true`), `micro_probe_threshold_usd` (default `2.00`), `single_merchant_lock`, `velocity_max_tx` (default `3`), `velocity_window_sec` (default `60`), `created_at`, `updated_at`. |
| `pending_card_guards` | Rules waiting for virtual card issuance | `payment_id` text primary key, `rules` JSONB (`GuardRules`), `created_at`. Written by MCP `request_bounded_virtual_card` when the payment has no `card_id` yet; moved to `guard_rules` on `payment.completed` / `card.issued` and then deleted. |
| `webhook_events` | Replay-dedup ledger | `event_id` unique, `event_type`, `livemode`, `payload_hash`, `processed_at`. |
| `freeze_audit_logs` | Immutable freeze record | `card_id`, `vibed_card_id`, `event_id` unique, `reason`, `charge_usd`, `projected_cumulative_usd`, `freeze_idempotency_key`, `created_at`. |
| `card_otps` | 3DS OTP codes from `card.otp` | `vibed_card_id`, `code`, `kind`, `received_at`; unique `(vibed_card_id, received_at)`. |
| `webhook_audit_logs` | Webhook + guard decision audit | `audit_id` unique, `event_id`, `event_type`, `card_id`, `livemode`, `signature_valid`, `hmac_verify_ms`, `guard_decision_ms`, `decision`, `reasons`, `charge_usd`, `merchant`, `category`, `http_status`, `received_at`. |
| `telemetry_events` | Public bridge-to-Solana telemetry | `source_chain`, `amount_usd`, `solana_tx_signature`, `created_at`. |
| `sandbox_visitors` | Anonymous sandbox usage counter | `visitor_hash` primary key (SHA-256 hash of a random first-party cookie id), `created_at`. Never stores IP addresses. |

No table stores a full card number, expiry, or CVV. See [SECURITY.md](./SECURITY.md) for card-data handling and webhook protections.

## Related docs

- [SPEND_GUARD.md](./SPEND_GUARD.md) — rules, reason codes, freeze path.
- [MCP.md](./MCP.md) — `stackcard-mcp` tools, schemas, Windows Claude Desktop setup, screenshots.
- [BENCHMARKS.md](./BENCHMARKS.md) — reproducible benchmark methods and exact results.
- [SECURITY.md](./SECURITY.md) — webhook HMAC, replay dedup, secret handling, issue reporting.
