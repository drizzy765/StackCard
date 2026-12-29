import { NextResponse } from "next/server";
import { evaluateSpendGuard } from "@/lib/guard/engine";
import { DEFAULT_GUARD_RULES } from "@/lib/guard/rules";
import { MemoryWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";

/**
 * Local sandbox demo helper. Uses in-memory state only and never touches
 * live credentials, Postgres, or funds.
 */
export async function POST() {
  const store = new MemoryWebhookStore();
  const cardId = "pp_test_sandbox_demo";
  const rules = {
    cumulativeCapUsd: DEFAULT_GUARD_RULES.cumulativeCapUsd,
    singleChargeLimitUsd: DEFAULT_GUARD_RULES.singleChargeLimitUsd,
  };
  const priorCumulativeSpendUsd = 100;
  await store.seedCard({
    cardId,
    cumulativeSpendUsd: priorCumulativeSpendUsd,
    frozen: false,
    rules,
  });

  const decision = evaluateSpendGuard({
    rules,
    priorCumulativeSpendUsd,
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
    storage: "sandbox_memory",
    demo: "runaway_cursor_gpu_overage",
    charge_usd: 120,
    limits: {
      perChargeCapUsd: rules.singleChargeLimitUsd,
      lifetimeCapUsd: rules.cumulativeCapUsd,
    },
    decision,
    frozen: decision.action === "freeze",
    note: "Sandbox run · simulated locally · no live keys · no funds moved.",
  });
}
