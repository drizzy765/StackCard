import latest from "../../benchmarks/latest.json";
import tests from "../../tests.json";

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
    value: `${tests.count} tests passing · ${tests.command} · ${tests.date}`,
    source: "tests.json",
  },
];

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
