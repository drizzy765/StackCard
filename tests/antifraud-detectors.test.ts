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
  it("freezes a $0.62 probe from a merchant not on the allowlist by default", () => {
    const decision = evaluateSpendGuard({
      rules: {
        ...BASE_RULES,
        merchantAllowlist: ["OpenAI", "Anthropic"],
        microProbeThresholdUsd: 2,
      },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 0.62,
      merchant: "LuckySpin",
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toContain("MICRO_PROBE_DETECTED");
  });

  it("freezes at the default $2.00 threshold and allows $2.01", () => {
    const probe = evaluateSpendGuard({
      rules: { ...BASE_RULES },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 2.0,
      merchant: "UnknownVendor",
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
      merchant: "DeepSeek AI",
    });
    expect(partial.reasons).toEqual(["MERCHANT_LOCK_VIOLATION"]);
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
    expect(piggybackResult.body.guard?.reasons).toContain("MICRO_PROBE_DETECTED");

    const card = await store.getCard("pp_antifraud");
    expect(card?.frozen).toBe(true);
    const audit = await store.listAudit({ cardId: "pp_antifraud" });
    expect(audit[0]).toMatchObject({
      eventId: "evt_piggyback_062",
      decision: "freeze",
      chargeUsd: 0.62,
      merchant: "LuckySpin",
    });
    expect(audit[0]?.reasons).toEqual(
      expect.arrayContaining(["MERCHANT_LOCK_VIOLATION", "MICRO_PROBE_DETECTED"]),
    );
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
