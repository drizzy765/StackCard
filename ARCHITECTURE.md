# StackCard architecture

This document describes the settlement, webhook, and isolation design for the StackCard skeleton. Live mainnet traces are **TBD after real run**.

## (a) Cross-chain exact-output payment → virtual card issuance

```mermaid
sequenceDiagram
  participant User
  participant UI as StackCard UI
  participant API as StackCard API
  participant Vibed as Vibed Cards API
  participant Relay as Relay quote/v3
  participant Solana as Solana USDC

  User->>UI: Pick preset, virtual card tier, source chain, guard caps
  UI->>API: POST /api/payments (Idempotency-Key)
  API->>Vibed: POST /api/v1/payments
  Vibed-->>API: pay_amount, pay_address, expires_at (24h)
  alt Solana USDC direct
    API-->>UI: Show pay_address + exact pay_amount
  else TRON/Base/BSC/Polygon/Arbitrum/Ethereum/Gnosis/Hyperliquid
    API->>Relay: POST /quote/v3 EXACT_OUTPUT + useDepositAddress
    Note over API,Relay: recipient = pay_address<br/>destination = Solana USDC mint<br/>amount = pay_amount in 6-decimal base units
    Relay-->>API: source-chain deposit address
    API-->>UI: QR + exact source amount
  end
  User->>Solana: One transfer (wallet or CEX)
  Solana-->>Vibed: USDC arrives at pay_address
  Vibed-->>API: payment.completed webhook
  API->>API: Verify HMAC, dedup event id
  Vibed-->>User: Virtual card issued and loaded
```

Verified source set (Relay `GET /chains`, 27 Dec 2026, `depositEnabled: true`):

| Source | Chain id | Token | Address | Decimals |
|---|---|---|---|---|
| TRON | 728126428 | USDT | `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` | 6 |
| Base | 8453 | USDC | `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913` | 6 |
| BSC | 56 | USDT | `0x55d398326f99059ff775485246999027b3197955` | 18 |
| Polygon | 137 | USDC | `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359` | 6 |
| Arbitrum | 42161 | USDC | `0xaf88d065e77c8cc2239327c5edb3a432268e5831` | 6 |
| Ethereum | 1 | USDC | `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48` | 6 |
| Gnosis | 100 | USDC | `0x2a22f9c3b484c3629090feed35f17ff8f88f76f0` | 6 |
| Hyperliquid | 1337 | USDC (Perps) | `0x00000000000000000000000000000000` | 8 |
| Solana destination | 792703809 | USDC | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | 6 |

TON, BTC L1, and custom bridges are out of scope.

`EXACT_OUTPUT` amount is the destination Solana USDC quantity, not the source-token quantity. Relay returns how much source token the user must send.

## (b) HMAC-SHA256 webhook → Auto-Freeze Guard

```mermaid
sequenceDiagram
  participant Vibed
  participant Route as POST /api/webhooks/vibed
  participant HMAC as verifyVibedSignature
  participant Store as webhook_events
  participant Guard as evaluateSpendGuard
  participant Cards as Vibed freeze API

  Vibed->>Route: raw body + X-Vibed-Signature
  Route->>HMAC: HMAC-SHA256(raw body, VIBED_WEBHOOK_SECRET)
  alt signature mismatch
    HMAC-->>Route: reject
    Route-->>Vibed: 401
  else signature ok
    Route->>Store: insert event id (unique)
    alt duplicate id
      Store-->>Route: already processed
      Route-->>Vibed: 200 duplicate
    else first delivery
      Route->>Guard: card.transaction vs cap + single-charge limit
      alt allow
        Guard-->>Route: record spend
      else freeze
        Guard->>Cards: POST /api/v1/cards/{id}/freeze (Idempotency-Key freeze-{eventId})
        Guard->>Store: append freeze_audit_logs
      end
      Route-->>Vibed: 200
    end
  end
```

Guard state machine:

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Active: approved charge within caps
  Active --> Frozen: cumulative cap or single-charge breach
  Frozen --> Active: 1-click unfreeze
  Active --> Active: card.otp stored for 3DS display
```

Rules:

- Verify before parse-trust. Tampered bodies never reach the guard.
- Dedup on Vibed event `id`. Replays return 200 and do not freeze twice.
- Purchases arrive as negative `amount_usd`; the guard uses the absolute spend.
- Declined charges do not increment spend and do not freeze.
- `card.otp` is stored for the live 3DS panel (`GET /api/v1/cards/{id}/codes`).

## (c) Dual-mode `vbd_test_` vs `vbd_live_` isolation

```mermaid
flowchart TB
  Req[Incoming request] --> Path{Path starts with /sandbox or /api/sandbox?}
  Path -->|yes| TestKey["Require VIBED_TEST_API_KEY prefix vbd_test_"]
  Path -->|no| LiveKey["Require VIBED_LIVE_API_KEY prefix vbd_live_"]
  TestKey --> SandboxSim["Sandbox-only: POST /sandbox/cards/{id}/transactions"]
  LiveKey --> LivePay["Live payments, freeze, unfreeze, codes"]
  WH[Webhook] --> LiveMode{livemode false or x-vibed-test: 1?}
  LiveMode -->|yes| TestKey
  LiveMode -->|no| LiveKey
```

A `vbd_live_` key on a sandbox path, or a `vbd_test_` key on a live path, throws before any network call.

## Database schema

SQL: `drizzle/0000_init.sql`. Drizzle models: `src/lib/db/schema.ts`.

| Table | Purpose | Idempotency / integrity |
|---|---|---|
| `users` | Cardholder handle | unique `client_ref` |
| `payment_intents` | Vibed payment + selected virtual card tier | unique `idempotency_key`, unique `vibed_payment_id` |
| `bridge_quotes` | Relay exact-output deposit quote | unique `payment_intent_id` (one quote per intent) |
| `cards` | Issued virtual cards | unique `vibed_card_id` |
| `guard_rules` | Cumulative cap + single-charge limit | unique `card_id` |
| `webhook_events` | HMAC-verified deliveries | unique `event_id` |
| `freeze_audit_logs` | Immutable auto-freeze record | unique `event_id` |
| `telemetry_events` | Public Bridged to Solana rows | Solscan signature nullable until a real run |

Local tests and the webhook harness use `MemoryWebhookStore` so they do not need Postgres. Production must persist `webhook_events.event_id` with the unique index above.

## Public telemetry design

`GET /api/telemetry` returns zeros and `proof: "TBD after real run"` until a real Solana settlement is recorded. The homepage uses the same placeholder. No fabricated Solscan hashes.

## Out of scope

Custom bridge or DEX contracts, tokenomics, MCP servers, browser-checkout bots, TON/BTC L1, Trading Terminal embed, native mobile apps.
