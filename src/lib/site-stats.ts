import latest from "../../benchmarks/latest.json";
import tests from "../../tests.json";
import type { StatsResponse } from "@/lib/api-types";
import {
  benignFalseFreezeCounts,
  formatCount,
  fraudAutoFreezeCounts,
} from "@/lib/benchmarks-view";

const relayEtas = [
  ...new Set(
    latest.part_a.chains
      .map((chain) => chain.eta_seconds)
      .filter((value): value is number => typeof value === "number"),
  ),
].sort((left, right) => left - right);

/** Sourced relay ETA label, e.g. "~1 s", derived from benchmarks/latest.json. */
export const relayEtaLabel =
  relayEtas.length > 0 ? relayEtas.map((seconds) => `~${seconds} s`).join(" / ") : "—";

export const HERO_PROOF_LINE = `Spend Guard froze ${formatCount(
  fraudAutoFreezeCounts.frozen,
  fraudAutoFreezeCounts.total,
)} simulated fraud charges and ${formatCount(
  benignFalseFreezeCounts.falseFreezes,
  benignFalseFreezeCounts.total,
)} normal ones · ${latest.part_a.summary.chains_verified}/${
  latest.part_a.summary.chains_total
} chains quote live · AI agents get capped cards through MCP without seeing the card number.`;

export const HERO_PROOF_STATS = [
  {
    label: "Relay quote ETA",
    value: relayEtaLabel,
    source: "benchmarks/latest.json",
  },
  {
    label: "Guard decision p99",
    value: `${latest.part_b.metrics.guard_engine_latency_ms.p99_ms} ms`,
    source: "benchmarks/latest.json",
  },
  {
    label: "Automated tests",
    value: `${tests.count} tests`,
    source: `tests.json · ${tests.date}`,
  },
];

export type LandingLiveStat = {
  key: "sandboxVisitors" | "cardsIssued" | "autoFreezes";
  label: string;
  value: number;
};

/** Only show honest live counters above zero. */
export function landingLiveStats(stats: StatsResponse): LandingLiveStat[] {
  return [
    {
      key: "sandboxVisitors" as const,
      label: "Sandbox tries",
      value: stats.sandboxVisitors,
    },
    {
      key: "cardsIssued" as const,
      label: "Virtual cards issued",
      value: stats.cardsIssued,
    },
    {
      key: "autoFreezes" as const,
      label: "Auto-freezes",
      value: stats.autoFreezes,
    },
  ].filter((item) => item.value > 0);
}

export const SAMPLE_AUDIT_ROWS = [
  {
    event: "card.transaction",
    latency: `${latest.part_b.metrics.decision_latency_ms.p50_ms} ms`,
    source:
      "benchmarks/latest.json · decision_latency_ms.p50_ms",
  },
  {
    event: "card.transaction",
    latency: `${latest.part_b.metrics.decision_latency_ms.p95_ms} ms`,
    source:
      "benchmarks/latest.json · decision_latency_ms.p95_ms",
  },
  {
    event: "card.otp",
    latency: `${latest.part_b.metrics.hmac_verify_latency_ms.p50_ms} ms`,
    source:
      "benchmarks/latest.json · hmac_verify_latency_ms.p50_ms",
  },
];
