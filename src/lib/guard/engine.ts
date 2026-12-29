import { centsToUsd, usdToCents } from "@/lib/money";

export const DEFAULT_MICRO_PROBE_THRESHOLD_USD = 2.0;
export const DEFAULT_VELOCITY_MAX_TX = 3;
export const DEFAULT_VELOCITY_WINDOW_SEC = 60;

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
  /** Enables the deterministic micro-probe / card-testing detector. Defaults on. */
  microProbeProtection?: boolean;
  /** Small-charge threshold for the micro-probe detector. Defaults to $2.00. */
  microProbeThresholdUsd?: number | null;
  /** Locks the virtual card to one exact merchant (case-insensitive). */
  singleMerchantLock?: string | null;
  /** Maximum number of charges allowed in the velocity window. Defaults to 3. 0 disables. */
  velocityMaxTx?: number | null;
  /** Sliding velocity window in seconds. Defaults to 60. */
  velocityWindowSec?: number | null;
};

export type GuardReason =
  | "PER_TX_CAP_EXCEEDED"
  | "LIFETIME_CAP_EXCEEDED"
  | "DAILY_CAP_EXCEEDED"
  | "merchant_not_allowed"
  | "MERCHANT_BLOCKED"
  | "category_not_allowed"
  | "category_blocked"
  | "MICRO_PROBE_DETECTED"
  | "MERCHANT_LOCK_VIOLATION"
  | "VELOCITY_BURST";

/** Grouped reason codes surfaced in the read-only Active anti-fraud rules panel. */
export const GUARD_REASON_GROUPS = [
  {
    label: "Anti-fraud detectors",
    codes: ["MICRO_PROBE_DETECTED", "MERCHANT_LOCK_VIOLATION", "VELOCITY_BURST"],
  },
  {
    label: "Spend caps",
    codes: ["PER_TX_CAP_EXCEEDED", "DAILY_CAP_EXCEEDED", "LIFETIME_CAP_EXCEEDED"],
  },
  {
    label: "Merchant and category rules",
    codes: [
      "MERCHANT_BLOCKED",
      "merchant_not_allowed",
      "category_blocked",
      "category_not_allowed",
    ],
  },
] as const satisfies ReadonlyArray<{ label: string; codes: readonly GuardReason[] }>;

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
  /** Prior transaction timestamps (epoch ms) for the velocity burst breaker. */
  recentTransactionTimestamps?: number[] | null;
  /** Prior non-allowlisted micro-probe timestamps (epoch ms). */
  recentMicroProbeTimestamps?: number[] | null;
  /** Evaluation timestamp in epoch ms. Defaults to Date.now(). */
  nowMs?: number;
};

function normalize(value: string): string {
  return value.trim().toUpperCase();
}

function compactMerchant(value: string): string {
  return value.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function merchantMatches(configured: string, billed: string): boolean {
  const needle = compactMerchant(configured);
  if (!needle) return false;
  const billedCompact = compactMerchant(billed);
  if (needle === billedCompact) return true;
  const words = billed.normalize("NFKC").toUpperCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.some((word) => compactMerchant(word) === needle) ||
    ([...needle].length >= 4 && billedCompact.startsWith(needle));
}

export function isMerchantAllowed(merchant: string | null | undefined, allowlist: string[] | null | undefined): boolean {
  return Boolean(merchant) && (allowlist ?? []).some((entry) => merchantMatches(entry, merchant!));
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

function finiteOrUndefined(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Pure, deterministic Auto-Freeze Spend Guard.
 * A freeze is required when the incoming charge would breach the per-transaction
 * limit, cumulative cap, daily cap, a configured merchant/category rule, or one
 * of the deterministic anti-fraud detectors (micro-probe, single-merchant lock,
 * velocity burst).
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
    reasons.push("PER_TX_CAP_EXCEEDED");
  }
  if (chargeCents > 0 && projectedCents > capCents) {
    reasons.push("LIFETIME_CAP_EXCEEDED");
  }

  const dailyCap = input.rules.dailyCapUsd;
  if (
    chargeCents > 0 &&
    typeof dailyCap === "number" &&
    Number.isFinite(dailyCap) &&
    projectedDailyCents > usdToCents(dailyCap)
  ) {
    reasons.push("DAILY_CAP_EXCEEDED");
  }

  const allowlist = normalizeList(input.rules.merchantAllowlist);
  const merchantNormalized = input.merchant ? normalize(input.merchant) : "";
  const merchantAuthorized = isMerchantAllowed(input.merchant, allowlist);
  if (
    chargeCents > 0 &&
    allowlist.length > 0 &&
    input.merchant &&
    !merchantAuthorized
  ) {
    reasons.push("merchant_not_allowed");
  }

  const merchantBlocklist = normalizeList(input.rules.merchantBlocklist);
  if (chargeCents > 0 && input.merchant && matchesBlocklist(input.merchant, merchantBlocklist)) {
    reasons.push("MERCHANT_BLOCKED");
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

  // Detector 1: micro-probe / card-testing. Any small charge from a merchant
  // that is not explicitly on the allowlist freezes the virtual card.
  if (chargeCents > 0 && input.rules.microProbeProtection !== false) {
    const rawThreshold = finiteOrUndefined(input.rules.microProbeThresholdUsd);
    const thresholdUsd =
      rawThreshold !== undefined && rawThreshold > 0
        ? rawThreshold
        : DEFAULT_MICRO_PROBE_THRESHOLD_USD;
    const thresholdCents = usdToCents(thresholdUsd);
    if (chargeCents <= thresholdCents && !merchantAuthorized) {
      const nowMs = typeof input.nowMs === "number" && Number.isFinite(input.nowMs)
        ? input.nowMs
        : Date.now();
      const windowStart = nowMs - 10 * 60 * 1000;
      const priorMicroProbes = (input.recentMicroProbeTimestamps ?? []).filter(
        (timestamp) => typeof timestamp === "number" && Number.isFinite(timestamp) &&
          timestamp >= windowStart && timestamp <= nowMs,
      ).length;
      if (priorMicroProbes >= 1) reasons.push("MICRO_PROBE_DETECTED");
    }
  }

  // Detector 2: single-merchant lock. Only one exact vendor may be charged.
  const lockRaw = input.rules.singleMerchantLock;
  if (
    chargeCents > 0 &&
    typeof lockRaw === "string" &&
    lockRaw.trim().length > 0 &&
    (!input.merchant || !merchantMatches(lockRaw, input.merchant))
  ) {
    reasons.push("MERCHANT_LOCK_VIOLATION");
  }

  // Detector 3: velocity burst breaker. The incoming charge is counted with
  // prior timestamps inside the sliding window; more than velocityMaxTx freezes.
  if (chargeCents > 0) {
    const rawMax = finiteOrUndefined(input.rules.velocityMaxTx);
    const velocityMaxTx =
      rawMax === undefined ? DEFAULT_VELOCITY_MAX_TX : Math.trunc(rawMax);
    const rawWindow = finiteOrUndefined(input.rules.velocityWindowSec);
    const velocityWindowSec =
      rawWindow === undefined ? DEFAULT_VELOCITY_WINDOW_SEC : Math.trunc(rawWindow);
    if (velocityMaxTx > 0 && velocityWindowSec > 0) {
      const nowMs =
        typeof input.nowMs === "number" && Number.isFinite(input.nowMs)
          ? input.nowMs
          : Date.now();
      const windowStart = nowMs - velocityWindowSec * 1000;
      const priorInWindow = (input.recentTransactionTimestamps ?? []).filter(
        (timestamp) =>
          typeof timestamp === "number" &&
          Number.isFinite(timestamp) &&
          timestamp >= windowStart &&
          timestamp <= nowMs,
      ).length;
      if (priorInWindow + 1 > velocityMaxTx) {
        reasons.push("VELOCITY_BURST");
      }
    }
  }

  return {
    action: reasons.length > 0 ? "freeze" : "allow",
    reasons,
    projectedCumulativeUsd: centsToUsd(projectedCents),
    projectedDailyUsd: centsToUsd(projectedDailyCents),
    chargeUsd: centsToUsd(chargeCents),
  };
}
