import {
  evaluateSpendGuard,
  isMerchantAllowed,
  type GuardDecision,
  type GuardReason,
  type GuardRules,
} from "@/lib/guard/engine";
import { DEFAULT_GUARD_RULES } from "@/lib/guard/rules";

export const SANDBOX_SCENARIO_IDS = [
  "overage",
  "micro_probe",
  "merchant_drift",
  "velocity_burst",
] as const;

export type SandboxScenarioId = (typeof SANDBOX_SCENARIO_IDS)[number];

export type SandboxScenarioOption = {
  id: SandboxScenarioId;
  title: string;
  plainEnglish: string;
  buttonLabel: string;
};

export const SANDBOX_SCENARIOS: readonly SandboxScenarioOption[] = [
  {
    id: "overage",
    title: "Runaway overage",
    plainEnglish:
      "A $120 Cursor/GPU charge trips the $25 per-charge cap and the $200 lifetime cap, so the virtual card freezes.",
    buttonLabel: "Simulate $120 runaway overage",
  },
  {
    id: "micro_probe",
    title: "Card-testing charge",
    plainEnglish:
      "One $0.62 purchase from an unknown merchant is allowed; a second within 10 minutes trips the micro-probe detector and freezes the virtual card.",
    buttonLabel: "Simulate two small charges",
  },
  {
    id: "merchant_drift",
    title: "Merchant drift",
    plainEnglish:
      "A $2.20 charge at DeepSeek is allowed, then an $8.00 charge at another merchant breaks the DeepSeek lock and freezes the virtual card.",
    buttonLabel: "Simulate merchant drift",
  },
  {
    id: "velocity_burst",
    title: "Rapid burst",
    plainEnglish:
      "Four $3.00 charges 10 seconds apart trip the 3-charges-per-60-seconds velocity limit on the fourth charge and freeze the virtual card.",
    buttonLabel: "Simulate rapid burst",
  },
];

export function isSandboxScenarioId(value: string): value is SandboxScenarioId {
  return (SANDBOX_SCENARIO_IDS as readonly string[]).includes(value);
}

/** Fixed clock so sandbox runs are deterministic. */
export const SANDBOX_BASE_TIME_MS = Date.parse("2026-12-29T12:00:00.000Z");

export type SandboxChargeResult = {
  index: number;
  amount_usd: number;
  merchant: string;
  timestamp: string;
  decision: GuardDecision;
  reasons: GuardReason[];
  frozen: boolean;
};

export type SandboxScenarioResult = {
  scenario: SandboxScenarioId;
  demo: string;
  title: string;
  charge_usd: number;
  limits: {
    perChargeCapUsd: number;
    lifetimeCapUsd: number;
  };
  rules: GuardRules;
  decision: GuardDecision;
  frozen: boolean;
  charges: SandboxChargeResult[];
};

type ScenarioCharge = {
  amountUsd: number;
  merchant: string;
  offsetMs: number;
};

type ScenarioDefinition = {
  demo: string;
  title: string;
  rules: GuardRules;
  priorCumulativeSpendUsd: number;
  charges: ScenarioCharge[];
};

const SCENARIO_DEFINITIONS: Record<SandboxScenarioId, ScenarioDefinition> = {
  overage: {
    demo: "runaway_cursor_gpu_overage",
    title: "Runaway overage",
    rules: {
      cumulativeCapUsd: DEFAULT_GUARD_RULES.cumulativeCapUsd,
      singleChargeLimitUsd: DEFAULT_GUARD_RULES.singleChargeLimitUsd,
    },
    priorCumulativeSpendUsd: 100,
    charges: [{ amountUsd: 120, merchant: "CURSOR", offsetMs: 0 }],
  },
  micro_probe: {
    demo: "micro_probe_unknown_merchant",
    title: "Card-testing charge",
    rules: {
      ...DEFAULT_GUARD_RULES,
      singleMerchantLock: null,
    },
    priorCumulativeSpendUsd: 0,
    charges: [
      { amountUsd: 0.62, merchant: "Unknown Merchant", offsetMs: 0 },
      { amountUsd: 0.62, merchant: "Unknown Merchant", offsetMs: 5 * 60 * 1000 },
    ],
  },
  merchant_drift: {
    demo: "merchant_drift_deepseek_lock",
    title: "Merchant drift",
    rules: {
      ...DEFAULT_GUARD_RULES,
      singleMerchantLock: "DeepSeek",
    },
    priorCumulativeSpendUsd: 0,
    charges: [
      { amountUsd: 2.2, merchant: "DeepSeek", offsetMs: 0 },
      { amountUsd: 8, merchant: "Another Merchant", offsetMs: 10_000 },
    ],
  },
  velocity_burst: {
    demo: "velocity_burst_four_charges",
    title: "Rapid burst",
    rules: {
      ...DEFAULT_GUARD_RULES,
      singleMerchantLock: null,
    },
    priorCumulativeSpendUsd: 0,
    charges: [
      { amountUsd: 3, merchant: "AI API", offsetMs: 0 },
      { amountUsd: 3, merchant: "AI API", offsetMs: 10_000 },
      { amountUsd: 3, merchant: "AI API", offsetMs: 20_000 },
      { amountUsd: 3, merchant: "AI API", offsetMs: 30_000 },
    ],
  },
};

export function evaluateSandboxScenario(
  scenario: SandboxScenarioId,
): SandboxScenarioResult {
  const definition = SCENARIO_DEFINITIONS[scenario];
  let priorCumulativeSpendUsd = definition.priorCumulativeSpendUsd;
  let priorDailySpendUsd = 0;
  const recentTransactionTimestamps: number[] = [];
  const recentMicroProbeTimestamps: number[] = [];
  const charges: SandboxChargeResult[] = [];
  let lastDecision: GuardDecision | null = null;

  for (let index = 0; index < definition.charges.length; index += 1) {
    const charge = definition.charges[index]!;
    const nowMs = SANDBOX_BASE_TIME_MS + charge.offsetMs;
    const decision = evaluateSpendGuard({
      rules: definition.rules,
      priorCumulativeSpendUsd,
      priorDailySpendUsd,
      chargeUsd: charge.amountUsd,
      merchant: charge.merchant,
      recentTransactionTimestamps: [...recentTransactionTimestamps],
      recentMicroProbeTimestamps: [...recentMicroProbeTimestamps],
      nowMs,
    });
    const frozen = decision.action === "freeze";
    charges.push({
      index: index + 1,
      amount_usd: charge.amountUsd,
      merchant: charge.merchant,
      timestamp: new Date(nowMs).toISOString(),
      decision,
      reasons: [...decision.reasons],
      frozen,
    });
    lastDecision = decision;
    if (frozen) break;
    priorCumulativeSpendUsd = decision.projectedCumulativeUsd;
    priorDailySpendUsd = decision.projectedDailyUsd;
    recentTransactionTimestamps.push(nowMs);
    if (
      charge.amountUsd <= (definition.rules.microProbeThresholdUsd ?? 2) &&
      !isMerchantAllowed(charge.merchant, definition.rules.merchantAllowlist)
    ) recentMicroProbeTimestamps.push(nowMs);
  }

  const finalDecision = lastDecision ?? {
    action: "allow" as const,
    reasons: [],
    projectedCumulativeUsd: priorCumulativeSpendUsd,
    projectedDailyUsd: priorDailySpendUsd,
    chargeUsd: 0,
  };
  const lastCharge = charges[charges.length - 1];

  return {
    scenario,
    demo: definition.demo,
    title: definition.title,
    charge_usd: lastCharge?.amount_usd ?? finalDecision.chargeUsd,
    limits: {
      perChargeCapUsd: definition.rules.singleChargeLimitUsd,
      lifetimeCapUsd: definition.rules.cumulativeCapUsd,
    },
    rules: definition.rules,
    decision: finalDecision,
    frozen: finalDecision.action === "freeze",
    charges,
  };
}
