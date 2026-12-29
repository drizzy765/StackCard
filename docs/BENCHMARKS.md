# Benchmarks

The reproducible benchmark suite is `scripts/benchmark.ts` (run with `npm run benchmark`). It writes:

- [`benchmarks/latest.json`](../benchmarks/latest.json) — machine-readable results.
- [`benchmarks/BENCHMARK_REPORT.md`](../benchmarks/BENCHMARK_REPORT.md) — generated Markdown report.

Latest generated timestamp from `benchmarks/latest.json`: **`2026-12-29T16:33:44.678Z`**. Reported environment: Node `v22.23.5`, platform `linux`, arch `x64`. Part A still contains the live Relay measurement from `2026-12-28T19:11:15.619Z`; only Part B was rerun.

## How to rerun

```bash
npm run benchmark
```

To refresh Part B only while preserving the saved Part A result and avoiding local environment files, run:

```bash
node --import tsx scripts/benchmark.ts --part-b
```

- **Part A** makes live Relay v3 network requests and requires `RELAY_API_KEY` in the environment or local `.env` (see `.env.example`). If the key is missing or still a placeholder, Part A is marked `skipped` with the explicit reason `RELAY_API_KEY is not configured or is still a placeholder; no live Relay requests were sent.` No secrets are printed or written to the reports.
- **Part B** runs locally with `MemoryWebhookStore` and an in-process freeze mock. It needs no external service and no live keys.
- `npm test` is separate: it runs the Vitest suite and writes the test count/date to `tests.json` (see `package.json`). It does not regenerate `benchmarks/latest.json`.

Timings are CPU-local and exclude network, Postgres, and Vibed freeze RTT.

## Part A — live cross-chain funding quotes

**What it measures:** live Relay v3 `EXACT_OUTPUT` deposit-address quotes to deliver `$15.34` of Solana USDC across all eight supported source chains, with a valid non-zero origin-chain `refundTo` for each chain. It records HTTP status, per-chain latency (3 samples per chain), source amount required, exact receive amount, effective bridge fee %, ETA, and request id.

- Endpoint: `https://api.relay.link/quote/v3`
- Status: `ok` (`skip_reason: null`), `relay_api_key_configured: true`
- Request: `trade_type: "EXACT_OUTPUT"`, `strict: true`, destination chain `Solana`, destination currency `USDC`, `amount_usd: 15.34`, `amount_base_units: "15340000"`, `samples_per_chain: 3`
- Chains requested: `base`, `arbitrum`, `polygon`, `ethereum`, `tron`, `bsc`, `gnosis`, `hyperliquid`
- Fee methodology (exact string from JSON): `effective_bridge_fee_percent = (Relay source amountUsd - Relay exact output amountUsd) / exact output amountUsd * 100`

### Part A summary (exact values)

| Field | Value |
|---|---:|
| `chains_total` | 8 |
| `chains_verified` | 8 |
| `chains_fully_verified` | 8 |
| `quote_samples_attempted` | 24 |
| `quote_samples_ok` | 24 |
| `rate_limited_samples` | 0 |
| `quote_latency_ms.n` | 24 |
| `quote_latency_ms.min_ms` | 354.9492 |
| `quote_latency_ms.p50_ms` | 416.5579 |
| `quote_latency_ms.p95_ms` | 810.0025 |
| `quote_latency_ms.p99_ms` | 2084.9225 |
| `quote_latency_ms.max_ms` | 2084.9225 |
| `quote_latency_ms.mean_ms` | 551.5273 |
| `chain_median_latency_ms.n` | 8 |
| `chain_median_latency_ms.min_ms` | 392.449 |
| `chain_median_latency_ms.p50_ms` | 416.3914 |
| `chain_median_latency_ms.p95_ms` | 642.5836 |
| `chain_median_latency_ms.p99_ms` | 642.5836 |
| `chain_median_latency_ms.max_ms` | 642.5836 |
| `chain_median_latency_ms.mean_ms` | 469.3324 |

### Part A per-chain results (exact values)

Every chain had `status: "verified"`, `http_status: 200`, `samples_attempted: 3`, `samples_ok: 3`, `rate_limited_samples: 0`, `error: null`, `eta_seconds: 1`, and exact receive `15.34` (`base_units: "15340000"`). `latency_ms` equals `latency_p50_ms` for each chain in this run.

| Chain (`name`) | `chain_id` | Token | `latency_ms` / p50 | p95 | Source amount (`formatted` symbol) | Source USD | Exact receive USD | `effective_bridge_fee_percent` |
|---|---:|---|---:|---:|---|---:|---:|---:|
| Base (`base`) | 8453 | USDC | 392.449 | 2084.9225 | 15.366097 USDC | 15.363116 | 15.337131 | 0.1694 |
| Arbitrum (`arbitrum`) | 42161 | USDC | 411.4899 | 472.8739 | 15.369548 USDC | 15.366828 | 15.337131 | 0.1936 |
| Polygon (`polygon`) | 137 | USDC | 416.3914 | 418.6731 | 15.367446 USDC | 15.364373 | 15.337009 | 0.1784 |
| Ethereum (`ethereum`) | 1 | USDC | 468.7283 | 693.5058 | 16.094502 USDC | 16.091283 | 15.336088 | 4.9243 |
| TRON (`tron`) | 728126428 | USDT | 411.9454 | 671.5018 | 17.711559 USDT | 17.691651 | 15.336088 | 15.3596 |
| BNB (`bsc`) | 56 | USDT | 594.5135 | 636.551 | 15.397941639546139908 USDT | 15.381404 | 15.336963 | 0.2898 |
| Gnosis (`gnosis`) | 100 | USDC | 416.5579 | 457.8064 | 15.401468 USDC | 15.398388 | 15.336932 | 0.4007 |
| Hyperliquid (`hyperliquid`) | 1337 | USDC | 642.5836 | 810.0025 | 16.366188 USDC | 16.363146 | 15.337208 | 6.6892 |

## Part B — fraud and webhook harness

**What it measures:** 1,000 labeled adversarial and benign cases (1,849 webhook deliveries) processed through the real constant-time HMAC-SHA256 verifier (`verifyVibedSignature`) and Spend Guard engine (`handleVibedWebhook` → `evaluateSpendGuard`). Freeze transport is an in-process mock. It measures whether fraud is auto-frozen, whether benign charges stay unfrozen, whether forged signatures are rejected, whether replay deliveries are deduplicated, and the latency of HMAC verification, guard decisions, and end-to-end handler decisions.

- `labeled_cases_total`: 1000
- `webhook_deliveries_total`: 1849
- `freeze_calls_total`: 600
- `store`: `MemoryWebhookStore`
- Methodology (exact string from JSON): `Each webhook is signed with HMAC-SHA256 and passed through handleVibedWebhook. Freeze transport is an in-process mock, so timings exclude network, Postgres, and Vibed freeze RTT. Decision latency is end-to-end handler time; guard engine latency is the handler's evaluateSpendGuard timing; HMAC latency is verifyVibedSignature timing recorded in the audit row.`

### Part B metrics (exact values)

| Metric | Value |
|---|---:|
| `fraud_auto_freeze_rate_percent` | 100 |
| `benign_false_freeze_rate_percent` | 0 |
| `spoofed_signature_rejection_percent` | 100 |
| `replay_deduplication_percent` | 100 |
| `engine_decision_samples` | 1550 |
| `hmac_verify_samples` | 1749 |

| Latency series (ms) | n | min | p50 | p95 | p99 | max | mean |
|---|---:|---:|---:|---:|---:|---:|---:|
| `decision_latency_ms` | 1849 | 0.0245 | 0.1239 | 0.3689 | 0.9931 | 11.4784 | 0.1938 |
| `guard_engine_latency_ms` | 1550 | 0.0077 | 0.0174 | 0.0535 | 0.1649 | 2.3638 | 0.0260 |
| `hmac_verify_latency_ms` | 1749 | 0.0096 | 0.0208 | 0.0527 | 0.1479 | 8.7474 | 0.0362 |

### Part B categories (exact values)

| Category | `labeled_cases` | `deliveries` | `success_count` | `rate_percent` | Expected |
|---|---:|---:|---:|---:|---|
| `micro_probe` — Micro-probe / card-testing attacks | 200 | 400 | 200 | 100 | First small charge passes; second within 10 minutes freezes with `MICRO_PROBE_DETECTED` |
| `merchant_drift` — Merchant-drift piggybacks | 150 | 300 | 150 | 100 | Valid $2.20 DeepSeek charge allowed; secondary merchant freezes with `MERCHANT_LOCK_VIOLATION` |
| `velocity_burst` — Rapid-fire velocity bursts | 100 | 499 | 100 | 100 | First 3 charges allowed; 4th charge inside 60s freezes with `VELOCITY_BURST`; later charges ignored |
| `cap_breaches` — Per-tx / daily / lifetime cap breaches | 150 | 150 | 150 | 100 | Auto-freeze with `PER_TX_CAP_EXCEEDED`, `DAILY_CAP_EXCEEDED`, or `LIFETIME_CAP_EXCEEDED` |
| `forged_hmac` — Forged / tampered HMAC-SHA256 signatures | 100 | 100 | 100 | 100 | 401 invalid_signature, rejected audit row, zero freeze calls |
| `replay` — Duplicate / replayed event_id webhooks | 100 | 200 | 100 | 100 | Second delivery returns `duplicate:true` with no second freeze |
| `benign` — Legitimate benign AI/cloud charges | 200 | 200 | 200 | 100 | Allowed within caps; zero false freezes |

Observed counts per category (exact):

- `micro_probe`: `frozen: 200`, `reason_matched: 200`, `successful_cases: 200`.
- `merchant_drift`: `valid_deepseek_allowed: 150`, `piggyback_frozen: 150`, `lock_reason_matched: 150`, `micro_probe_reason_matched: 0`, `successful_cases: 150`.
- `velocity_burst`: `first_three_allowed_scenarios: 100`, `burst_reason_matched: 100`, `later_charges_ignored: 99`, `successful_cases: 100`.
- `cap_breaches`: `per_tx_cap_exceeded: 50`, `daily_cap_exceeded: 50`, `lifetime_cap_exceeded: 50`, `successful_cases: 150`.
- `forged_hmac`: `rejected_401: 100`, `audit_rejected: 100`, `freeze_calls: 0`.
- `replay`: `replay_attempts: 100`, `duplicates_detected: 100`, `original_deliveries_allowed: 100`, `duplicate_freeze_calls: 0`.
- `benign`: `allowed: 200`, `false_freezes: 0`, `small_authorized_charges: 20`, `merchant_name_variants: 20`.

Category notes from `benchmarks/latest.json`:

- `micro_probe`: `Each labeled attack is two matching $0.50-$1.99 charges from an unknown merchant 60 seconds apart; the first passes and the second freezes.`
- `merchant_drift`: `150 scenarios x 2 deliveries (valid control + unauthorized secondary merchant; half at $0.62 and half at $3-$8).`
- `velocity_burst`: `100 bursts of 4-6 charges at $2.20 DeepSeek spaced 3s apart inside a 60s window.`
- `cap_breaches`: `50 per-transaction, 50 daily, and 50 lifetime cap breaches; each expected reason matched exactly.`
- `forged_hmac`: `50 tampered payloads with a stale signature and 50 payloads signed with a forged secret.`
- `replay`: `100 replayed deliveries after 100 allowed original deliveries of the same event_id.`
- `benign`: `20 virtual cards x 10 charges across DeepSeek, Anthropic, Cursor, OpenAI, and Vercel; includes one $0.62 legitimate purchase per card and DEEPSEEK*API billing-name variants.`

### Invariants (exact values)

```json
{
  "all_fraud_scenarios_auto_frozen": true,
  "zero_benign_false_freezes": true,
  "all_spoofed_signatures_rejected": true,
  "all_replays_deduplicated": true,
  "no_unexpected_freeze_calls": true,
  "pass": true
}
```

## Not yet measured

Production/mainnet proof slots (live Vibed webhook RTT, live freeze API latency, source-chain deposit to Solana settlement time, mainnet Solscan transaction hash, mainnet virtual card id, real-user virtual card issuance) have no measurements yet: **no mainnet settlement has been made yet**. Do not invent tx hashes or virtual card ids; the numbers above are limited to what `benchmarks/latest.json` measured.
