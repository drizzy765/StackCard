import { centsToUsd, usdToCents } from "@/lib/money";

export type GuardRules = {
  cumulativeCapUsd: number;
  singleChargeLimitUsd: number;
  merchantAllowlist?: string[] | null;
};

export type GuardReason =
  | "cumulative_cap"
  | "single_charge_limit"
  | "merchant_not_allowed";

export type GuardDecision = {
  action: "allow" | "freeze";
  reasons: GuardReason[];
  projectedCumulativeUsd: number;
  chargeUsd: number;
};

export type GuardInput = {
  rules: GuardRules;
  priorCumulativeSpendUsd: number;
  chargeUsd: number;
  merchant?: string | null;
};

/**
 * Pure, deterministic Auto-Freeze Spend Guard.
 * A freeze is required when the incoming charge would breach the cumulative
 * cap, the single-charge limit, or a configured merchant allowlist.
 */
export function evaluateSpendGuard(input: GuardInput): GuardDecision {
  const chargeUsd = Number.isFinite(input.chargeUsd) ? Math.max(0, input.chargeUsd) : 0;
  const priorCents = usdToCents(Math.max(0, input.priorCumulativeSpendUsd));
  const chargeCents = usdToCents(chargeUsd);
  const capCents = usdToCents(input.rules.cumulativeCapUsd);
  const singleCents = usdToCents(input.rules.singleChargeLimitUsd);
  const projectedCents = priorCents + chargeCents;

  const reasons: GuardReason[] = [];

  if (chargeCents > 0 && chargeCents > singleCents) {
    reasons.push("single_charge_limit");
  }
  if (chargeCents > 0 && projectedCents > capCents) {
    reasons.push("cumulative_cap");
  }

  const allowlist = input.rules.merchantAllowlist;
  if (
    chargeCents > 0 &&
    allowlist &&
    allowlist.length > 0 &&
    input.merchant &&
    !allowlist.map((m) => m.toUpperCase()).includes(input.merchant.toUpperCase())
  ) {
    reasons.push("merchant_not_allowed");
  }

  return {
    action: reasons.length > 0 ? "freeze" : "allow",
    reasons,
    projectedCumulativeUsd: centsToUsd(projectedCents),
    chargeUsd: centsToUsd(chargeCents),
  };
}
