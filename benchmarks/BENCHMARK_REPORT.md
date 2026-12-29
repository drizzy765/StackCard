# StackCard Benchmark Report

Generated: 2026-12-29T16:33:44.678Z

Reproduce: `npm run benchmark`

Environment: Node v22.23.5, linux/x64

All values in this report are measured during the run above. No numbers are fabricated; live Relay figures are real network measurements and Part B is a local CPU benchmark.

## Part A — Live 8-Chain Relay v3 Onboarding Benchmark

- Endpoint: `POST https://api.relay.link/quote/v3`
- Request: `EXACT_OUTPUT` → Solana USDC `$15.34` (15340000 base units)
- Refund policy: valid non-zero origin-chain refundTo required for every deposit-address quote
- Samples per chain: 3
- Overall status: **ok**
- Chains with a verified live quote: **8 / 8** (24 / 24 samples; 0 rate-limited)
- Live quote latency across successful samples: **p50 416.5579 ms · p95 810.0025 ms** (min 354.9492 ms · max 2084.9225 ms · n=24)
- Per-chain median latency: p50 416.3914 ms · p95 642.5836 ms (n=8)
- Fee methodology: effective_bridge_fee_percent = (Relay source amountUsd - Relay exact output amountUsd) / exact output amountUsd * 100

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

## Part B — 1,000-Case Adversarial Anti-Fraud & HMAC Webhook Stress Benchmark

- Labeled cases: **1,000**
- Total webhook deliveries through `handleVibedWebhook`: **1,849**
- Store: `MemoryWebhookStore`; freeze transport: in-process mock (no network) | freeze calls: 600
- Method: Each webhook is signed with HMAC-SHA256 and passed through handleVibedWebhook. Freeze transport is an in-process mock, so timings exclude network, Postgres, and Vibed freeze RTT. Decision latency is end-to-end handler time; guard engine latency is the handler's evaluateSpendGuard timing; HMAC latency is verifyVibedSignature timing recorded in the audit row.

### Headline metrics

| Metric | Measured | Result |
|---|---|---|
| Fraud auto-freeze rate | 100.00% | PASS |
| Benign false-freeze rate | 0.00% | PASS |
| Spoofed signature rejection | 100.00% | PASS |
| Replay deduplication | 100.00% | PASS |
| Decision latency p50 / p95 / p99 | 0.1239 ms / 0.3689 ms / 0.9931 ms | measured (n=1849) |

### Latency breakdown

| Stage | p50 (ms) | p95 (ms) | p99 (ms) | min (ms) | max (ms) | n |
|---|---:|---:|---:|---:|---:|---:|
| Spend Guard decision (guardDecisionMs) | 0.0174 | 0.0535 | 0.1649 | 0.0077 | 2.3638 | 1550 |
| HMAC-SHA256 verify (hmacVerifyMs) | 0.0208 | 0.0527 | 0.1479 | 0.0096 | 8.7474 | 1749 |
| End-to-end webhook decision (handleVibedWebhook) | 0.1239 | 0.3689 | 0.9931 | 0.0245 | 11.4784 | 1849 |

### Scenario breakdown

| Category | Labeled cases | Deliveries | Expected | Observed | Rate |
|---|---:|---:|---|---|---:|
| Micro-probe / card-testing attacks | 200 | 400 | Auto-freeze with MICRO_PROBE_DETECTED | frozen: 200 · reason matched: 200 · successful cases: 200 | 100.00% |
| Merchant-drift piggybacks | 150 | 300 | Valid $2.20 DeepSeek charge allowed; secondary merchant freezes with MERCHANT_LOCK_VIOLATION | valid deepseek allowed: 150 · piggyback frozen: 150 · lock reason matched: 150 · micro probe reason matched: 0 · successful cases: 150 | 100.00% |
| Rapid-fire velocity bursts | 100 | 499 | First 3 charges allowed; 4th charge inside 60s freezes with VELOCITY_BURST; later charges ignored | first three allowed scenarios: 100 · burst reason matched: 100 · later charges ignored: 99 · successful cases: 100 | 100.00% |
| Per-tx / daily / lifetime cap breaches | 150 | 150 | Auto-freeze with PER_TX_CAP_EXCEEDED, DAILY_CAP_EXCEEDED, or LIFETIME_CAP_EXCEEDED | per tx cap exceeded: 50 · daily cap exceeded: 50 · lifetime cap exceeded: 50 · successful cases: 150 | 100.00% |
| Forged / tampered HMAC-SHA256 signatures | 100 | 100 | 401 invalid_signature, rejected audit row, zero freeze calls | rejected 401: 100 · audit rejected: 100 · freeze calls: 0 | 100.00% |
| Duplicate / replayed event_id webhooks | 100 | 200 | Second delivery returns duplicate:true with no second freeze | replay attempts: 100 · duplicates detected: 100 · original deliveries allowed: 100 · duplicate freeze calls: 0 | 100.00% |
| Legitimate benign AI/cloud charges | 200 | 200 | Allowed within caps; zero false freezes | allowed: 200 · false freezes: 0 · small authorized charges: 20 · merchant name variants: 20 | 100.00% |

- **Micro-probe / card-testing attacks** — Each labeled attack is two matching $0.50-$1.99 charges from an unknown merchant 60 seconds apart; the first passes and the second freezes.
- **Merchant-drift piggybacks** — 150 scenarios x 2 deliveries (valid control + unauthorized secondary merchant; half at $0.62 and half at $3-$8).
- **Rapid-fire velocity bursts** — 100 bursts of 4-6 charges at $2.20 DeepSeek spaced 3s apart inside a 60s window.
- **Per-tx / daily / lifetime cap breaches** — 50 per-transaction, 50 daily, and 50 lifetime cap breaches; each expected reason matched exactly.
- **Forged / tampered HMAC-SHA256 signatures** — 50 tampered payloads with a stale signature and 50 payloads signed with a forged secret.
- **Duplicate / replayed event_id webhooks** — 100 replayed deliveries after 100 allowed original deliveries of the same event_id.
- **Legitimate benign AI/cloud charges** — 20 virtual cards x 10 charges across DeepSeek, Anthropic, Cursor, OpenAI, and Vercel; includes one $0.62 legitimate purchase per card and DEEPSEEK*API billing-name variants.

Part B invariants: **PASS** (all fraud scenarios auto-frozen: true; zero benign false freezes: true; all spoofed signatures rejected: true; all replays deduplicated: true; no unexpected freeze calls: true).

