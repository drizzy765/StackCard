import { NextResponse } from "next/server";
import { evaluateSpendGuard } from "@/lib/guard/engine";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";

/**
 * Local 30-second sandbox demo helper. Uses in-memory state only.
 * Live Vibed simulation (`POST /sandbox/cards/{id}/transactions`) is wired on Day 4
 * once a vbd_test_ key is present. This route never touches vbd_live_.
 */
export async function POST() {
  const store = getRuntimeWebhookStore();
  const cardId = "pp_test_sandbox_demo";
  await store.seedCard({
    cardId,
    cumulativeSpendUsd: 0,
    frozen: false,
    rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
  });

  const decision = evaluateSpendGuard({
    rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
    priorCumulativeSpendUsd: 0,
    chargeUsd: 120,
    merchant: "CURSOR",
  });

  if (decision.action === "freeze") {
    await store.markFrozen(cardId);
    await store.recordFreeze({
      cardId,
      eventId: "sandbox-demo-runaway",
      reason: decision.reasons.join(","),
      chargeUsd: 120,
      projectedCumulativeUsd: decision.projectedCumulativeUsd,
      createdAt: new Date().toISOString(),
    });
  }

  return NextResponse.json({
    mode: "sandbox",
    livemode: false,
    demo: "runaway_cursor_gpu_overage",
    charge_usd: 120,
    decision,
    frozen: decision.action === "freeze",
    note: "Simulated locally with $0. Connect vbd_test_ on Day 4 to fire POST /sandbox/cards/{id}/transactions.",
  });
}
