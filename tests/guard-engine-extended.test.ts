import { describe, expect, it } from "vitest";
import { evaluateSpendGuard } from "@/lib/guard/engine";

const BASE_RULES = {
  cumulativeCapUsd: 500,
  singleChargeLimitUsd: 100,
};

describe("Auto-Freeze Spend Guard extended rules", () => {
  it("allows a charge within the daily cap and freezes one that breaches it", () => {
    const rules = { ...BASE_RULES, dailyCapUsd: 30 };
    const allowed = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 20,
      priorDailySpendUsd: 15,
      chargeUsd: 15,
    });
    expect(allowed.action).toBe("allow");
    expect(allowed.projectedDailyUsd).toBe(30);

    const frozen = evaluateSpendGuard({
      rules,
      priorCumulativeSpendUsd: 20,
      priorDailySpendUsd: 15,
      chargeUsd: 15.01,
    });
    expect(frozen.action).toBe("freeze");
    expect(frozen.reasons).toEqual(["DAILY_CAP_EXCEEDED"]);
    expect(frozen.projectedDailyUsd).toBe(30.01);
  });

  it("skips the daily cap when dailyCapUsd is null or omitted", () => {
    const decision = evaluateSpendGuard({
      rules: { ...BASE_RULES, dailyCapUsd: null },
      priorCumulativeSpendUsd: 0,
      priorDailySpendUsd: 999,
      chargeUsd: 50,
    });
    expect(decision.action).toBe("allow");
    expect(decision.projectedDailyUsd).toBe(1049);
  });

  it("freezes blocked merchants case-insensitively including parent brands", () => {
    const decision = evaluateSpendGuard({
      rules: { ...BASE_RULES, merchantBlocklist: ["temu", "stake"] },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 12,
      merchant: "Stake.com Casino",
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toEqual(["MERCHANT_BLOCKED"]);
  });

  it("keeps the merchant allowlist behavior and adds category rules", () => {
    const allowlistDecision = evaluateSpendGuard({
      rules: {
        ...BASE_RULES,
        merchantAllowlist: ["OPENAI", "ANTHROPIC"],
        categoryAllowlist: ["software", "CLOUD"],
      },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 20,
      merchant: "CURSOR",
      category: "software",
    });
    expect(allowlistDecision.action).toBe("freeze");
    expect(allowlistDecision.reasons).toEqual(["merchant_not_allowed"]);

    const categoryAllow = evaluateSpendGuard({
      rules: {
        ...BASE_RULES,
        merchantAllowlist: ["openai"],
        categoryAllowlist: ["software"],
      },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 20,
      merchant: "OpenAI",
      category: "Software",
    });
    expect(categoryAllow.action).toBe("allow");

    const categoryBlock = evaluateSpendGuard({
      rules: { ...BASE_RULES, categoryBlocklist: ["gambling"] },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 20,
      merchant: "DraftKings",
      category: "Online Gambling",
    });
    expect(categoryBlock.action).toBe("freeze");
    expect(categoryBlock.reasons).toEqual(["category_blocked"]);
  });

  it("ignores merchant/category allowlists when the webhook supplies no merchant or category", () => {
    const decision = evaluateSpendGuard({
      rules: {
        ...BASE_RULES,
        merchantAllowlist: ["OPENAI"],
        categoryAllowlist: ["software"],
      },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 10,
    });
    expect(decision.action).toBe("allow");
  });

  it("returns every breached reason in a deterministic order", () => {
    const decision = evaluateSpendGuard({
      rules: {
        cumulativeCapUsd: 25,
        singleChargeLimitUsd: 21,
        dailyCapUsd: 30,
        merchantAllowlist: ["OPENAI"],
        merchantBlocklist: ["CURSOR"],
        categoryBlocklist: ["gpu"],
      },
      priorCumulativeSpendUsd: 20,
      priorDailySpendUsd: 25,
      chargeUsd: 120,
      merchant: "CURSOR",
      category: "GPU compute",
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toEqual([
      "PER_TX_CAP_EXCEEDED",
      "LIFETIME_CAP_EXCEEDED",
      "DAILY_CAP_EXCEEDED",
      "merchant_not_allowed",
      "MERCHANT_BLOCKED",
      "category_blocked",
    ]);
  });
});
