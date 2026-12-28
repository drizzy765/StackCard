import { centsToUsd, usdToCents } from "@/lib/money";

export type GuardRules = {
  /** Lifetime spend cap for the virtual card. */
  cumulativeCapUsd: number;
  /** Per-transaction cap for the virtual card. */
  singleChargeLimitUsd: number;
  /** Daily spend cap; when omitted or null, no daily cap is enforced. */
  dailyCapUsd?: number | null;
  merchantAllowlist?: string[] | null;
  merchantBlocklist?: string[] | null;
  categoryAllowlist?: string[] | null;
  categoryBlocklist?: string[] | null;
  autoFreeze?: boolean;
};

export type GuardReason =
  | "cumulative_cap"
  | "single_charge_limit"
  | "daily_cap"
  | "merchant_not_allowed"
  | "merchant_blocked"
  | "category_not_allowed"
  | "category_blocked";

export type GuardDecision = {
  action: "allow" | "freeze";
  reasons: GuardReason[];
  projectedCumulativeUsd: number;
  projectedDailyUsd: number;
  chargeUsd: number;
};

export type GuardInput = {
  rules: GuardRules;
  priorCumulativeSpendUsd: number;
  priorDailySpendUsd?: number;
  chargeUsd: number;
  merchant?: string | null;
  category?: string | null;
};

function normalize(value: string): string {
  return value.trim().toUpperCase();
}

function normalizeList(list: string[] | null | undefined): string[] {
  return (list ?? []).map(normalize).filter((entry) => entry.length > 0);
}

function matchesBlocklist(value: string, blocklist: string[]): boolean {
  if (blocklist.length === 0) {
    return false;
  }
  const normalized = normalize(value);
  return blocklist.some((entry) => normalized === entry || normalized.includes(entry));
}

/**
 * Pure, deterministic Auto-Freeze Spend Guard.
 * A freeze is required when the incoming charge would breach the per-transaction
 * limit, cumulative cap, daily cap, or a configured merchant/category rule.
 */
export function evaluateSpendGuard(input: GuardInput): GuardDecision {
  const chargeUsd = Number.isFinite(input.chargeUsd) ? Math.max(0, input.chargeUsd) : 0;
  const priorCents = usdToCents(Math.max(0, input.priorCumulativeSpendUsd));
  const priorDailyCents = usdToCents(Math.max(0, input.priorDailySpendUsd ?? 0));
  const chargeCents = usdToCents(chargeUsd);
  const capCents = usdToCents(input.rules.cumulativeCapUsd);
  const singleCents = usdToCents(input.rules.singleChargeLimitUsd);
  const projectedCents = priorCents + chargeCents;
  const projectedDailyCents = priorDailyCents + chargeCents;

  const reasons: GuardReason[] = [];

  if (chargeCents > 0 && chargeCents > singleCents) {
    reasons.push("single_charge_limit");
  }
  if (chargeCents > 0 && projectedCents > capCents) {
    reasons.push("cumulative_cap");
  }

  const dailyCap = input.rules.dailyCapUsd;
  if (
    chargeCents > 0 &&
    typeof dailyCap === "number" &&
    Number.isFinite(dailyCap) &&
    projectedDailyCents > usdToCents(dailyCap)
  ) {
    reasons.push("daily_cap");
  }

  const allowlist = normalizeList(input.rules.merchantAllowlist);
  if (
    chargeCents > 0 &&
    allowlist.length > 0 &&
    input.merchant &&
    !allowlist.includes(normalize(input.merchant))
  ) {
    reasons.push("merchant_not_allowed");
  }

  const merchantBlocklist = normalizeList(input.rules.merchantBlocklist);
  if (chargeCents > 0 && input.merchant && matchesBlocklist(input.merchant, merchantBlocklist)) {
    reasons.push("merchant_blocked");
  }

  const categoryAllowlist = normalizeList(input.rules.categoryAllowlist);
  if (
    chargeCents > 0 &&
    categoryAllowlist.length > 0 &&
    input.category &&
    !categoryAllowlist.includes(normalize(input.category))
  ) {
    reasons.push("category_not_allowed");
  }

  const categoryBlocklist = normalizeList(input.rules.categoryBlocklist);
  if (chargeCents > 0 && input.category && matchesBlocklist(input.category, categoryBlocklist)) {
    reasons.push("category_blocked");
  }

  return {
    action: reasons.length > 0 ? "freeze" : "allow",
    reasons,
    projectedCumulativeUsd: centsToUsd(projectedCents),
    projectedDailyUsd: centsToUsd(projectedDailyCents),
    chargeUsd: centsToUsd(chargeCents),
  };
}
