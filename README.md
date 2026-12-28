# StackCard

StackCard converts off-Solana stablecoins into a funded Solana **virtual card** in one transfer, with zero wallet connect, zero KYC, and a signed-webhook Spend Guard that auto-freezes card-testing and runaway spend.

- **Live product:** https://stackcard-one.vercel.app
- **Verified benchmarks page:** https://stackcard-one.vercel.app/benchmarks
- **Agents / MCP page:** https://stackcard-one.vercel.app/mcp
- **Source:** https://github.com/drizzy765/StackCard
- **Track:** Bring users to Solana · Community Choice
- **White-label:** Vibed Cards API
- **Status:** Live on Vercel. Every rendered benchmark value is read from [`benchmarks/latest.json`](./benchmarks/latest.json); the full generated report is [`benchmarks/BENCHMARK_REPORT.md`](./benchmarks/BENCHMARK_REPORT.md), and test counts are written to [`tests.json`](./tests.json) by `npm test`.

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

1. Backend calls Vibed `POST /api/v1/payments` and receives the exact `pay_amount` plus a one-time Solana USDC `pay_address`.
2. For non-Solana sources, backend builds a Relay quote with `tradeType: "EXACT_OUTPUT"` and `useDepositAddress: true`, recipient = `pay_address`, destination = Solana USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.
3. User sends one transfer from any supported wallet or CEX.
4. Solana USDC settles. Vibed fires `payment.completed`. The virtual card is issued and loaded.
5. Later `card.transaction` webhooks run the Auto-Freeze Spend Guard.

Solana USDC direct skips Relay and pays `pay_address` itself.

## Rubric-to-Proof Matrix

| Vibed criterion | What judges should inspect | Proof |
|---|---|---|
| Real users and usage | Live product at https://stackcard-one.vercel.app and live counters from Postgres | `/` live stats strip, `GET /api/stats`, `/guard` audit log, GitHub repository |
| Product quality | Full web app: fund, virtual card controls, Spend Guard, benchmarks, MCP, sandbox | `/`, `/fund`, `/card`, `/guard`, `/sandbox`, `/benchmarks`, `/mcp`; `npm test` |
| Depth of Vibed white-label | Pricing, payment order, virtual card lookup, webhook HMAC verification, freeze/unfreeze, verification codes | `src/lib/vibed/`, `src/app/api/webhooks/vibed/route.ts`, `src/app/api/cards/`, `tests/` |
| Use of Solana | Exact-output settlement to Solana USDC `pay_address`; live 8-chain Relay quotes | `/benchmarks` Part A, `benchmarks/latest.json`, `src/lib/relay/`, `/api/telemetry` |
| Originality | Cross-chain exact-output funding + deterministic Spend Guard anti-fraud detectors + zero-trust MCP for coding agents | `/guard`, `/mcp`, `src/lib/guard/engine.ts`, `src/mcp/server.ts` |

## What is live vs sandbox

| Capability | Mode | Where |
|---|---|---|
| Pricing | Live | `GET /api/pricing` |
| Relay quotes | Live | `POST /api/quote` and `/benchmarks` Part A |
| Vibed payment order | Live | `POST /api/cards/payment` |
| Webhook verification | Live | `POST /api/webhooks/vibed` with constant-time HMAC-SHA256 |
| Spend Guard | Live | `src/lib/guard/engine.ts`, webhook handler, `/guard` |
| Card lookup | Live | `GET /api/cards/[id]` |
| Sandbox demo | Sandbox | `/sandbox` and `POST /api/sandbox/demo` |
| MCP sandbox mode | Sandbox | `STACKCARD_MCP_MODE=sandbox` with the Vibed sandbox key |
| MOCK rail | Sandbox | local simulated guard run; no live keys and no funds moved |

## Benchmark verification rules

Rule constants: **5 attack / ≥3 hits / 5 control / 0 hits**.

Reproduce the measured results:

```bash
npm run benchmark
npm test
```

`npm run benchmark` writes `benchmarks/latest.json` and `benchmarks/BENCHMARK_REPORT.md`; `npm test` writes the test count and date to `tests.json`.

## Quickstart

```bash
cp .env.example .env.local
# fill Vibed, webhook, Relay, and Postgres values in .env.local
npm ci
npm run dev
```

- App: `http://localhost:3000`
- Benchmarks page: https://stackcard-one.vercel.app/benchmarks
- Agents / MCP page: https://stackcard-one.vercel.app/mcp
- Sandbox demo: `/sandbox`
- Webhook: `POST /api/webhooks/vibed`
- Schema: `drizzle/*.sql`, applied idempotently with `npm run db:migrate` when `DATABASE_URL` is set

Sandbox routes (`/sandbox`, `/api/sandbox/*`) select the Vibed sandbox key. Live routes select the live key. Mixing prefixes is rejected.

## Vibed endpoints used

| Endpoint | Role |
|---|---|
| `POST /api/v1/payments` | Customer-funded virtual card or top-up; returns `pay_amount` + `pay_address` |
| `GET /api/v1/payments/{id}` | Payment status polling |
| `GET /api/v1/pricing` | Live fee source of truth |
| `POST /api/v1/cards/{id}/freeze` | Auto-freeze on guard breach |
| `POST /api/v1/cards/{id}/unfreeze` | 1-click unfreeze |
| `GET /api/v1/cards/{id}/codes` | Live 3DS OTP panel |
| `GET /api/v1/cards/{id}?reveal=true` | Card details after activation |
| `POST /api/v1/cards/{id}/wallet-code` | Apple Pay / Google Pay link for `standard` virtual cards |
| `POST /sandbox/payments/{id}/pay` | Sandbox payment simulation |
| `POST /sandbox/cards/{id}/transactions` | Sandbox runaway-charge simulation |
| `POST /sandbox/cards/{id}/activate` | Skip sandbox activation wait |
| Webhooks | `payment.completed`, `card.issued`, `topup.completed`, `card.transaction`, `card.otp` |

Every Vibed POST sends `Idempotency-Key`. Webhooks are verified with constant-time HMAC-SHA256 of the raw body against `X-Vibed-Signature`.

Relay: current quote path is `POST https://api.relay.link/quote/v3`. Deposit-address quotes require `RELAY_API_KEY`, `EXACT_OUTPUT`, and a valid non-zero origin-chain `refundTo`.

## Fee transparency

Live Vibed pricing is served by `GET /api/pricing` and rendered on `/` and `/fund`. Live Relay bridge fees, source amounts, and ETAs are measured on `/benchmarks` and stored in `benchmarks/latest.json`.

## Verified Benchmarks

Reproduce with:

```bash
npm run benchmark
```

Every value below is measured by `npm run benchmark` (run 2026-12-28T19:11:15.619Z) and written to `benchmarks/latest.json` and `benchmarks/BENCHMARK_REPORT.md`. No numbers are fabricated. Part A makes live Relay v3 network requests; Part B runs 1,000 labeled cases (1,649 webhook deliveries) through the real HMAC-SHA256 verifier and Spend Guard engine with an in-process freeze mock. The same numbers render live at [stackcard-one.vercel.app/benchmarks](https://stackcard-one.vercel.app/benchmarks).

### Part A — Live 8-chain Relay v3 onboarding (`EXACT_OUTPUT`, $15.34 Solana USDC)

- Endpoint: `POST https://api.relay.link/quote/v3`
- Overall status: **ok** · chains with a verified quote: **8 / 8** · samples: 24/24 (0 rate-limited)
- Live quote latency: **p50 416.5579 ms · p95 810.0025 ms** (n=24)

| Chain | Status | Quote latency p50 (ms) | Samples ok / attempted | Source amount required | Source USD | Effective bridge fee % | ETA (s) |
|---|---|---:|---:|---|---:|---:|---:|
| Base | verified | 392.4490 | 3/3 | 15.366097 USDC | $15.3631 | 0.1694% | 1 |
| Arbitrum | verified | 411.4899 | 3/3 | 15.369548 USDC | $15.3668 | 0.1936% | 1 |
| Polygon | verified | 416.3914 | 3/3 | 15.367446 USDC | $15.3644 | 0.1784% | 1 |
| Ethereum | verified | 468.7283 | 3/3 | 16.094502 USDC | $16.0913 | 4.9243% | 1 |
| TRON | verified | 411.9454 | 3/3 | 17.711559 USDT | $17.6917 | 15.3596% | 1 |
| BNB | verified | 594.5135 | 3/3 | 15.397941639546139908 USDT | $15.3814 | 0.2898% | 1 |
| Gnosis | verified | 416.5579 | 3/3 | 15.401468 USDC | $15.3984 | 0.4007% | 1 |
| Hyperliquid | verified | 642.5836 | 3/3 | 16.366188 USDC | $16.3631 | 6.6892% | 1 |

### Part B — 1,000-case adversarial anti-fraud & HMAC webhook benchmark

- Fraud auto-freeze rate: **100.00%** (600/600 fraud scenarios)
- Benign false-freeze rate: **0.00%** (0/200 benign charges)
- Spoofed signature rejection: **100.00%** (100/100 forged/tampered HMACs)
- Replay deduplication: **100.00%** (100/100 replayed event_id deliveries)
- Decision latency (end-to-end handler): **p50 0.1279 ms · p95 0.4904 ms · p99 1.9144 ms** (n=1649)
- Spend Guard engine decision latency: **p50 0.0148 ms · p95 0.0443 ms · p99 0.2291 ms** (n=1350)

| Metric | Measured | Result |
|---|---|---|
| Fraud auto-freeze rate | 100.00% | PASS |
| Benign false-freeze rate | 0.00% | PASS |
| Spoofed signature rejection | 100.00% | PASS |
| Replay deduplication | 100.00% | PASS |
| Decision latency p50 / p95 / p99 | 0.1279 ms / 0.4904 ms / 1.9144 ms | measured (n=1649) |

| Stage | p50 (ms) | p95 (ms) | p99 (ms) | min (ms) | max (ms) | n |
|---|---:|---:|---:|---:|---:|---:|
| Spend Guard decision (guardDecisionMs) | 0.0148 | 0.0443 | 0.2291 | 0.0072 | 1.8482 | 1350 |
| HMAC-SHA256 verify (hmacVerifyMs) | 0.0233 | 0.0773 | 0.2443 | 0.0123 | 1.8046 | 1549 |
| End-to-end webhook decision (handleVibedWebhook) | 0.1279 | 0.4904 | 1.9144 | 0.0236 | 6.6674 | 1649 |

| Category | Labeled cases | Deliveries | Expected | Observed | Rate |
|---|---:|---:|---|---|---:|
| Micro-probe / card-testing attacks | 200 | 200 | Auto-freeze with MICRO_PROBE_DETECTED | frozen: 200 · reason matched: 200 · successful cases: 200 | 100.00% |
| Merchant-drift piggybacks | 150 | 300 | Valid $2.20 DeepSeek charge allowed; secondary merchant freezes with MERCHANT_LOCK_VIOLATION | valid deepseek allowed: 150 · piggyback frozen: 150 · lock reason matched: 150 · micro probe reason matched: 75 · successful cases: 150 | 100.00% |
| Rapid-fire velocity bursts | 100 | 499 | First 3 charges allowed; 4th charge inside 60s freezes with VELOCITY_BURST; later charges ignored | first three allowed scenarios: 100 · burst reason matched: 100 · later charges ignored: 99 · successful cases: 100 | 100.00% |
| Per-tx / daily / lifetime cap breaches | 150 | 150 | Auto-freeze with PER_TX_CAP_EXCEEDED, DAILY_CAP_EXCEEDED, or LIFETIME_CAP_EXCEEDED | per tx cap exceeded: 50 · daily cap exceeded: 50 · lifetime cap exceeded: 50 · successful cases: 150 | 100.00% |
| Forged / tampered HMAC-SHA256 signatures | 100 | 100 | 401 invalid_signature, rejected audit row, zero freeze calls | rejected 401: 100 · audit rejected: 100 · freeze calls: 0 | 100.00% |
| Duplicate / replayed event_id webhooks | 100 | 200 | Second delivery returns duplicate:true with no second freeze | replay attempts: 100 · duplicates detected: 100 · original deliveries allowed: 100 · duplicate freeze calls: 0 | 100.00% |
| Legitimate benign AI/cloud charges | 200 | 200 | Allowed within caps; zero false freezes | allowed: 200 · false freezes: 0 · small authorized charges: 20 | 100.00% |

Timings are CPU-local and exclude network, Postgres, and Vibed freeze RTT. Full methodology and per-category notes: `benchmarks/BENCHMARK_REPORT.md`.

## Zero-trust MCP server (`stackcard-mcp`)

`stackcard-mcp` is a stdio Model Context Protocol server so coding agents (Claude Code, Cursor, Hermes) can quote funding, request bounded virtual cards, inspect Spend Guard status, and trigger an emergency freeze without ever seeing raw PAN or CVV. See the live page at [stackcard-one.vercel.app/mcp](https://stackcard-one.vercel.app/mcp).

| Tool | Purpose |
|---|---|
| `quote_cross_chain_funding` | Live Relay v3 `EXACT_OUTPUT` quote for any supported source chain; requires a valid non-zero origin-chain `refundTo`. |
| `request_bounded_virtual_card` | Requires explicit `perTxCapUsd`, `dailyCapUsd`, and `allowedMerchants` (unrestricted requests are rejected), forces micro-probe protection + the velocity burst breaker on, and returns funding deposit details plus the virtual card id only — never raw PAN/CVV. |
| `get_spend_guard_status` | Remaining caps, active anti-fraud rules, freeze status, and recent audit verdicts for a virtual card. |
| `freeze_virtual_card` | Emergency kill switch: freezes the virtual card through Vibed and records the audit row. |

Run it locally with `npm run --silent mcp`. The `--silent` flag keeps npm's startup banner off stdout so it does not corrupt the JSON-RPC stream. The server reads `RELAY_API_KEY`, `VIBED_LIVE_API_KEY` (or `VIBED_TEST_API_KEY` with `STACKCARD_MCP_MODE=sandbox`), and `DATABASE_URL` from the process environment or a local `.env`; values are never logged or returned by tools. With `DATABASE_URL` set, Spend Guard rules and status are shared with the Next.js app through Neon Postgres; without it the MCP server uses an in-memory store.

### Claude Code

Add a project-scoped `.mcp.json` in the repository root:

```json
{
  "mcpServers": {
    "stackcard": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "env": {
        "STACKCARD_MCP_MODE": "sandbox"
      }
    }
  }
}
```

Or register it from the CLI:

```bash
claude mcp add stackcard -- npm run --silent mcp
```

### Cursor

Add to `.cursor/mcp.json` (or Cursor Settings → MCP → Add new MCP server) with the StackCard repository open as the workspace:

```json
{
  "mcpServers": {
    "stackcard": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "env": {
        "STACKCARD_MCP_MODE": "sandbox"
      }
    }
  }
}
```

Set `STACKCARD_MCP_MODE=live` (or omit it) only when you intend the agent to create live virtual card funding orders. Keep real API keys in `.env` or your local MCP client environment, never in a committed config file.

## Judge FAQ

**Why call it a virtual card?**  
Vibed requires the product to use the term **virtual card**.

**Does the user need a Solana wallet?**  
No. Relay deposit addresses accept a normal source-chain transfer, including CEX withdrawals. Solana USDC users can pay the Vibed `pay_address` directly.

**Where are the live proofs?**  
The app is live at https://stackcard-one.vercel.app. Live Relay quotes and anti-fraud benchmark results are at https://stackcard-one.vercel.app/benchmarks and in [`benchmarks/latest.json`](./benchmarks/latest.json) with the generated [`benchmarks/BENCHMARK_REPORT.md`](./benchmarks/BENCHMARK_REPORT.md). Real Postgres counters are exposed at `GET /api/stats`, and tests are recorded in [`tests.json`](./tests.json).

**What is in this repository?**  
The Next.js app, Vibed and Relay clients, HMAC webhook verification, Spend Guard anti-fraud engine, Drizzle/Neon persistence, reproducible benchmark suite, zero-trust MCP server, and tests.

**Is this published?**  
Yes — live at https://stackcard-one.vercel.app and open source at https://github.com/drizzy765/StackCard.

See [ARCHITECTURE.md](./ARCHITECTURE.md), [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md), and [BENCHMARKS.md](./BENCHMARKS.md).
