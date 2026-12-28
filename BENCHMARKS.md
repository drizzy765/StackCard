# StackCard benchmarks

Two classes of numbers live here:

1. **Reproducible benchmark suite** — measured by `scripts/benchmark.ts` (`npm run benchmark`), which writes `benchmarks/latest.json` and `benchmarks/BENCHMARK_REPORT.md`.
2. **Production / mainnet proofs** — left as **TBD after real run**. Do not invent tx hashes or card ids.

## How to reproduce

```bash
npm run benchmark
```

The suite:

- **Part A** queries live Relay `POST /quote/v3` with `EXACT_OUTPUT` for `$15.34` Solana USDC across all 8 supported source chains (`Base`, `Arbitrum`, `Polygon`, `Ethereum`, `TRON`, `BNB`, `Gnosis`, `Hyperliquid`) using a valid non-zero origin-chain `refundTo`. It records real quote latency (`p50` / `p95`), exact source amount required, effective bridge fee %, and ETA, and reports explicit per-chain status if a chain rate-limits. Requires `RELAY_API_KEY`; when missing, Part A is skipped with an explicit status.
- **Part B** runs 1,000 labeled adversarial and benign webhook cases (1,649 deliveries) through the real constant-time HMAC-SHA256 verifier and Spend Guard engine: micro-probe attacks, merchant-drift piggybacks, velocity bursts, cap breaches, forged/tampered signatures, replayed `event_id` deliveries, and legitimate AI/cloud charges.

Latest measured tables are in [`benchmarks/BENCHMARK_REPORT.md`](./benchmarks/BENCHMARK_REPORT.md) and embedded in the README **Verified Benchmarks** section. Timings are CPU-local and exclude network, Postgres, and Vibed freeze RTT.

## Production proof slots

| Slot | Status |
|---|---|
| Live Vibed webhook RTT p50/p95/p99 | TBD after real run |
| Live freeze API latency after guard breach | TBD after real run |
| Time from source-chain deposit to Solana USDC settlement | TBD after real run |
| Mainnet Solscan tx hash | TBD after real run |
| Mainnet virtual card id | TBD after real run |
| Real-user virtual cards issued | TBD after real run |
