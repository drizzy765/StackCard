# StackCard benchmarks

Two classes of numbers live here:

1. **Local harness runs** — measured on this machine by `scripts/benchmark-guard.ts`.
2. **Production / mainnet** — left as **TBD after real run**. Do not invent latency, tx hashes, or card ids.

## How to reproduce

```bash
npx tsx scripts/benchmark-guard.ts
```

The harness:

- Signs 1,000 synthetic `card.transaction` webhook bodies with HMAC-SHA256.
- Times constant-time signature verification plus the Auto-Freeze Guard decision.
- Replays one event 1,000 times and requires a **100%** duplicate-dedup rate after the first delivery.

## Local harness run

Observed on 27 Dec 2026 during repository skeleton verification (`npx tsx scripts/benchmark-guard.ts`):

| Metric | Observed local value |
|---|---|
| Events | 1,000 |
| HMAC-SHA256 + guard decision p50 | 0.0082 ms |
| HMAC-SHA256 + guard decision p95 | 0.0116 ms |
| HMAC-SHA256 + guard decision p99 | 0.0296 ms |
| HMAC-SHA256 + guard decision min | 0.0061 ms |
| HMAC-SHA256 + guard decision max | 0.3008 ms |
| Replay attempts | 1,000 |
| Duplicate deliveries detected | 999 |
| Deduplication rate | 100% (`1`) |
| Freeze calls during under-cap run | 0 |

These figures are CPU-local and exclude network, Postgres, and Vibed freeze RTT.

Raw harness output from that run:

```json
{
  "label": "local harness run",
  "generated_at": "2026-12-27T22:51:02.268Z",
  "event_count": 1000,
  "hmac_sha256_plus_guard_decision": {
    "n": 1000,
    "p50_ms": 0.0082,
    "p95_ms": 0.0116,
    "p99_ms": 0.0296,
    "min_ms": 0.0061,
    "max_ms": 0.3008
  },
  "idempotent_replay": {
    "first_delivery_counted_as_unique": true,
    "duplicate_deliveries": 999,
    "replay_attempts": 1000,
    "deduplication_rate": 1,
    "required_rate": 1
  },
  "freeze_calls_during_under_cap_run": 0,
  "processed_unique_events": 1001
}
```

## Production proof slots

| Slot | Status |
|---|---|
| Live Vibed webhook RTT p50/p95/p99 | TBD after real run |
| Live freeze API latency after guard breach | TBD after real run |
| Relay quote latency by source chain | TBD after real run |
| Time from source-chain deposit to Solana USDC settlement | TBD after real run |
| Mainnet Solscan tx hash | TBD after real run |
| Mainnet virtual card id | TBD after real run |
| Real-user virtual cards issued | TBD after real run |
