# StackCard

The Solana virtual card that freezes itself. StackCard converts off-Solana stablecoins into a funded Solana **virtual card** in one transfer, with zero wallet connect, zero KYC, and a signed-webhook Spend Guard that auto-freezes card-testing charges, unknown merchants, rapid bursts or overspending.

- **Live product:** https://stackcard-one.vercel.app
- **Verified benchmarks page:** https://stackcard-one.vercel.app/benchmarks
- **Agents / MCP page:** https://stackcard-one.vercel.app/mcp
- **Source:** https://github.com/drizzy765/StackCard
- **Track:** Bring users to Solana · Community Choice
- **White-label:** Vibed Cards API
- **Status:** Live on Vercel. Every rendered benchmark value is read from [`benchmarks/latest.json`](./benchmarks/latest.json); the full generated report is [`benchmarks/BENCHMARK_REPORT.md`](./benchmarks/BENCHMARK_REPORT.md), and test counts are written to [`tests.json`](./tests.json) by `npm test`.

## Proof

| [![Landing page: "The virtual card that freezes itself." hero with "Get a virtual card" and "Watch it freeze in 50 seconds" buttons, proof line, sample virtual card, funding chains, and the Verified strip](docs/assets/ui-landing.png)](docs/assets/ui-landing.png) | [![Fund & Issue: origin-chain tiles labeled "Est. fee 0.17% on a $15.34 quote" beside the Live Relay quote panel](docs/assets/ui-fund.png)](docs/assets/ui-fund.png) |
|:---:|:---:|
| [![Spend Guard: active anti-fraud rules panel with micro-probe threshold, single-merchant lock, velocity burst breaker, and reason codes](docs/assets/ui-guard.png)](docs/assets/ui-guard.png) | [![Benchmarks: live 8-chain Relay v3 onboarding summary showing 8/8 chains verified, 24/24 samples, and quote latency percentiles](docs/assets/ui-benchmarks.png)](docs/assets/ui-benchmarks.png) |

Live app: [stackcard-one.vercel.app](https://stackcard-one.vercel.app) · [Benchmarks](https://stackcard-one.vercel.app/benchmarks) · [Agents / MCP](https://stackcard-one.vercel.app/mcp)

## Docs

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | System flow, main routes, Neon/Postgres tables, and the MCP/guard/webhook lifecycle. |
| [docs/SPEND_GUARD.md](./docs/SPEND_GUARD.md) | Every Spend Guard rule, trigger, reason code, freeze path, and anti-fraud rationale. |
| [docs/MCP.md](./docs/MCP.md) | `stackcard-mcp`, the four tools with real input schemas, safety constraints, Windows Claude Desktop setup, and proof screenshots. |
| [docs/BENCHMARKS.md](./docs/BENCHMARKS.md) | How to rerun Part A and Part B and the exact numbers from `benchmarks/latest.json`. |
| [docs/SECURITY.md](./docs/SECURITY.md) | Webhook HMAC verification, replay dedup, card-data handling, secret handling, gitleaks scan, and issue reporting. |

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
2. For non-Solana sources, backend builds a Relay quote with `tradeType: "EXACT_OUTPUT"`, `useDepositAddress: true`, and `strict: true`, recipient = `pay_address`, destination = Solana USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.
3. User sends one transfer from any supported wallet or CEX.
4. Solana USDC settles. Vibed fires `payment.completed`. The virtual card is issued and loaded.
5. Later `card.transaction` webhooks run the Auto-Freeze Spend Guard.

Solana USDC direct skips Relay and pays `pay_address` itself.

## Rubric-to-Proof Matrix

| Vibed criterion | What judges should inspect | Proof |
|---|---|---|
| Real users and usage | Live product at https://stackcard-one.vercel.app; live counters count live-mode virtual cards issued, auto-freeze audit rows on those live cards, and distinct browsers that ran a sandbox demo (hashed cookie, no IP) | `/` live stats strip, `GET /api/stats`, `/guard` audit log, GitHub repository |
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
| Sandbox demo | Sandbox | `/sandbox` and `POST /api/sandbox/demo` (`overage`, `micro_probe`, `merchant_drift`, `velocity_burst`) |
| MCP sandbox mode | Sandbox | `STACKCARD_MCP_MODE=sandbox` with the Vibed sandbox key |
| MOCK rail | Sandbox | local simulated guard run; no live keys and no funds moved |

## Benchmark verification rules

Spend Guard defaults (`DEFAULT_GUARD_RULES` in `src/lib/guard/rules.ts`): micro-probe threshold **$2.00**, velocity **3 tx / 60s**, and fallback caps of **$25** per transaction, **$50** daily, and **$200** lifetime. Newly issued virtual cards scale their caps to the loaded amount; the fallback caps apply only when that amount is unavailable. `request_bounded_virtual_card` requires explicit per-transaction and daily caps and forces micro-probe and velocity protection on.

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

Part A below is from the live Relay run at `2026-12-28T19:11:15.619Z`; Part B was rerun locally on `2026-12-29` without Relay requests. Part B runs 1,000 labeled cases (1,849 webhook deliveries) through the real HMAC-SHA256 verifier and Spend Guard engine with an in-process freeze mock. The measured values are written to `benchmarks/latest.json` and `benchmarks/BENCHMARK_REPORT.md`, and render at [stackcard-one.vercel.app/benchmarks](https://stackcard-one.vercel.app/benchmarks).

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
- Decision latency (end-to-end handler): **p50 0.1239 ms · p95 0.3689 ms · p99 0.9931 ms** (n=1849)
- Spend Guard engine decision latency: **p50 0.0174 ms · p95 0.0535 ms · p99 0.1649 ms** (n=1550)
- HMAC-SHA256 verification latency: **p50 0.0208 ms · p95 0.0527 ms · p99 0.1479 ms** (n=1749)

| Metric | Measured | Result |
|---|---|---|
| Fraud auto-freeze rate | 100.00% | PASS |
| Benign false-freeze rate | 0.00% | PASS |
| Spoofed signature rejection | 100.00% | PASS |
| Replay deduplication | 100.00% | PASS |
| Decision latency p50 / p95 / p99 | 0.1239 ms / 0.3689 ms / 0.9931 ms | measured (n=1849) |

| Stage | p50 (ms) | p95 (ms) | p99 (ms) | min (ms) | max (ms) | n |
|---|---:|---:|---:|---:|---:|---:|
| Spend Guard decision (guardDecisionMs) | 0.0174 | 0.0535 | 0.1649 | 0.0077 | 2.3638 | 1550 |
| HMAC-SHA256 verify (hmacVerifyMs) | 0.0208 | 0.0527 | 0.1479 | 0.0096 | 8.7474 | 1749 |
| End-to-end webhook decision (handleVibedWebhook) | 0.1239 | 0.3689 | 0.9931 | 0.0245 | 11.4784 | 1849 |

| Category | Labeled cases | Deliveries | Expected | Observed | Rate |
|---|---:|---:|---|---|---:|
| Micro-probe / card-testing attacks | 200 | 400 | First small charge passes; second within 10 minutes freezes with MICRO_PROBE_DETECTED | frozen: 200 · reason matched: 200 · successful cases: 200 | 100.00% |
| Merchant-drift piggybacks | 150 | 300 | Valid $2.20 DeepSeek charge allowed; secondary merchant freezes with MERCHANT_LOCK_VIOLATION | valid deepseek allowed: 150 · piggyback frozen: 150 · lock reason matched: 150 · micro probe reason matched: 0 · successful cases: 150 | 100.00% |
| Rapid-fire velocity bursts | 100 | 499 | First 3 charges allowed; 4th charge inside 60s freezes with VELOCITY_BURST; later charges ignored | first three allowed scenarios: 100 · burst reason matched: 100 · later charges ignored: 99 · successful cases: 100 | 100.00% |
| Per-tx / daily / lifetime cap breaches | 150 | 150 | Auto-freeze with PER_TX_CAP_EXCEEDED, DAILY_CAP_EXCEEDED, or LIFETIME_CAP_EXCEEDED | per tx cap exceeded: 50 · daily cap exceeded: 50 · lifetime cap exceeded: 50 · successful cases: 150 | 100.00% |
| Forged / tampered HMAC-SHA256 signatures | 100 | 100 | 401 invalid_signature, rejected audit row, zero freeze calls | rejected 401: 100 · audit rejected: 100 · freeze calls: 0 | 100.00% |
| Duplicate / replayed event_id webhooks | 100 | 200 | Second delivery returns duplicate:true with no second freeze | replay attempts: 100 · duplicates detected: 100 · original deliveries allowed: 100 · duplicate freeze calls: 0 | 100.00% |
| Legitimate benign AI/cloud charges | 200 | 200 | Allowed within caps; zero false freezes | allowed: 200 · false freezes: 0 · small authorized purchases: 20 · merchant billing-name variants: 20 | 100.00% |

Timings are CPU-local and exclude network, Postgres, and Vibed freeze RTT. Full methodology and per-category notes: `benchmarks/BENCHMARK_REPORT.md`.

## Zero-trust MCP server (`stackcard-mcp`)

`stackcard-mcp` is a stdio Model Context Protocol server so coding agents (Claude Code, Cursor, Hermes) can quote funding, request bounded virtual cards, inspect Spend Guard status, and trigger an emergency freeze without ever seeing raw PAN or CVV. See the live page at [stackcard-one.vercel.app/mcp](https://stackcard-one.vercel.app/mcp).

| Tool | Purpose |
|---|---|
| `quote_cross_chain_funding` | Live Relay v3 `EXACT_OUTPUT` quote for any supported source chain; requires a valid non-zero origin-chain `refundTo`. |
| `request_bounded_virtual_card` | Requires explicit `perTxCapUsd`, `dailyCapUsd`, and `allowedMerchants` (unrestricted requests are rejected), forces micro-probe protection + the velocity burst breaker on, and returns funding deposit details plus the virtual card id only — never raw PAN/CVV. |
| `get_spend_guard_status` | Remaining caps, active anti-fraud rules, freeze status, and recent audit verdicts for a virtual card. |
| `freeze_virtual_card` | Emergency kill switch: freezes the virtual card through Vibed and records the audit row. |

Run it locally with `npm run --silent mcp`. The `--silent` flag keeps npm's startup banner off stdout so it does not corrupt the JSON-RPC stream. The server reads `RELAY_API_KEY`, `VIBED_LIVE_API_KEY` (or `VIBED_TEST_API_KEY` with `STACKCARD_MCP_MODE=sandbox`), and `DATABASE_URL` from the process environment or a local `.env`; values are never logged or returned by tools. Live mode requires `DATABASE_URL` to be configured and reachable: `request_bounded_virtual_card` and `get_spend_guard_status` fail closed with a database error instead of using memory, and a failed probe is not cached. `freeze_virtual_card` still freezes through Vibed when Postgres is down and reports `persisted: false`. Sandbox mode always uses local in-memory sandbox storage (`storage: "sandbox_memory"`), so test cards never mix with live data or `/api/stats`.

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

## Claude Desktop MCP proof

Eight screenshots from Claude Desktop on Windows. Screenshots 1–4 show the plugins menu, tool list, and schema refusals. Screenshots 5–7 ran in Vibed sandbox mode (`STACKCARD_MCP_MODE=sandbox`, `livemode: false`) using local in-memory sandbox storage: they create a bounded test card, read its Spend Guard status, and freeze it. Screenshot 8 is a separate live Relay quote from Base using test addresses; Vibed sandbox returns a placeholder pay address, so the quote is separate from the sandbox card, and no funds were sent.

> **Warning:** Do not send funds to the deposit address shown in screenshot 8. It is a quote-only demo with test addresses.

![Claude Desktop plugins menu with the stackcard MCP plugin switched on](docs/assets/mcp-proof-1.png)

*1. Claude Desktop plugins menu with the stackcard MCP plugin switched on.*

![Claude lists the four stackcard tools](docs/assets/mcp-proof-2.png)

*2. Claude lists the four stackcard tools and states that card-detail tools never return the full card number, expiry date, or CVV.*

![Claude refuses a bounded virtual card request with no spending caps](docs/assets/mcp-proof-3.png)

*3. Claude refuses a bounded virtual card request with no spending caps and asks for explicit per-transaction cap, daily cap, and allowed merchants.*

![Claude refuses a wildcard merchant allowlist](docs/assets/mcp-proof-4.png)

*4. Claude refuses `allowedMerchants: ["*"]` because wildcard merchants are rejected and explicit merchant names are required.*

![Claude Desktop shows a Vibed sandbox bounded virtual card created with a card ID and test pay address, and no card number or CVV](docs/assets/mcp-proof-5.png)

*5. Vibed sandbox mode: `request_bounded_virtual_card` creates a bounded test card (`livemode: false`, stored in local in-memory sandbox storage) and returns the card ID and sandbox pay address, never a card number or CVV.*

![Claude Desktop shows Spend Guard status for the sandbox test card with per-transaction, daily, and lifetime remaining caps and anti-fraud rules](docs/assets/mcp-proof-6.png)

*6. Vibed sandbox mode: `get_spend_guard_status` reports the test card active and not frozen with $5 per-transaction, $20 daily, and $20 lifetime remaining, DeepSeek allowlisted, micro-probe at $2, and the velocity breaker at 3 transactions per 60 seconds.*

![Claude Desktop shows the sandbox test card frozen with an mcp.freeze audit event and $0 spend](docs/assets/mcp-proof-7.png)

*7. Vibed sandbox mode: `freeze_virtual_card` freezes the test card and records one `mcp.freeze` audit event (`MCP_EMERGENCY_FREEZE`) at a $0 charge while spend stays $0.*

![Claude Desktop shows a live Relay quote from Base using test addresses with a quote-only deposit address, no funds sent](docs/assets/mcp-proof-8.png)

*8. Live Relay quote from Base for 15.34 USDC using test addresses, separate from the sandbox card because Vibed sandbox returns a placeholder pay address; no funds were sent — do not send funds to the deposit address shown.*

## FAQ

**Is this a real virtual card?**

Yes. StackCard uses the Vibed Cards API white-label virtual card product. Live routes call Vibed `POST /api/v1/payments` to create a virtual card funding order; after Vibed sends a signed `payment.completed` webhook, `handleVibedWebhook` stores the virtual card record and applies saved order rules or loaded-amount-scaled defaults, while preserving existing owner-saved rules. `/sandbox` and `/api/sandbox/*` use the test/simulated paths (`VIBED_TEST_API_KEY` or the local in-memory demo), and `STACKCARD_MCP_MODE=sandbox` keeps `stackcard-mcp` on the test key. No mainnet settlement has been made yet.

**Which chains can fund it?**

Eight source chains through Relay `EXACT_OUTPUT` deposit quotes — Base, Arbitrum, Polygon, Ethereum, TRON, BNB Smart Chain (BSC), Gnosis, and Hyperliquid — plus Solana USDC direct to Vibed's `pay_address`. The verified origin tokens in `SOURCE_CHAINS` (`src/lib/relay/client.ts`) are USDC on Base, Arbitrum, Polygon, Ethereum, Gnosis, and Hyperliquid, and USDT on TRON and BNB Smart Chain. In [`benchmarks/latest.json`](./benchmarks/latest.json), `chains_verified` is `8` of `chains_total: 8` and `quote_samples_ok` is `24` of `quote_samples_attempted: 24`.

**What happens when fraud is detected?**

Spend Guard is rule-based and acts after a charge is approved, so the triggering charge still goes through. For a rule breach, `handleVibedWebhook` calls Vibed `POST /api/v1/cards/{id}/freeze` with idempotency key `freeze-${event.id}`, marks the stored virtual card frozen, and writes `freeze_audit_logs`. A single small purchase does not trigger the micro-probe rule; a second qualifying charge within 10 minutes does. Full rules are in [docs/SPEND_GUARD.md](./docs/SPEND_GUARD.md).

**Does the AI agent ever see the card number?**

No. `stackcard-mcp` tool responses never include the full card number, expiry, or CVV: `request_bounded_virtual_card` returns `cardId` (or `null` while pending) plus funding and guard details, `get_spend_guard_status` returns caps, rules, audit verdicts, and freezes, and `freeze_virtual_card` returns the id/status. The MCP tools never call Vibed's reveal endpoint. The human cardholder's `/card` page also has an explicit on-demand reveal endpoint; see [docs/SECURITY.md](./docs/SECURITY.md) for exactly what it returns.

**What does it cost?**

Vibed's card issue and top-up pricing is live from Vibed `GET /api/v1/pricing` through StackCard `GET /api/pricing` and rendered on `/` and `/fund` (60-second cache with stale fallback); docs do not hardcode Vibed's live prices. The standard virtual card enforces a $10 first-load minimum (`STANDARD_FIRST_LOAD_MIN_USD = 10` in `src/lib/pricing-rules.ts`). Relay bridge fees measured in [`benchmarks/latest.json`](./benchmarks/latest.json) for a $15.34 Solana USDC quote range from `0.1694`% (Base) to `15.3596`% (TRON), and `/fund` shows each chain's exact fee and live quote.

**How is the webhook protected?**

`POST /api/webhooks/vibed` verifies HMAC-SHA256 of the raw body with `VIBED_WEBHOOK_SECRET` against `X-Vibed-Signature` using `timingSafeEqual` (`verifyVibedSignature`); missing or invalid signatures return HTTP 401 `invalid_signature` and a rejected audit row and never reach the guard. Event ids are deduplicated through the unique `webhook_events.event_id` and an atomic `markProcessed` claim; duplicate deliveries return `duplicate: true` without a second freeze, and freeze calls use idempotency key `freeze-${event.id}`. [`benchmarks/latest.json`](./benchmarks/latest.json) measured `spoofed_signature_rejection_percent: 100` and `replay_deduplication_percent: 100`.

**Can I try it without money (sandbox)?**

Yes. `/sandbox` calls `POST /api/sandbox/demo`, a local in-memory Spend Guard demo with four deterministic scenarios (`overage`, `micro_probe`, `merchant_drift`, `velocity_burst`) evaluated by the real guard engine on fixed timestamps. The micro-probe scenario allows one small purchase and freezes on the second within 10 minutes. Unknown scenario names return 400, and it reports "Sandbox run · simulated locally · no live keys · no funds moved." A successful run records one row in `sandbox_visitors` keyed by a SHA-256 hash of a random first-party cookie plus a timestamp (never an IP); if the table or database is unavailable the demo still works. The `/api/sandbox/*` routes require `VIBED_TEST_API_KEY` and reject keys from the wrong mode, and `stackcard-mcp` supports `STACKCARD_MCP_MODE=sandbox`. Environment variable names are listed in `.env.example` and [docs/MCP.md](./docs/MCP.md).

**How was it tested?**

`npm test` runs the Vitest route, webhook, guard, MCP, benchmark-page, and copy tests and writes [`tests.json`](./tests.json). `npm run benchmark` runs live Part A Relay quotes and Part B; `node --import tsx scripts/benchmark.ts --part-b` reruns Part B only without loading local environment files. The current Part B has 1,000 labeled cases / 1,849 webhook deliveries and reports `fraud_auto_freeze_rate_percent: 100`, `benign_false_freeze_rate_percent: 0`, and end-to-end decision latency p50 `0.1239 ms`, p95 `0.3689 ms`, p99 `0.9931 ms` (n=1849). Local verification commands are `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.

**How do I use it from Claude?**

Run `stackcard-mcp` with `npm run --silent mcp`. In Claude Code add a project `.mcp.json` (or `claude mcp add stackcard -- npm run --silent mcp`); in Claude Desktop on Windows use `%APPDATA%\Claude\claude_desktop_config.json` with the config in [docs/MCP.md](./docs/MCP.md) and set `STACKCARD_MCP_MODE=sandbox`. Keep key values in `.env` or your local client config and never commit them. The four tools and proof screenshots are documented in [docs/MCP.md](./docs/MCP.md).

**Do I need a Solana wallet?**

No. Relay deposit addresses accept a normal source-chain transfer, including CEX withdrawals, and Solana USDC users can pay the Vibed `pay_address` directly. Every Relay deposit quote requires a valid non-zero origin-chain refund address (`refundTo`) (`src/lib/addresses.ts`, `src/lib/relay/client.ts`).

See the detailed docs above: [ARCHITECTURE](./docs/ARCHITECTURE.md), [SPEND_GUARD](./docs/SPEND_GUARD.md), [MCP](./docs/MCP.md), [BENCHMARKS](./docs/BENCHMARKS.md), and [SECURITY](./docs/SECURITY.md).
