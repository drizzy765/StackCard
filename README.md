# StackCard

StackCard converts off-Solana stablecoins into a funded Solana **virtual card** in one transfer, with zero wallet connect, zero KYC, and a metered-billing auto-freeze guard for AI and cloud spend.

**Tracks:** Bring users to Solana · Community Choice  
**White-label:** Vibed Cards API v2.1.0  
**Deadline:** 7 Jan 2027 EOD UTC  
**Status:** Repository skeleton. Live product, mainnet proofs, and real-user metrics are **TBD after real run**.

## Architecture

```mermaid
flowchart LR
  User["User wallet or CEX"] --> Deposit["Source-chain deposit address"]
  Deposit --> Relay["Relay EXACT_OUTPUT"]
  Relay --> PayAddr["Vibed one-time Solana USDC pay_address"]
  PayAddr --> VibedPay["POST /api/v1/payments"]
  VibedPay --> Webhook["HMAC-SHA256 webhook"]
  Webhook --> Card["Solana virtual card"]
  Webhook --> Guard["Auto-Freeze Spend Guard"]
  Guard --> Freeze["POST /api/v1/cards/{id}/freeze"]
```

Zero-prepaid-balance flow:

1. Backend calls Vibed `POST /api/v1/payments` and receives exact `pay_amount` plus a one-time Solana USDC `pay_address` (valid 24h).
2. For non-Solana sources, backend builds a Relay quote with `tradeType: "EXACT_OUTPUT"` and `useDepositAddress: true`, recipient = `pay_address`, destination = Solana USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.
3. User sends one transfer from any wallet or CEX (Bybit / Binance / OKX).
4. Solana USDC settles. Vibed fires `payment.completed`. The virtual card is issued and loaded.
5. Later `card.transaction` webhooks run the Auto-Freeze Guard.

Solana USDC direct skips Relay and pays `pay_address` itself.

## Rubric-to-Proof Matrix

| Vibed criterion | What judges should inspect | Proof slot |
|---|---|---|
| 1. Real users and usage | Live product + real virtual cards | **TBD after real run** |
| 2. Product quality | Placeholder UI in `src/app/page.tsx`, sandbox demo in `src/app/sandbox/page.tsx`, docs | Skeleton only; live UX **TBD after real run** |
| 3. Depth of Vibed white-label | `src/lib/vibed/client.ts`, `src/lib/vibed/webhook.ts`, `src/app/api/webhooks/vibed/route.ts`, freeze/unfreeze/codes routes | Unit tests in `tests/`; live webhook + card proofs **TBD after real run** |
| 4. Use of Solana | Exact-output settlement to Solana USDC `pay_address`; telemetry design in `src/app/api/telemetry/route.ts` | Solscan tx hashes **TBD after real run** |
| 5. Originality | Cross-chain exact-output funding + AI/GPU runaway auto-freeze + Gnosis Pay preset | Product narrative in this README |

## Vibed endpoints used

| Endpoint | Role |
|---|---|
| `POST /api/v1/payments` | Customer-funded virtual card or top-up; returns `pay_amount` + `pay_address` |
| `GET /api/v1/payments/{id}` | Payment status polling (Day 3+) |
| `GET /api/v1/pricing` | Live fee source of truth |
| `POST /api/v1/cards/{id}/freeze` | Auto-freeze on guard breach |
| `POST /api/v1/cards/{id}/unfreeze` | 1-click unfreeze |
| `GET /api/v1/cards/{id}/codes` | Live 3DS OTP panel |
| `GET /api/v1/cards/{id}?reveal=true` | Card details after activation (Day 3) |
| `POST /api/v1/cards/{id}/wallet-code` | Apple Pay / Google Pay link for `standard` virtual cards |
| `POST /sandbox/payments/{id}/pay` | Sandbox payment simulation |
| `POST /sandbox/cards/{id}/transactions` | Sandbox runaway-charge simulation |
| `POST /sandbox/cards/{id}/activate` | Skip sandbox activation wait |
| Webhooks | `payment.completed`, `card.issued`, `topup.completed`, `card.transaction`, `card.otp` |

Every Vibed POST sends `Idempotency-Key`. Webhooks are verified with constant-time HMAC-SHA256 of the raw body against `X-Vibed-Signature`.

Relay: current quote path is `POST https://api.relay.link/quote/v3` (`/quote` is deprecated as of 25 Nov 2026). Deposit-address quotes require `RELAY_API_KEY`.

## Fee transparency

Partner fee during the hackathon: **0%**.

Live Vibed API prices from `GET https://vibed.cards/api/v1/pricing` on 27 Dec 2026:

| Item | Online virtual card (`card_type: "online"`, default) | Standard virtual card (`card_type: "standard"`) |
|---|---|---|
| Issue | $10.05 | $20.10 |
| Top-up | 3.8% + $0.10 | 3% |
| Minimum load | $5 | $10 first / $9 later |
| KYC | None | None |
| Phone | Not required | E.164 phone only |
| Wallets | Online checkout | Apple Pay / Google Pay |

Example online activation with a $5 load: $10.05 + $5.29 = **$15.34** before Relay network fees. Confirm against `GET /pricing` at payment time.

Relay bridge fee: quoted per transfer. **TBD after real run**.

## Quickstart

```bash
cp .env.example .env.local
# fill vbd_test_ / vbd_live_ keys, webhook secret, RELAY_API_KEY, DATABASE_URL
npm install
npm run typecheck
npm test
npx tsx scripts/benchmark-guard.ts
npm run dev
```

- App: `http://localhost:3000`
- Sandbox demo: `http://localhost:3000/sandbox`
- Webhook: `POST /api/webhooks/vibed`
- Schema: `drizzle/0000_init.sql`

Sandbox routes (`/sandbox`, `/api/sandbox/*`) select `vbd_test_`. Live routes select `vbd_live_`. Mixing prefixes is rejected.

## Judge FAQ

**Why call it a virtual card?**  
Vibed requires the product to use the term **virtual card**.

**Does the user need a Solana wallet?**  
No. Relay deposit addresses accept a normal source-chain transfer, including CEX withdrawals. Solana USDC users can pay the Vibed `pay_address` directly.

**Where are mainnet proofs?**  
They are intentionally blank. Solscan hashes, issued mainnet virtual cards, and production latency: **TBD after real run**.

**What is in this skeleton vs later days?**  
Typed clients, HMAC verification, guard engine, webhook handler, schema, tests, and a local benchmark harness. Live Relay quotes, funded cards, and public telemetry need real keys and a real run.

**Is this published?**  
No. This repository is the clean skeleton only.

See [ARCHITECTURE.md](./ARCHITECTURE.md), [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md), and [BENCHMARKS.md](./BENCHMARKS.md).
