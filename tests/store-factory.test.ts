import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MemoryWebhookStore,
  PostgresWebhookStore,
  createWebhookStore,
  getRuntimeWebhookStore,
  resetRuntimeWebhookStore,
} from "@/lib/webhooks/store";
import { splitSqlStatements } from "../scripts/db-migrate";

afterEach(() => {
  vi.unstubAllEnvs();
  resetRuntimeWebhookStore();
});

describe("webhook store factory", () => {
  it("chooses MemoryWebhookStore when DATABASE_URL is unset or blank", () => {
    expect(createWebhookStore({})).toBeInstanceOf(MemoryWebhookStore);
    expect(createWebhookStore({ DATABASE_URL: "" })).toBeInstanceOf(MemoryWebhookStore);
    expect(createWebhookStore({ DATABASE_URL: "   " })).toBeInstanceOf(MemoryWebhookStore);
  });

  it("chooses PostgresWebhookStore when DATABASE_URL is set", () => {
    const store = createWebhookStore({
      DATABASE_URL: "postgres://user:pass@ep-test.us-east-1.aws.neon.tech/neondb?sslmode=require",
    });
    expect(store).toBeInstanceOf(PostgresWebhookStore);
    expect(store).not.toBeInstanceOf(MemoryWebhookStore);
  });

  it("getRuntimeWebhookStore follows process.env.DATABASE_URL", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(getRuntimeWebhookStore()).toBeInstanceOf(MemoryWebhookStore);

    vi.stubEnv("DATABASE_URL", "postgres://user:pass@ep-test.neon.tech/neondb");
    expect(getRuntimeWebhookStore()).toBeInstanceOf(PostgresWebhookStore);

    vi.stubEnv("DATABASE_URL", "");
    expect(getRuntimeWebhookStore()).toBeInstanceOf(MemoryWebhookStore);
  });

  it("MemoryWebhookStore persists funding intents, bridge quotes, cards, and freeze audit", async () => {
    const store = new MemoryWebhookStore();
    const intent = await store.upsertPaymentIntent({
      idempotencyKey: "idem-persist-1",
      vibedPaymentId: "pay_persist_1",
      mode: "live",
      cardType: "online",
      amountUsd: 25,
      payAmount: 36.1,
      payAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      status: "waiting",
      expiresAt: "2026-12-29T10:00:00.000Z",
      clientRef: "user_persist",
    });
    expect(intent.id).toBeTruthy();
    expect((await store.getPaymentIntentByVibedId("pay_persist_1"))?.id).toBe(intent.id);
    expect(
      (await store.getPaymentIntentByPayAddress("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"))
        ?.idempotencyKey,
    ).toBe("idem-persist-1");

    await store.updatePaymentIntent({ vibedPaymentId: "pay_persist_1", status: "completed" });
    expect((await store.getPaymentIntentByVibedId("pay_persist_1"))?.status).toBe("completed");

    const quote = await store.upsertBridgeQuote({
      paymentIntentId: intent.id,
      sourceChain: "base",
      relayRequestId: "relay_req_1",
      depositAddress: "0xdeposit",
      destinationMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      amountBaseUnits: "36100000",
    });
    expect(quote.status).toBe("quoted");
    await store.updateBridgeQuoteStatusByDepositAddress("0xdeposit", {
      status: "settled",
      solanaTxSignature: "sol_sig_1",
    });
    const updatedQuote = await store.getBridgeQuoteByPaymentIntentId(intent.id);
    expect(updatedQuote?.status).toBe("settled");
    expect(updatedQuote?.solanaTxSignature).toBe("sol_sig_1");

    const cardState = await store.setRules("pp_persist_card", {
      cumulativeCapUsd: 200,
      singleChargeLimitUsd: 25,
      dailyCapUsd: 50,
      merchantAllowlist: ["OpenAI"],
      merchantBlocklist: ["Stake"],
      categoryAllowlist: ["software"],
      categoryBlocklist: ["gambling"],
      autoFreeze: false,
    });
    expect(cardState.rules.autoFreeze).toBe(false);
    await store.upsertCardRecord({
      vibedCardId: "pp_persist_card",
      mode: "live",
      cardType: "standard",
      status: "active",
      frozen: true,
    });
    expect((await store.getCard("pp_persist_card"))?.frozen).toBe(true);

    await store.recordFreeze({
      cardId: "pp_persist_card",
      eventId: "evt_freeze_persist_1",
      reason: "daily_cap",
      chargeUsd: 120,
      projectedCumulativeUsd: 120,
      createdAt: "2026-12-28T10:00:00.000Z",
    });
    await store.recordFreeze({
      cardId: "pp_persist_card",
      eventId: "evt_freeze_persist_1",
      reason: "daily_cap",
      chargeUsd: 120,
      projectedCumulativeUsd: 120,
      createdAt: "2026-12-28T10:00:01.000Z",
    });
    expect(await store.listFreezeAudit("pp_persist_card")).toHaveLength(1);
  });

  it("MemoryWebhookStore persists anti-fraud rules, velocity timestamps, and pending guards", async () => {
    const store = new MemoryWebhookStore();
    const rules = {
      cumulativeCapUsd: 200,
      singleChargeLimitUsd: 25,
      dailyCapUsd: 50,
      merchantAllowlist: ["DeepSeek"],
      merchantBlocklist: [],
      categoryAllowlist: [],
      categoryBlocklist: [],
      microProbeProtection: true,
      microProbeThresholdUsd: 1.75,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 4,
      velocityWindowSec: 45,
    };
    await store.setRules("pp_antifraud_store", rules);
    const loaded = await store.getCard("pp_antifraud_store");
    expect(loaded?.rules).toMatchObject({
      microProbeProtection: true,
      microProbeThresholdUsd: 1.75,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 4,
      velocityWindowSec: 45,
    });

    await store.recordTransactionTimestamp("pp_antifraud_store", 1_000);
    await store.recordTransactionTimestamp("pp_antifraud_store", 2_000);
    expect((await store.getCard("pp_antifraud_store"))?.recentTransactionTimestamps).toEqual([
      1_000, 2_000,
    ]);

    await store.setPendingGuardRules("pay_pending_1", rules);
    expect(await store.getPendingGuardRules("pay_pending_1")).toMatchObject({
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 4,
    });
    await store.deletePendingGuardRules("pay_pending_1");
    expect(await store.getPendingGuardRules("pay_pending_1")).toBeNull();
  });
});

describe("db migration script helpers", () => {
  it("splits SQL migrations into idempotent statements", () => {
    const statements = splitSqlStatements(`
      -- comment
      CREATE TABLE IF NOT EXISTS example (id text);
      ALTER TABLE example ADD COLUMN IF NOT EXISTS auto_freeze boolean DEFAULT true;
    `);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/CREATE TABLE IF NOT EXISTS example/);
    expect(statements[1]).toMatch(/auto_freeze/);
  });
});
