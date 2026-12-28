import { describe, expect, it } from "vitest";
import { evaluateSpendGuard } from "@/lib/guard/engine";

const RULES = {
  cumulativeCapUsd: 25,
  singleChargeLimitUsd: 21,
};

describe("Auto-Freeze Spend Guard engine", () => {
  it("allows a charge that stays within both limits", () => {
    const decision = evaluateSpendGuard({
      rules: RULES,
      priorCumulativeSpendUsd: 4,
      chargeUsd: 20,
      merchant: "ANTHROPIC",
    });
    expect(decision.action).toBe("allow");
    expect(decision.reasons).toEqual([]);
    expect(decision.projectedCumulativeUsd).toBe(24);
  });

  it("freezes a $120 runaway Cursor/GPU overage against a $25 cap", () => {
    const decision = evaluateSpendGuard({
      rules: RULES,
      priorCumulativeSpendUsd: 0,
      chargeUsd: 120,
      merchant: "CURSOR",
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toContain("PER_TX_CAP_EXCEEDED");
    expect(decision.reasons).toContain("LIFETIME_CAP_EXCEEDED");
    expect(decision.chargeUsd).toBe(120);
  });

  it("freezes when a single charge exceeds the single-charge limit", () => {
    const decision = evaluateSpendGuard({
      rules: { cumulativeCapUsd: 500, singleChargeLimitUsd: 21 },
      priorCumulativeSpendUsd: 0,
      chargeUsd: 21.01,
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toEqual(["PER_TX_CAP_EXCEEDED"]);
  });

  it("freezes when cumulative spend would exceed the cap", () => {
    const decision = evaluateSpendGuard({
      rules: RULES,
      priorCumulativeSpendUsd: 10,
      chargeUsd: 16,
    });
    expect(decision.action).toBe("freeze");
    expect(decision.reasons).toEqual(["LIFETIME_CAP_EXCEEDED"]);
    expect(decision.projectedCumulativeUsd).toBe(26);
  });

  it("is deterministic for the same inputs", () => {
    const input = {
      rules: RULES,
      priorCumulativeSpendUsd: 3.5,
      chargeUsd: 9.2,
      merchant: "OPENAI",
    };
    expect(evaluateSpendGuard(input)).toEqual(evaluateSpendGuard(input));
  });

  it("treats refunds and non-positive charges as allow with no spend increase", () => {
    const decision = evaluateSpendGuard({
      rules: RULES,
      priorCumulativeSpendUsd: 24,
      chargeUsd: 0,
    });
    expect(decision.action).toBe("allow");
    expect(decision.projectedCumulativeUsd).toBe(24);
  });
});
