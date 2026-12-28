import latest from "../../benchmarks/latest.json";

export const benchmarkData = latest;
export const partA = benchmarkData.part_a;
export const partB = benchmarkData.part_b;

export type BenchmarkCategory = (typeof benchmarkData.part_b.categories)[number];
export type BenchmarkChain = (typeof benchmarkData.part_a.chains)[number];

export type BenchmarkLatencyStats = {
  n: number;
  min_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
  mean_ms: number;
};

function categoryById(categoryId: string): BenchmarkCategory | undefined {
  return benchmarkData.part_b.categories.find((item) => item.id === categoryId);
}

function observedNumber(categoryId: string, key: string): number | null {
  const category = categoryById(categoryId);
  if (!category) return null;
  const observed = category.observed as Record<string, unknown>;
  const value = observed[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sumCategoryField(
  categoryIds: readonly string[],
  field: "success_count" | "labeled_cases",
): number {
  return categoryIds.reduce((sum, id) => {
    const category = categoryById(id);
    return sum + (category ? category[field] : 0);
  }, 0);
}

/** Categories whose expected outcome is an automatic freeze. */
const FRAUD_FREEZE_CATEGORY_IDS = [
  "micro_probe",
  "merchant_drift",
  "velocity_burst",
  "cap_breaches",
] as const;

export const fraudAutoFreezeCounts = {
  frozen: sumCategoryField(FRAUD_FREEZE_CATEGORY_IDS, "success_count"),
  total: sumCategoryField(FRAUD_FREEZE_CATEGORY_IDS, "labeled_cases"),
};

export const benignFalseFreezeCounts = {
  falseFreezes: observedNumber("benign", "false_freezes"),
  total: categoryById("benign")?.labeled_cases ?? null,
};

export const spoofedSignatureCounts = {
  rejected: observedNumber("forged_hmac", "rejected_401"),
  total: categoryById("forged_hmac")?.labeled_cases ?? null,
};

export const replayDeduplicationCounts = {
  deduplicated: observedNumber("replay", "duplicates_detected"),
  total: observedNumber("replay", "replay_attempts"),
};

function feeValue(chain: BenchmarkChain): number {
  const value = chain.effective_bridge_fee_percent;
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : Number.POSITIVE_INFINITY;
}

export const chainsByFee = [...partA.chains].sort(
  (left, right) => feeValue(left) - feeValue(right),
);

const RECOMMENDED_ROUTE_LIMIT = 3;

export const recommendedChainIds = new Set(
  chainsByFee
    .filter((chain) => Number.isFinite(feeValue(chain)))
    .slice(0, RECOMMENDED_ROUTE_LIMIT)
    .map((chain) => chain.chain),
);

export const latencyRows: Array<{
  key: string;
  label: string;
  metric: BenchmarkLatencyStats;
}> = [
  {
    key: "end_to_end",
    label: "End-to-end webhook decision",
    metric: benchmarkData.part_b.metrics.decision_latency_ms,
  },
  {
    key: "guard_engine",
    label: "Spend Guard engine decision",
    metric: benchmarkData.part_b.metrics.guard_engine_latency_ms,
  },
  {
    key: "hmac_verify",
    label: "HMAC-SHA256 verify",
    metric: benchmarkData.part_b.metrics.hmac_verify_latency_ms,
  },
];

export const landingVerifiedStats = [
  {
    label: "Relay chains verified",
    value: `${partA.summary.chains_verified}/${partA.summary.chains_total}`,
  },
  {
    label: "Fraud auto-freeze rate",
    value: `${partB.metrics.fraud_auto_freeze_rate_percent}%`,
  },
  {
    label: "Benign false-freeze rate",
    value: `${partB.metrics.benign_false_freeze_rate_percent}%`,
  },
  {
    label: "Decision latency p50",
    value: `${partB.metrics.decision_latency_ms.p50_ms} ms`,
  },
];

export function formatCount(
  numerator: number | null,
  denominator: number | null,
): string {
  if (numerator === null || denominator === null) return "—";
  return `${numerator}/${denominator}`;
}

export function formatObserved(observed: unknown): string {
  if (!observed || typeof observed !== "object") return "";
  return Object.entries(observed as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
    .map(([key, value]) => `${key.replace(/_/g, " ")} ${value}`)
    .join(" · ");
}
