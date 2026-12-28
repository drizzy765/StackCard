import { describe, expect, it, vi } from "vitest";
import { MemoryWebhookStore } from "@/lib/webhooks/store";
import { handleVibedWebhook } from "@/lib/webhooks/handler";
import { hmacHex } from "./helpers/sign";

const SECRET = "whsec_stackcard_test_secret";

function signed(event: object) {
  const rawBody = JSON.stringify(event);
  return { rawBody, signature: hmacHex(rawBody, SECRET) };
}

describe("Webhook replay idempotency and runaway auto-freeze", () => {
  it("rejects a tampered webhook with 401 and does not freeze", async () => {
    const store = new MemoryWebhookStore();
    store.seedCard({
      cardId: "pp_test_guard",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
    });
    const freezeCard = vi.fn(async () => undefined);
    const event = {
      id: "evt_tamper",
      type: "card.transaction",
      created_at: "2026-12-27T12:00:00.000Z",
      data: {
        card_id: "pp_test_guard",
        amount_usd: -120,
        merchant: "CURSOR",
        status: "success",
      },
    };
    const { rawBody, signature } = signed(event);
    const result = await handleVibedWebhook({
      rawBody: rawBody.replace("CURSOR", "VAST"),
      signature,
      secret: SECRET,
      store,
      freezeCard,
    });
    expect(result.status).toBe(401);
    expect(freezeCard).not.toHaveBeenCalled();
  });

  it("auto-freezes a $120 runaway charge and records an audit event", async () => {
    const store = new MemoryWebhookStore();
    store.seedCard({
      cardId: "pp_test_guard",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
    });
    const freezeCard = vi.fn(async () => undefined);
    const { rawBody, signature } = signed({
      id: "evt_runaway_1",
      type: "card.transaction",
      created_at: "2026-12-27T12:00:00.000Z",
      data: {
        card_id: "pp_test_guard",
        amount_usd: -120,
        merchant: "CURSOR",
        status: "success",
      },
    });

    const result = await handleVibedWebhook({
      rawBody,
      signature,
      secret: SECRET,
      store,
      freezeCard,
    });

    expect(result.status).toBe(200);
    expect(result.body.frozen).toBe(true);
    expect(freezeCard).toHaveBeenCalledTimes(1);
    expect(freezeCard).toHaveBeenCalledWith("pp_test_guard", "freeze-evt_runaway_1");
    expect(store.auditLog).toHaveLength(1);
    expect(store.auditLog[0]?.reason).toMatch(/LIFETIME_CAP_EXCEEDED|PER_TX_CAP_EXCEEDED/);
  });

  it("treats a duplicate event id as an idempotent replay with no second freeze", async () => {
    const store = new MemoryWebhookStore();
    store.seedCard({
      cardId: "pp_test_guard",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
    });
    const freezeCard = vi.fn(async () => undefined);
    const payload = signed({
      id: "evt_replay_1",
      type: "card.transaction",
      created_at: "2026-12-27T12:00:00.000Z",
      data: {
        card_id: "pp_test_guard",
        amount_usd: -120,
        merchant: "RUNPOD",
        status: "success",
      },
    });

    const first = await handleVibedWebhook({
      ...payload,
      secret: SECRET,
      store,
      freezeCard,
    });
    const second = await handleVibedWebhook({
      ...payload,
      secret: SECRET,
      store,
      freezeCard,
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(freezeCard).toHaveBeenCalledTimes(1);
    expect(store.processedCount).toBe(1);
  });

  it("replays 50 duplicate deliveries with a 100% deduplication rate", async () => {
    const store = new MemoryWebhookStore();
    store.seedCard({
      cardId: "pp_test_guard",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 25, singleChargeLimitUsd: 21 },
    });
    const freezeCard = vi.fn(async () => undefined);
    const payload = signed({
      id: "evt_replay_batch",
      type: "card.transaction",
      created_at: "2026-12-27T12:00:00.000Z",
      data: {
        card_id: "pp_test_guard",
        amount_usd: -9.2,
        merchant: "XAI",
        status: "success",
      },
    });

    let duplicates = 0;
    for (let i = 0; i < 50; i += 1) {
      const result = await handleVibedWebhook({
        ...payload,
        secret: SECRET,
        store,
        freezeCard,
      });
      if (result.body.duplicate) duplicates += 1;
    }

    expect(store.processedCount).toBe(1);
    expect(duplicates).toBe(49);
    expect(freezeCard).not.toHaveBeenCalled();
  });
});
