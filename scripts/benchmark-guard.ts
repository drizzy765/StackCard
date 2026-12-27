import { performance } from "node:perf_hooks";
import { evaluateSpendGuard } from "../src/lib/guard/engine";
import { handleVibedWebhook } from "../src/lib/webhooks/handler";
import { MemoryWebhookStore } from "../src/lib/webhooks/store";
import { signVibedPayload, verifyVibedSignature } from "../src/lib/vibed/webhook";

const SECRET = "whsec_benchmark_local_only";
const EVENT_COUNT = 1000;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50_ms: Number(percentile(sorted, 50).toFixed(4)),
    p95_ms: Number(percentile(sorted, 95).toFixed(4)),
    p99_ms: Number(percentile(sorted, 99).toFixed(4)),
    min_ms: Number((sorted[0] ?? 0).toFixed(4)),
    max_ms: Number((sorted[sorted.length - 1] ?? 0).toFixed(4)),
  };
}

async function main() {
  const hmacAndGuard: number[] = [];
  const store = new MemoryWebhookStore();
  store.seedCard({
    cardId: "pp_bench",
    cumulativeSpendUsd: 0,
    frozen: false,
    rules: { cumulativeCapUsd: 10_000, singleChargeLimitUsd: 500 },
  });

  let freezeCalls = 0;
  const freezeCard = async () => {
    freezeCalls += 1;
  };

  for (let i = 0; i < EVENT_COUNT; i += 1) {
    const rawBody = JSON.stringify({
      id: `evt_bench_${i}`,
      type: "card.transaction",
      created_at: "2026-12-27T12:00:00.000Z",
      data: {
        card_id: "pp_bench",
        amount_usd: -(5 + (i % 7)),
        merchant: i % 2 === 0 ? "CURSOR" : "OPENAI",
        status: "success",
      },
    });
    const signature = signVibedPayload(rawBody, SECRET);
    const start = performance.now();
    const ok = verifyVibedSignature(rawBody, signature, SECRET);
    if (!ok) {
      throw new Error("benchmark HMAC verification failed");
    }
    evaluateSpendGuard({
      rules: { cumulativeCapUsd: 10_000, singleChargeLimitUsd: 500 },
      priorCumulativeSpendUsd: i,
      chargeUsd: 5 + (i % 7),
      merchant: "CURSOR",
    });
    hmacAndGuard.push(performance.now() - start);

    await handleVibedWebhook({
      rawBody,
      signature,
      secret: SECRET,
      store,
      freezeCard,
    });
  }

  const replayPayload = JSON.stringify({
    id: "evt_bench_replay",
    type: "card.transaction",
    created_at: "2026-12-27T12:00:00.000Z",
    data: {
      card_id: "pp_bench",
      amount_usd: -9.2,
      merchant: "XAI",
      status: "success",
    },
  });
  const replaySig = signVibedPayload(replayPayload, SECRET);
  let duplicates = 0;
  const replayAttempts = 1000;
  for (let i = 0; i < replayAttempts; i += 1) {
    const result = await handleVibedWebhook({
      rawBody: replayPayload,
      signature: replaySig,
      secret: SECRET,
      store,
      freezeCard,
    });
    if (result.body.duplicate) duplicates += 1;
  }

  const uniqueReplayHandled = replayAttempts - duplicates;
  const dedupRate = duplicates / (replayAttempts - 1);

  const report = {
    label: "local harness run",
    generated_at: new Date().toISOString(),
    event_count: EVENT_COUNT,
    hmac_sha256_plus_guard_decision: summarize(hmacAndGuard),
    idempotent_replay: {
      first_delivery_counted_as_unique: uniqueReplayHandled === 1,
      duplicate_deliveries: duplicates,
      replay_attempts: replayAttempts,
      deduplication_rate: Number(dedupRate.toFixed(4)),
      required_rate: 1,
    },
    freeze_calls_during_under_cap_run: freezeCalls,
    processed_unique_events: store.processedCount,
  };

  if (report.idempotent_replay.deduplication_rate !== 1) {
    console.error(JSON.stringify(report, null, 2));
    throw new Error("Idempotent replay deduplication rate must be 100%");
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
