import { describe, expect, it, vi } from "vitest";
import { evaluateSpendGuard, type GuardRules } from "@/lib/guard/engine";
import { parseGuardRulesInput } from "@/lib/guard/rules";
import { handleVibedWebhook } from "@/lib/webhooks/handler";
import { MemoryWebhookStore } from "@/lib/webhooks/store";
import { hmacHex } from "./helpers/sign";

const BASE_RULES: GuardRules = {
  cumulativeCapUsd: 200,
  singleChargeLimitUsd: 25,
  dailyCapUsd: 50,
  merchantAllowlist: [],
  merchantBlocklist: [],
  categoryAllowlist: [],
  categoryBlocklist: [],
};

const SECRET = "whsec_antifraud_test_secret";
const T0 = Date.parse("2026-12-28T12:00:00.000Z");

function txEvent(
  id: string,
  data: Record<string, unknown>,
): { rawBody: string; signature: string } {
  const rawBody = JSON.stringify({
    id,
    type: "card.transaction",
    created_at: "2026-12-28T12:00:00.000Z",
    livemode: true,
    data: {
      card_id: "pp_antifraud",
      status: "success",
      ...data,
    },
  });
  return { rawBody, signature: hmacHex(rawBody, SECRET) };
}

describe("anti-fraud detector 1: micro-probe / card-testing", () => {
  it("allows one small unknown purchase and freezes the second within ten minutes", () => {
    const rules = { ...BASE_RULES, microProbeThresholdUsd: 2 };
    const first = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 0.62,
      merchant: "LuckySpin",
      nowMs: T0,
    });
    expect(first.action).toBe("allow");
    const second = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 0.62,
      merchant: "LuckySpin",
      recentMicroProbeTimestamps: [T0],
      nowMs: T0 + 60_000,
    });
    expect(second.action).toBe("freeze");
    expect(second.reasons).toContain("MICRO_PROBE_DETECTED");
  });

  it("freezes at the default $2.00 threshold and allows $2.01", () => {
    const probe = evaluateSpendGuard({
      rules: { ...BASE_RULES },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.0,
      merchant: "UnknownVendor",
      recentMicroProbeTimestamps: [T0 - 1],
      nowMs: T0,
    });
    expect(probe.action).toBe("freeze");
    expect(probe.reasons).toEqual(["MICRO_PROBE_DETECTED"]);

    const justAbove = evaluateSpendGuard({
      rules: { ...BASE_RULES },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.01,
      merchant: "UnknownVendor",
    });
    expect(justAbove.action).toBe("allow");
    expect(justAbove.reasons).toEqual([]);
  });

  it("allows a small charge from an allowlisted merchant (case-insensitive)", () => {
    const decision = evaluateSpendGuard({
      rules: {
        ...BASE_RULES,
        merchantAllowlist: ["OpenAI", "Anthropic", "DeepSeek"],
      },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 0.99,
      merchant: "  openai ",
    });
    expect(decision.action).toBe("allow");
    expect(decision.reasons).toEqual([]);
  });

  it("is toggleable with microProbeProtection: false and honors a custom threshold", () => {
    const disabled = evaluateSpendGuard({
      rules: { ...BASE_RULES, microProbeProtection: false },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 0.62,
      merchant: "UnknownVendor",
    });
    expect(disabled.action).toBe("allow");

    const custom = evaluateSpendGuard({
      rules: { ...BASE_RULES, microProbeThresholdUsd: 5 },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 4.99,
      merchant: "UnknownVendor",
      recentMicroProbeTimestamps: [T0 - 1],
      nowMs: T0,
    });
    expect(custom.reasons).toEqual(["MICRO_PROBE_DETECTED"]);
  });
});

describe("anti-fraud detector 2: single-merchant lock", () => {
  it("allows the exact locked vendor and freezes a piggyback from any other merchant", () => {
    const rules: GuardRules = {
      ...BASE_RULES,
      merchantAllowlist: ["DeepSeek"],
      singleMerchantLock: "DeepSeek",
    };
    const valid = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
    });
    expect(valid.action).toBe("allow");

    const caseInsensitive = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 2.2,
      chargeUsd: 2.2,
      merchant: "deepseek",
    });
    expect(caseInsensitive.action).toBe("allow");

    const piggyback = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 2.2,
      chargeUsd: 0.62,
      merchant: "LuckySpin",
    });
    expect(piggyback.action).toBe("freeze");
    expect(piggyback.reasons).toContain("MERCHANT_LOCK_VIOLATION");
  });

  it("treats a missing merchant as a lock violation and only exact matches as authorized", () => {
    const rules: GuardRules = { ...BASE_RULES, singleMerchantLock: "DeepSeek" };
    const missing = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 5,
    });
    expect(missing.reasons).toEqual(["MERCHANT_LOCK_VIOLATION"]);

    const partial = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 5,
      merchant: "Another AI",
    });
    expect(partial.reasons).toEqual(["MERCHANT_LOCK_VIOLATION"]);
  });

  it("normalizes allowlist and lock names, and rejects unrelated names and short prefixes", () => {
    const rules: GuardRules = {
      ...BASE_RULES,
      merchantAllowlist: ["Deep Seek"],
      singleMerchantLock: "DeepSeek",
    };
    for (const merchant of ["DEEPSEEK*API", "DeepSeek", "Acme DEEPSEEK subscription"]) {
      expect(evaluateSpendGuard({ rules, priorCumulativeSpendUsd: 0, chargeUsd: 5, merchant }).action)
        .toBe("allow");
    }
    for (const merchant of ["SuperDeepSeek", "OtherVendor"]) {
      expect(evaluateSpendGuard({ rules, priorCumulativeSpendUsd: 0, chargeUsd: 5, merchant }).reasons)
        .toContain("MERCHANT_LOCK_VIOLATION");
    }
    const shortPrefix = evaluateSpendGuard({
      rules: { ...BASE_RULES, merchantAllowlist: ["Dee"], singleMerchantLock: null },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 5,
      merchant: "DeepSeek*API",
    });
    expect(shortPrefix.reasons).toContain("merchant_not_allowed");

    const hAndM = evaluateSpendGuard({
      rules: { ...BASE_RULES, merchantAllowlist: ["H&M"], singleMerchantLock: "H&M" },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 5,
      merchant: "H&M",
    });
    expect(hAndM.action).toBe("allow");
    expect(hAndM.reasons).toEqual([]);

    const unicodeName = evaluateSpendGuard({
      rules: { ...BASE_RULES, merchantAllowlist: ["東京商店"] },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 5,
      merchant: "東京商店",
    });
    expect(unicodeName.action).toBe("allow");
  });
});

describe("anti-fraud detector 3: velocity burst breaker", () => {
  it("allows velocityMaxTx charges inside the window then freezes the next one", () => {
    const priorTimestamps = [T0, T0 + 10_000, T0 + 20_000];
    const third = evaluateSpendGuard({
      rules: { ...BASE_RULES },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
      recentTransactionTimestamps: priorTimestamps.slice(0, 2),
      nowMs: T0 + 20_000,
    });
    expect(third.action).toBe("allow");

    const fourth = evaluateSpendGuard({
      rules: { ...BASE_RULES },
      priorCumulativeSpendUsd: 6.6,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
      recentTransactionTimestamps: priorTimestamps,
      nowMs: T0 + 30_000,
    });
    expect(fourth.action).toBe("freeze");
    expect(fourth.reasons).toEqual(["VELOCITY_BURST"]);
  });

  it("slides the window and supports custom thresholds", () => {
    const outsideWindow = evaluateSpendGuard({
      rules: { ...BASE_RULES, velocityMaxTx: 3, velocityWindowSec: 60 },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
      recentTransactionTimestamps: [T0, T0 + 1_000, T0 + 2_000],
      nowMs: T0 + 63_000,
    });
    expect(outsideWindow.action).toBe("allow");

    const custom = evaluateSpendGuard({
      rules: { ...BASE_RULES, velocityMaxTx: 5, velocityWindowSec: 10 },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
      recentTransactionTimestamps: [T0, T0 + 1_000, T0 + 2_000, T0 + 3_000, T0 + 4_000],
      nowMs: T0 + 5_000,
    });
    expect(custom.reasons).toEqual(["VELOCITY_BURST"]);
  });

  it("disables the breaker when velocityMaxTx is 0", () => {
    const decision = evaluateSpendGuard({
      rules: { ...BASE_RULES, velocityMaxTx: 0 },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.2,
      merchant: "DeepSeek",
      recentTransactionTimestamps: [T0, T0 + 1_000, T0 + 2_000, T0 + 3_000],
      nowMs: T0 + 4_000,
    });
    expect(decision.action).toBe("allow");
  });
});

describe("anti-fraud webhook handler integration", () => {
  it("allows $2.20 DeepSeek then auto-freezes an unauthorized $0.62 piggyback charge", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_antifraud", {
      cumulativeCapUsd: 100,
      singleChargeLimitUsd: 25,
      dailyCapUsd: 50,
      merchantAllowlist: ["DeepSeek"],
      singleMerchantLock: "DeepSeek",
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
    });
    const freezeCard = vi.fn(async () => undefined);

    const valid = txEvent("evt_deepseek_valid", {
      amount_usd: -2.2,
      merchant: "DeepSeek",
    });
    const validResult = await handleVibedWebhook({
      ...valid,
      secret: SECRET,
      store,
      freezeCard,
      nowMs: T0,
    });
    expect(validResult.status).toBe(200);
    expect(validResult.body.frozen).toBe(false);
    expect(validResult.body.guard?.action).toBe("allow");
    expect(freezeCard).not.toHaveBeenCalled();

    const piggyback = txEvent("evt_piggyback_062", {
      amount_usd: -0.62,
      merchant: "LuckySpin",
    });
    const piggybackResult = await handleVibedWebhook({
      ...piggyback,
      secret: SECRET,
      store,
      freezeCard,
      nowMs: T0 + 5_000,
    });
    expect(piggybackResult.status).toBe(200);
    expect(piggybackResult.body.frozen).toBe(true);
    expect(freezeCard).toHaveBeenCalledTimes(1);
    expect(freezeCard).toHaveBeenCalledWith("pp_antifraud", "freeze-evt_piggyback_062");
    expect(piggybackResult.body.guard?.reasons).toContain("MERCHANT_LOCK_VIOLATION");
    expect(piggybackResult.body.guard?.reasons).not.toContain("MICRO_PROBE_DETECTED");

    const card = await store.getCard("pp_antifraud");
    expect(card?.frozen).toBe(true);
    const audit = await store.listAudit({ cardId: "pp_antifraud" });
    expect(audit[0]).toMatchObject({
      eventId: "evt_piggyback_062",
      decision: "freeze",
      chargeUsd: 0.62,
      merchant: "LuckySpin",
    });
    expect(audit[0]?.reasons).toContain("MERCHANT_LOCK_VIOLATION");
    expect(store.auditLog[0]?.reason).toContain("MERCHANT_LOCK_VIOLATION");

    // Replaying the same event id must not trigger a second freeze.
    const replay = await handleVibedWebhook({
      ...piggyback,
      secret: SECRET,
      store,
      freezeCard,
      nowMs: T0 + 6_000,
    });
    expect(replay.body.duplicate).toBe(true);
    expect(freezeCard).toHaveBeenCalledTimes(1);
  });

  it("freezes only the second unknown small charge and retains its timestamp", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_antifraud", {
      ...BASE_RULES,
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
    });
    const freezeCard = vi.fn(async () => undefined);
    const first = txEvent("evt_probe_first", { amount_usd: -0.62, merchant: "Unknown Shop" });
    const firstResult = await handleVibedWebhook({ ...first, secret: SECRET, store, freezeCard, nowMs: T0 });
    expect(firstResult.body.frozen).toBe(false);
    const second = txEvent("evt_probe_second", { amount_usd: -0.62, merchant: "Unknown Shop" });
    const secondResult = await handleVibedWebhook({ ...second, secret: SECRET, store, freezeCard, nowMs: T0 + 5 * 60_000 });
    expect(secondResult.body.frozen).toBe(true);
    expect(secondResult.body.guard?.reasons).toContain("MICRO_PROBE_DETECTED");
    expect(freezeCard).toHaveBeenCalledTimes(1);
  });

  it("freezes a rapid-fire burst on the 4th charge inside 60 seconds and ignores later charges", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_antifraud", {
      cumulativeCapUsd: 500,
      singleChargeLimitUsd: 100,
      dailyCapUsd: 500,
      merchantAllowlist: ["DeepSeek"],
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    });
    const freezeCard = vi.fn(async () => undefined);
    const results: Awaited<ReturnType<typeof handleVibedWebhook>>[] = [];
    for (let i = 0; i < 5; i += 1) {
      const payload = txEvent(`evt_velocity_${i}`, {
        amount_usd: -2.2,
        merchant: "DeepSeek",
      });
      results.push(
        await handleVibedWebhook({
          ...payload,
          secret: SECRET,
          store,
          freezeCard,
          nowMs: T0 + i * 5_000,
        }),
      );
    }

    expect(results.slice(0, 3).every((result) => result.body.frozen === false)).toBe(true);
    expect(results[3]?.body.frozen).toBe(true);
    expect(results[3]?.body.guard?.reasons).toEqual(["VELOCITY_BURST"]);
    expect(results[4]?.body.frozen).toBe(false);
    expect(results[4]?.body.guard?.reasons).toEqual(["card_already_frozen"]);
    expect(freezeCard).toHaveBeenCalledTimes(1);

    const audit = await store.listAudit({ cardId: "pp_antifraud", limit: 10 });
    const velocityRow = audit.find((entry) => entry.eventId === "evt_velocity_3");
    expect(velocityRow).toMatchObject({
      decision: "freeze",
      reasons: ["VELOCITY_BURST"],
    });
  });

  it("records the exact canonical trigger reasons for cap and blocklist breaches", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_antifraud", {
      cumulativeCapUsd: 25,
      singleChargeLimitUsd: 20,
      dailyCapUsd: 30,
      merchantBlocklist: ["Stake"],
    });
    const freezeCard = vi.fn(async () => undefined);
    const payload = txEvent("evt_all_reasons", {
      amount_usd: -31,
      merchant: "Stake.com",
    });
    const result = await handleVibedWebhook({
      ...payload,
      secret: SECRET,
      store,
      freezeCard,
      nowMs: T0,
    });
    expect(result.body.frozen).toBe(true);
    expect(result.body.guard?.reasons).toEqual([
      "PER_TX_CAP_EXCEEDED",
      "LIFETIME_CAP_EXCEEDED",
      "DAILY_CAP_EXCEEDED",
      "MERCHANT_BLOCKED",
    ]);
  });

  it("applies pending bounded guard rules when the virtual card is issued on payment.completed", async () => {
    const store = new MemoryWebhookStore();
    const pendingRules: GuardRules = {
      cumulativeCapUsd: 20,
      singleChargeLimitUsd: 5,
      dailyCapUsd: 10,
      merchantAllowlist: ["DeepSeek"],
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    };
    await store.setPendingGuardRules("pay_pending_bound", pendingRules);

    const rawBody = JSON.stringify({
      id: "evt_payment_completed_pending",
      type: "payment.completed",
      created_at: "2026-12-28T12:00:00.000Z",
      livemode: true,
      data: {
        payment: {
          id: "pay_pending_bound",
          card_id: "pp_issued_bounded",
          card_type: "online",
        },
      },
    });
    const result = await handleVibedWebhook({
      rawBody,
      signature: hmacHex(rawBody, SECRET),
      secret: SECRET,
      store,
      freezeCard: vi.fn(async () => undefined),
      nowMs: T0,
    });
    expect(result.status).toBe(200);
    const card = await store.getCard("pp_issued_bounded");
    expect(card?.rules).toMatchObject({
      singleChargeLimitUsd: 5,
      cumulativeCapUsd: 20,
      merchantAllowlist: ["DeepSeek"],
      microProbeProtection: true,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    });
    expect(await store.getPendingGuardRules("pay_pending_bound")).toBeNull();
  });

  it("lets later pending order rules replace defaults created by card.issued without a payment id", async () => {
    const store = new MemoryWebhookStore();
    await store.setPendingGuardRules("pay_late_rules", {
      cumulativeCapUsd: 350,
      singleChargeLimitUsd: 11,
      dailyCapUsd: 21,
      merchantAllowlist: ["DeepSeek"],
    });
    const issued = JSON.stringify({
      id: "evt_issued_without_payment", type: "card.issued", created_at: "2026-12-28T12:00:00.000Z",
      data: { card_id: "pp_late_rules", card_type: "online" },
    });
    await handleVibedWebhook({ rawBody: issued, signature: hmacHex(issued, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 });
    expect((await store.getCard("pp_late_rules"))?.guardRulesIsDefault).toBe(true);

    const completed = JSON.stringify({
      id: "evt_payment_with_pending_rules", type: "payment.completed", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment: { id: "pay_late_rules", card_id: "pp_late_rules", amount_usd: 100 } },
    });
    await handleVibedWebhook({ rawBody: completed, signature: hmacHex(completed, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 + 1 });
    expect((await store.getCard("pp_late_rules"))?.rules).toMatchObject({
      cumulativeCapUsd: 350, singleChargeLimitUsd: 11, dailyCapUsd: 21, merchantAllowlist: ["DeepSeek"],
    });
    expect((await store.getCard("pp_late_rules"))?.guardRulesIsDefault).toBe(false);
    expect(await store.getPendingGuardRules("pay_late_rules")).toBeNull();
  });

  it("scales default caps to the loaded amount and preserves owner-saved rules on either issuance webhook", async () => {
    const store = new MemoryWebhookStore();
    await store.upsertPaymentIntent({
      idempotencyKey: "idem_scaled", vibedPaymentId: "pay_scaled", mode: "live",
      cardType: "online", amountUsd: 100, payAmount: null, payAddress: null,
      status: "completed", expiresAt: null, clientRef: "owner_scaled",
    });
    const completed = JSON.stringify({
      id: "evt_scaled_payment", type: "payment.completed", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment: { id: "pay_scaled", card_id: "pp_scaled", card_type: "online" } },
    });
    await handleVibedWebhook({ rawBody: completed, signature: hmacHex(completed, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 });
    expect((await store.getCard("pp_scaled"))?.rules).toMatchObject({
      singleChargeLimitUsd: 100, dailyCapUsd: 100, cumulativeCapUsd: 200,
    });
    expect((await store.getCard("pp_scaled"))?.guardRulesIsDefault).toBe(true);
    await store.setRules("pp_saved", { ...BASE_RULES, singleChargeLimitUsd: 7 });
    await store.setPendingGuardRules("pay_scaled", { ...BASE_RULES, singleChargeLimitUsd: 3 });
    const issued = JSON.stringify({
      id: "evt_saved_issued", type: "card.issued", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment_id: "pay_scaled", card_id: "pp_saved", card_type: "online" },
    });
    await handleVibedWebhook({ rawBody: issued, signature: hmacHex(issued, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 });
    expect((await store.getCard("pp_saved"))?.rules.singleChargeLimitUsd).toBe(7);
    expect((await store.getCard("pp_saved"))?.guardRulesIsDefault).toBe(false);
  });

  it("rescales only generated defaults when a later event reveals the loaded amount", async () => {
    const store = new MemoryWebhookStore();
    const issued = JSON.stringify({
      id: "evt_scale_later_issued", type: "card.issued", created_at: "2026-12-28T12:00:00.000Z",
      data: { card_id: "pp_scale_later" },
    });
    await handleVibedWebhook({ rawBody: issued, signature: hmacHex(issued, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 });
    expect((await store.getCard("pp_scale_later"))?.rules).toMatchObject({
      singleChargeLimitUsd: 25, dailyCapUsd: 50, cumulativeCapUsd: 200,
    });

    await store.upsertPaymentIntent({
      idempotencyKey: "idem_scale_later", vibedPaymentId: "pay_scale_later", mode: "live",
      cardType: "online", amountUsd: 100, payAmount: null, payAddress: null,
      status: "completed", expiresAt: null, clientRef: "scale_later_owner",
    });
    const completed = JSON.stringify({
      id: "evt_scale_later_payment", type: "payment.completed", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment: { id: "pay_scale_later", card_id: "pp_scale_later" } },
    });
    await handleVibedWebhook({ rawBody: completed, signature: hmacHex(completed, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 + 1 });
    expect((await store.getCard("pp_scale_later"))?.rules).toMatchObject({
      singleChargeLimitUsd: 100, dailyCapUsd: 100, cumulativeCapUsd: 200,
    });
    expect((await store.getCard("pp_scale_later"))?.guardRulesIsDefault).toBe(true);
  });

  it("marks an owner save over generated defaults as custom and keeps it on later amount updates", async () => {
    const store = new MemoryWebhookStore();
    const issued = JSON.stringify({
      id: "evt_owner_save_default", type: "card.issued", created_at: "2026-12-28T12:00:00.000Z",
      data: { card_id: "pp_owner_saved_default" },
    });
    await handleVibedWebhook({ rawBody: issued, signature: hmacHex(issued, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 });
    await store.setRules("pp_owner_saved_default", { ...BASE_RULES, singleChargeLimitUsd: 9 });
    expect((await store.getCard("pp_owner_saved_default"))?.guardRulesIsDefault).toBe(false);

    await store.upsertPaymentIntent({
      idempotencyKey: "idem_owner_saved_default", vibedPaymentId: "pay_owner_saved_default", mode: "live",
      cardType: "online", amountUsd: 100, payAmount: null, payAddress: null,
      status: "completed", expiresAt: null, clientRef: "owner_saved_default",
    });
    const completed = JSON.stringify({
      id: "evt_owner_saved_amount", type: "payment.completed", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment: { id: "pay_owner_saved_default", card_id: "pp_owner_saved_default" } },
    });
    await handleVibedWebhook({ rawBody: completed, signature: hmacHex(completed, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 + 1 });
    expect((await store.getCard("pp_owner_saved_default"))?.rules.singleChargeLimitUsd).toBe(9);
    expect((await store.getCard("pp_owner_saved_default"))?.guardRulesIsDefault).toBe(false);
  });

  it("releases failed rule initialization so the same webhook can retry", async () => {
    const store = new MemoryWebhookStore();
    vi.spyOn(store, "applyIssuedRules").mockRejectedValueOnce(new Error("storage unavailable"));
    const rawBody = JSON.stringify({
      id: "evt_rule_retry", type: "card.issued", created_at: "2026-12-28T12:00:00.000Z",
      data: { card_id: "pp_retry" },
    });
    const input = { rawBody, signature: hmacHex(rawBody, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 };
    const failed = await handleVibedWebhook(input);
    expect(failed.status).toBe(502);
    expect(await store.hasProcessed("evt_rule_retry")).toBe(false);
    const retried = await handleVibedWebhook(input);
    expect(retried.status).toBe(200);
    expect(await store.getCard("pp_retry")).not.toBeNull();
  });

  it("releases payment.completed for retry when the payment intent lookup fails", async () => {
    const store = new MemoryWebhookStore();
    vi.spyOn(store, "getPaymentIntentByVibedId").mockRejectedValueOnce(new Error("storage unavailable"));
    const rawBody = JSON.stringify({
      id: "evt_intent_retry", type: "payment.completed", created_at: "2026-12-28T12:00:00.000Z",
      data: { payment: { id: "pay_intent_retry", card_id: "pp_intent_retry" } },
    });
    const input = { rawBody, signature: hmacHex(rawBody, SECRET), secret: SECRET, store, freezeCard: vi.fn(), nowMs: T0 };
    const failed = await handleVibedWebhook(input);
    expect(failed.status).toBe(502);
    expect(await store.hasProcessed("evt_intent_retry")).toBe(false);
    const retried = await handleVibedWebhook(input);
    expect(retried.status).toBe(200);
    expect((await store.getCard("pp_intent_retry"))?.guardRulesIsDefault).toBe(true);
  });
});

describe("anti-fraud rule parsing", () => {
  it("applies anti-fraud defaults and preserves explicit overrides", () => {
    const defaults = parseGuardRulesInput({ singleChargeLimitUsd: 25 });
    expect(defaults.ok).toBe(true);
    if (defaults.ok) {
      expect(defaults.rules).toMatchObject({
        microProbeProtection: true,
        microProbeThresholdUsd: 2,
        singleMerchantLock: null,
        velocityMaxTx: 3,
        velocityWindowSec: 60,
      });
    }

    const custom = parseGuardRulesInput({
      singleChargeLimitUsd: 25,
      dailyCapUsd: 50,
      cumulativeCapUsd: 200,
      merchantAllowlist: ["DeepSeek"],
      microProbeProtection: false,
      microProbeThresholdUsd: 1.5,
      singleMerchantLock: "  DeepSeek ",
      velocityMaxTx: 5,
      velocityWindowSec: 30,
    });
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.rules).toMatchObject({
        microProbeProtection: false,
        microProbeThresholdUsd: 1.5,
        singleMerchantLock: "DeepSeek",
        velocityMaxTx: 5,
        velocityWindowSec: 30,
      });
    }
  });

  it.each([
    [{ singleChargeLimitUsd: 25, microProbeProtection: "yes" }, /microProbeProtection/],
    [{ singleChargeLimitUsd: 25, microProbeThresholdUsd: 0 }, /microProbeThresholdUsd/],
    [{ singleChargeLimitUsd: 25, velocityMaxTx: 0 }, /velocityMaxTx/],
    [{ singleChargeLimitUsd: 25, velocityMaxTx: 2.5 }, /velocityMaxTx/],
    [{ singleChargeLimitUsd: 25, velocityWindowSec: -1 }, /velocityWindowSec/],
    [{ singleChargeLimitUsd: 25, singleMerchantLock: 42 }, /singleMerchantLock/],
  ])("rejects invalid anti-fraud rules %j", (input, pattern) => {
    const result = parseGuardRulesInput(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(pattern);
    }
  });
});
