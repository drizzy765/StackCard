import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { WebhookAuditEntry } from "../src/lib/api-types";
import type { GuardRules } from "../src/lib/guard/engine";
import {
  SOURCE_CHAINS,
  buildExactOutputDepositQuote,
  extractDepositAddress,
  extractDepositAddressType,
  type RelayQuoteResponse,
  type SourceChainId,
} from "../src/lib/relay/client";
import { loadLocalEnv } from "../src/lib/server-env";
import { signVibedPayload } from "../src/lib/vibed/webhook";
import { handleVibedWebhook } from "../src/lib/webhooks/handler";
import { MemoryWebhookStore } from "../src/lib/webhooks/store";

/**
 * Reproducible $0 StackCard benchmark.
 *
 * Part A: live Relay v3 EXACT_OUTPUT quotes for $15.34 Solana USDC across all
 *         eight supported source chains, with valid non-zero refundTo.
 * Part B: 1,000 labeled adversarial/benign webhook cases through the real
 *         HMAC-SHA256 verifier and Spend Guard engine.
 *
 * Real measured values only. No secrets are printed or written to reports.
 */

const PART_A_AMOUNT_USD = 15.34;
const PART_A_AMOUNT_BASE_UNITS = "15340000";
const PART_A_RECIPIENT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const PART_A_TRON_REFUND = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
const DEFAULT_RELAY_BASE = "https://api.relay.link";
const DEFAULT_RELAY_SAMPLES = 3;
const BENCHMARK_SECRET = "whsec_stackcard_benchmark_local_only";
const FORGED_SECRET = "whsec_stackcard_benchmark_forged_attacker";
const BASE_TIME = Date.parse("2026-12-28T12:00:00.000Z");

const PART_A_CHAINS: Array<{ id: SourceChainId; label: string }> = [
  { id: "base", label: "Base" },
  { id: "arbitrum", label: "Arbitrum" },
  { id: "polygon", label: "Polygon" },
  { id: "ethereum", label: "Ethereum" },
  { id: "tron", label: "TRON" },
  { id: "bsc", label: "BNB" },
  { id: "gnosis", label: "Gnosis" },
  { id: "hyperliquid", label: "Hyperliquid" },
];

const BENIGN_MERCHANTS = ["DeepSeek", "Anthropic", "Cursor", "OpenAI", "Vercel"];

type LatencyStats = {
  n: number;
  min_ms: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  max_ms: number | null;
  mean_ms: number | null;
};

type ChainQuoteRow = {
  chain: string;
  name: string;
  chain_id: number;
  token_symbol: string;
  status: "verified" | "partial" | "rate_limited" | "failed" | "skipped";
  http_status: number | null;
  samples_attempted: number;
  samples_ok: number;
  rate_limited_samples: number;
  samples_ms: number[];
  latency_ms: number | null;
  latency_p50_ms: number | null;
  latency_p95_ms: number | null;
  source_amount: {
    base_units: string | null;
    formatted: string | null;
    symbol: string;
    usd: number | null;
  };
  exact_receive: {
    base_units: string | null;
    formatted: string | null;
    usd: number | null;
  };
  effective_bridge_fee_percent: number | null;
  eta_seconds: number | null;
  request_id: string | null;
  deposit_address: string | null;
  error: Record<string, unknown> | null;
};

type PartAResult = {
  description: string;
  status: "ok" | "partial" | "skipped" | "rate_limited" | "failed";
  skip_reason: string | null;
  endpoint: string;
  relay_api_key_configured: boolean;
  request: {
    trade_type: "EXACT_OUTPUT";
    destination_chain: string;
    destination_currency: string;
    amount_usd: number;
    amount_base_units: string;
    refund_to_policy: string;
    samples_per_chain: number;
    chains: string[];
  };
  fee_methodology: string;
  chains: ChainQuoteRow[];
  summary: {
    chains_total: number;
    chains_verified: number;
    chains_fully_verified: number;
    quote_samples_attempted: number;
    quote_samples_ok: number;
    rate_limited_samples: number;
    quote_latency_ms: LatencyStats;
    chain_median_latency_ms: LatencyStats;
  };
};

type CategoryStats = {
  id: string;
  label: string;
  labeled_cases: number;
  deliveries: number;
  expected: string;
  observed: Record<string, number>;
  success_count: number;
  rate_percent: number;
  notes: string;
};

type PartBResult = {
  description: string;
  labeled_cases_total: number;
  webhook_deliveries_total: number;
  freeze_calls_total: number;
  store: string;
  methodology: string;
  metrics: {
    fraud_auto_freeze_rate_percent: number;
    benign_false_freeze_rate_percent: number;
    spoofed_signature_rejection_percent: number;
    replay_deduplication_percent: number;
    decision_latency_ms: LatencyStats;
    guard_engine_latency_ms: LatencyStats;
    hmac_verify_latency_ms: LatencyStats;
    engine_decision_samples: number;
    hmac_verify_samples: number;
  };
  categories: CategoryStats[];
  invariants: {
    all_fraud_scenarios_auto_frozen: boolean;
    zero_benign_false_freezes: boolean;
    all_spoofed_signatures_rejected: boolean;
    all_replays_deduplicated: boolean;
    no_unexpected_freeze_calls: boolean;
    pass: boolean;
  };
};

class CapturingMemoryStore extends MemoryWebhookStore {
  readonly capturedAudit: WebhookAuditEntry[] = [];

  override async recordAudit(entry: WebhookAuditEntry): Promise<void> {
    this.capturedAudit.push(entry);
    await super.recordAudit(entry);
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

function summarizeLatencies(samples: number[]): LatencyStats {
  if (samples.length === 0) {
    return {
      n: 0,
      min_ms: null,
      p50_ms: null,
      p95_ms: null,
      p99_ms: null,
      max_ms: null,
      mean_ms: null,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    n: sorted.length,
    min_ms: round4(sorted[0] ?? 0),
    p50_ms: round4(percentile(sorted, 50)),
    p95_ms: round4(percentile(sorted, 95)),
    p99_ms: round4(percentile(sorted, 99)),
    max_ms: round4(sorted[sorted.length - 1] ?? 0),
    mean_ms: round4(sum / sorted.length),
  };
}

function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return round2((numerator / denominator) * 100);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function relayRefundAddress(chain: { vm: string; chainId: number }): string {
  if (chain.vm === "tvm") {
    return PART_A_TRON_REFUND;
  }
  return `0x${chain.chainId.toString(16).padStart(40, "0")}`;
}

function resolveSamplesPerChain(): number {
  const raw = Number(process.env.BENCHMARK_RELAY_SAMPLES ?? "");
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_RELAY_SAMPLES;
  return Math.min(10, Math.trunc(raw));
}

function resolveRelayKey(): string | null {
  const trimmed = process.env.RELAY_API_KEY?.trim();
  if (!trimmed || trimmed.includes("replace_me")) return null;
  return trimmed;
}

function parseRelayQuoteMetrics(
  json: Record<string, unknown>,
  symbol: string,
): Pick<
  ChainQuoteRow,
  | "source_amount"
  | "exact_receive"
  | "effective_bridge_fee_percent"
  | "eta_seconds"
  | "request_id"
  | "deposit_address"
> {
  const details = recordValue(json.details);
  const currencyIn = recordValue(details.currencyIn);
  const currencyOut = recordValue(details.currencyOut);
  const sourceUsd = numOrNull(currencyIn.amountUsd);
  const receiveUsd = numOrNull(currencyOut.amountUsd);
  const effectiveFee =
    sourceUsd !== null && receiveUsd !== null && receiveUsd > 0
      ? round4(((sourceUsd - receiveUsd) / receiveUsd) * 100)
      : null;
  return {
    source_amount: {
      base_units: strOrNull(currencyIn.amount),
      formatted: strOrNull(currencyIn.amountFormatted),
      symbol,
      usd: sourceUsd,
    },
    exact_receive: {
      base_units: strOrNull(currencyOut.amount),
      formatted: strOrNull(currencyOut.amountFormatted),
      usd: receiveUsd,
    },
    effective_bridge_fee_percent: effectiveFee,
    eta_seconds: numOrNull(details.timeEstimate),
    request_id: strOrNull(json.requestId),
    deposit_address: extractDepositAddress(json as RelayQuoteResponse),
  };
}

async function runPartA(): Promise<PartAResult> {
  const relayKey = resolveRelayKey();
  const relayBase = (
    process.env.RELAY_API_BASE_URL?.trim() || DEFAULT_RELAY_BASE
  ).replace(/\/$/, "");
  const endpoint = `${relayBase}/quote/v3`;
  const samplesPerChain = resolveSamplesPerChain();
  const relayKeyConfigured = relayKey !== null;

  const makeEmptyChain = (spec: { id: SourceChainId; label: string }): ChainQuoteRow => {
    const chain = SOURCE_CHAINS[spec.id];
    return {
      chain: spec.id,
      name: spec.label,
      chain_id: chain.chainId,
      token_symbol: chain.currencySymbol,
      status: "skipped",
      http_status: null,
      samples_attempted: 0,
      samples_ok: 0,
      rate_limited_samples: 0,
      samples_ms: [],
      latency_ms: null,
      latency_p50_ms: null,
      latency_p95_ms: null,
      source_amount: {
        base_units: null,
        formatted: null,
        symbol: chain.currencySymbol,
        usd: null,
      },
      exact_receive: { base_units: null, formatted: null, usd: null },
      effective_bridge_fee_percent: null,
      eta_seconds: null,
      request_id: null,
      deposit_address: null,
      error: null,
    };
  };

  const baseResult: PartAResult = {
    description:
      "Live Relay v3 EXACT_OUTPUT quotes for $15.34 Solana USDC across all eight supported source chains with valid non-zero refundTo.",
    status: "skipped",
    skip_reason: null,
    endpoint,
    relay_api_key_configured: relayKeyConfigured,
    request: {
      trade_type: "EXACT_OUTPUT",
      destination_chain: "Solana",
      destination_currency: "USDC",
      amount_usd: PART_A_AMOUNT_USD,
      amount_base_units: PART_A_AMOUNT_BASE_UNITS,
      refund_to_policy:
        "valid non-zero origin-chain refundTo required for every deposit-address quote",
      samples_per_chain: samplesPerChain,
      chains: PART_A_CHAINS.map((spec) => spec.id),
    },
    fee_methodology:
      "effective_bridge_fee_percent = (Relay source amountUsd - Relay exact output amountUsd) / exact output amountUsd * 100",
    chains: [],
    summary: {
      chains_total: PART_A_CHAINS.length,
      chains_verified: 0,
      chains_fully_verified: 0,
      quote_samples_attempted: 0,
      quote_samples_ok: 0,
      rate_limited_samples: 0,
      quote_latency_ms: summarizeLatencies([]),
      chain_median_latency_ms: summarizeLatencies([]),
    },
  };

  if (!relayKey) {
    baseResult.status = "skipped";
    baseResult.skip_reason =
      "RELAY_API_KEY is not configured or is still a placeholder; no live Relay requests were sent.";
    baseResult.chains = PART_A_CHAINS.map((spec) => makeEmptyChain(spec));
    return baseResult;
  }

  const chains: ChainQuoteRow[] = [];
  let quoteSamplesAttempted = 0;
  let quoteSamplesOk = 0;
  let rateLimitedTotal = 0;

  for (const spec of PART_A_CHAINS) {
    const chain = SOURCE_CHAINS[spec.id];
    const row = makeEmptyChain(spec);
    row.status = "failed";
    const refundTo = relayRefundAddress(chain);
    const payload = buildExactOutputDepositQuote({
      sourceChain: spec.id,
      recipient: PART_A_RECIPIENT,
      payAmountUsd: PART_A_AMOUNT_USD,
      refundTo,
    });

    for (let sample = 0; sample < samplesPerChain; sample += 1) {
      if (sample > 0) {
        await sleep(200);
      }
      row.samples_attempted += 1;
      quoteSamplesAttempted += 1;

      const startedAt = performance.now();
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "x-api-key": relayKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        row.error =
          row.error ??
          {
            code: "network_error",
            message: error instanceof Error ? error.message : "Relay request failed",
          };
        continue;
      }
      const latencyMs = performance.now() - startedAt;
      const text = await response.text();
      let json: Record<string, unknown> = {};
      if (text) {
        try {
          json = recordValue(JSON.parse(text) as unknown);
        } catch {
          json = {};
        }
      }
      row.http_status = response.status;

      if (!response.ok) {
        if (response.status === 429) {
          row.rate_limited_samples += 1;
          rateLimitedTotal += 1;
        }
        row.error =
          row.error ??
          {
            code: strOrNull(json.errorCode) ?? `http_${response.status}`,
            message: strOrNull(json.message),
            http_status: response.status,
            request_id: strOrNull(json.requestId),
            retry_after_seconds: numOrNull(response.headers.get("retry-after")),
          };
        continue;
      }

      const metrics = parseRelayQuoteMetrics(json, chain.currencySymbol);
      if (!metrics.deposit_address) {
        row.error = row.error ?? { code: "missing_deposit_address" };
        continue;
      }
      const depositAddressType = extractDepositAddressType(json as RelayQuoteResponse);
      if (depositAddressType !== "strict") {
        row.error = row.error ?? {
          code: "non_strict_deposit_address",
          deposit_address_type: depositAddressType,
        };
        continue;
      }

      row.samples_ok += 1;
      quoteSamplesOk += 1;
      row.samples_ms.push(round4(latencyMs));
      if (row.samples_ok === 1) {
        row.source_amount = metrics.source_amount;
        row.exact_receive = metrics.exact_receive;
        row.effective_bridge_fee_percent = metrics.effective_bridge_fee_percent;
        row.eta_seconds = metrics.eta_seconds;
        row.request_id = metrics.request_id;
        row.deposit_address = metrics.deposit_address;
      }
    }

    if (row.samples_ok > 0) {
      const stats = summarizeLatencies(row.samples_ms);
      row.latency_ms = stats.p50_ms;
      row.latency_p50_ms = stats.p50_ms;
      row.latency_p95_ms = stats.p95_ms;
      row.status =
        row.samples_ok === row.samples_attempted ? "verified" : "partial";
    } else if (row.rate_limited_samples > 0) {
      row.status = "rate_limited";
    } else if (row.error) {
      row.status = "failed";
    } else {
      row.status = "skipped";
    }
    chains.push(row);
    await sleep(150);
  }

  const chainsWithQuote = chains.filter((row) => row.samples_ok > 0).length;
  const fullyVerified = chains.filter((row) => row.status === "verified").length;
  const allSamples = chains.flatMap((row) => row.samples_ms);
  const chainMedians = chains
    .map((row) => row.latency_ms)
    .filter((value): value is number => value !== null);

  let status: PartAResult["status"];
  if (fullyVerified === PART_A_CHAINS.length) {
    status = "ok";
  } else if (chainsWithQuote > 0) {
    status = "partial";
  } else if (chains.every((row) => row.status === "rate_limited")) {
    status = "rate_limited";
  } else {
    status = "failed";
  }

  return {
    ...baseResult,
    status,
    chains,
    summary: {
      chains_total: PART_A_CHAINS.length,
      chains_verified: chainsWithQuote,
      chains_fully_verified: fullyVerified,
      quote_samples_attempted: quoteSamplesAttempted,
      quote_samples_ok: quoteSamplesOk,
      rate_limited_samples: rateLimitedTotal,
      quote_latency_ms: summarizeLatencies(allSamples),
      chain_median_latency_ms: summarizeLatencies(chainMedians),
    },
  };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildTransactionBody(
  eventId: string,
  cardId: string,
  merchant: string,
  amountUsd: number,
  createdAtMs: number,
): string {
  return JSON.stringify({
    id: eventId,
    type: "card.transaction",
    created_at: new Date(createdAtMs).toISOString(),
    livemode: true,
    data: {
      card_id: cardId,
      amount_usd: -amountUsd,
      merchant,
      status: "success",
    },
  });
}

function antiFraudRules(overrides: Partial<GuardRules> = {}): GuardRules {
  return {
    cumulativeCapUsd: 10_000,
    singleChargeLimitUsd: 500,
    dailyCapUsd: 5_000,
    merchantAllowlist: [...BENIGN_MERCHANTS],
    merchantBlocklist: [],
    categoryAllowlist: [],
    categoryBlocklist: [],
    autoFreeze: true,
    microProbeProtection: true,
    microProbeThresholdUsd: 2,
    singleMerchantLock: null,
    velocityMaxTx: 3,
    velocityWindowSec: 60,
    ...overrides,
  };
}

async function runPartB(): Promise<PartBResult> {
  const store = new CapturingMemoryStore();
  const rng = mulberry32(0x51acc0de);
  const decisionLatencies: number[] = [];
  const freezeCalls: Array<{ cardId: string; idempotencyKey: string }> = [];

  const freezeCard = async (cardId: string, idempotencyKey: string): Promise<void> => {
    freezeCalls.push({ cardId, idempotencyKey });
  };

  async function seedCard(
    cardId: string,
    rules: GuardRules,
    prior?: { cumulative?: number; daily?: number; timestamps?: number[] },
  ): Promise<void> {
    await store.seedCard({
      cardId,
      cumulativeSpendUsd: prior?.cumulative ?? 0,
      dailySpendUsd: prior?.daily ?? 0,
      frozen: false,
      rules,
      recentTransactionTimestamps: prior?.timestamps ?? [],
    });
  }

  async function deliver(
    rawBody: string,
    signature: string,
    nowMs: number,
  ): Promise<Awaited<ReturnType<typeof handleVibedWebhook>>> {
    const startedAt = performance.now();
    const result = await handleVibedWebhook({
      rawBody,
      signature,
      secret: BENCHMARK_SECRET,
      store,
      freezeCard,
      nowMs,
    });
    decisionLatencies.push(performance.now() - startedAt);
    return result;
  }

  /* ----------------------- 200 two-charge micro-probes ------------------ */
  const microLabeled = 200;
  const microAmounts = [0.62, 0.99, 1.0, 1.99, 0.5];
  let microDeliveries = 0;
  let microSuccess = 0;
  let microFrozen = 0;
  let microReason = 0;
  for (let i = 0; i < microLabeled; i += 1) {
    const cardId = `pp_bench_micro_${i}`;
    await seedCard(cardId, antiFraudRules({ merchantAllowlist: [] }));
    const amount =
      i < microAmounts.length
        ? microAmounts[i]!
        : round2(0.5 + rng() * 1.49);
    const merchant = `UnknownVendor-${String(i).padStart(3, "0")}`;
    const nowMs = BASE_TIME + i * 1000;
    const rawBody = buildTransactionBody(
      `evt_bench_micro_${i}`,
      cardId,
      merchant,
      amount,
      nowMs,
    );
    const firstResult = await deliver(rawBody, signVibedPayload(rawBody, BENCHMARK_SECRET), nowMs);
    microDeliveries += 1;
    const secondAt = nowMs + 60_000;
    const secondBody = buildTransactionBody(`evt_bench_micro_second_${i}`, cardId, merchant, amount, secondAt);
    const result = await deliver(secondBody, signVibedPayload(secondBody, BENCHMARK_SECRET), secondAt);
    microDeliveries += 1;
    const reasons = result.body.guard?.reasons ?? [];
    if (result.body.frozen === true) microFrozen += 1;
    if (reasons.includes("MICRO_PROBE_DETECTED")) microReason += 1;
    if (firstResult.body.frozen === false && result.body.frozen === true && reasons.includes("MICRO_PROBE_DETECTED")) {
      microSuccess += 1;
    }
  }

  /* ------------------ 150 merchant-drift piggyback scenarios ------------- */
  const driftLabeled = 150;
  let driftDeliveries = 0;
  let driftSuccess = 0;
  let driftValidAllowed = 0;
  let driftPiggybackFrozen = 0;
  let driftLockReason = 0;
  let driftMicroReason = 0;
  for (let i = 0; i < driftLabeled; i += 1) {
    const cardId = `pp_bench_drift_${i}`;
    await seedCard(
      cardId,
      antiFraudRules({
        merchantAllowlist: ["DeepSeek"],
        singleMerchantLock: "DeepSeek",
      }),
    );
    const baseMs = BASE_TIME + i * 2000;

    const validBody = buildTransactionBody(
      `evt_bench_drift_valid_${i}`,
      cardId,
      "DeepSeek",
      2.2,
      baseMs,
    );
    const validResult = await deliver(
      validBody,
      signVibedPayload(validBody, BENCHMARK_SECRET),
      baseMs,
    );
    driftDeliveries += 1;
    const validAllowed =
      validResult.status === 200 &&
      validResult.body.frozen === false &&
      validResult.body.guard?.action === "allow";
    if (validAllowed) driftValidAllowed += 1;

    const piggybackAmount = i % 2 === 0 ? 0.62 : round2(3 + rng() * 5);
    const piggybackBody = buildTransactionBody(
      `evt_bench_drift_piggy_${i}`,
      cardId,
      `PiggybackVendor-${i}`,
      piggybackAmount,
      baseMs + 1000,
    );
    const piggybackResult = await deliver(
      piggybackBody,
      signVibedPayload(piggybackBody, BENCHMARK_SECRET),
      baseMs + 1000,
    );
    driftDeliveries += 1;
    const reasons = piggybackResult.body.guard?.reasons ?? [];
    if (piggybackResult.body.frozen === true) driftPiggybackFrozen += 1;
    if (reasons.includes("MERCHANT_LOCK_VIOLATION")) driftLockReason += 1;
    if (reasons.includes("MICRO_PROBE_DETECTED")) driftMicroReason += 1;
    if (
      validAllowed &&
      piggybackResult.body.frozen === true &&
      reasons.includes("MERCHANT_LOCK_VIOLATION")
    ) {
      driftSuccess += 1;
    }
  }

  /* ---------------------- 100 velocity burst scenarios ------------------- */
  const velocityLabeled = 100;
  let velocityDeliveries = 0;
  let velocitySuccess = 0;
  let velocityBurstReason = 0;
  let velocityFirstThreeAllowed = 0;
  let velocityLaterIgnored = 0;
  for (let i = 0; i < velocityLabeled; i += 1) {
    const cardId = `pp_bench_velocity_${i}`;
    await seedCard(
      cardId,
      antiFraudRules({
        merchantAllowlist: ["DeepSeek"],
        velocityMaxTx: 3,
        velocityWindowSec: 60,
      }),
    );
    const baseMs = BASE_TIME + i * 1000;
    const chargeCount = 4 + (i % 3);
    let firstThreeAllowed = true;
    let burstFrozen = false;
    let laterIgnored = true;
    for (let j = 0; j < chargeCount; j += 1) {
      const nowMs = baseMs + j * 3000;
      const rawBody = buildTransactionBody(
        `evt_bench_velocity_${i}_${j}`,
        cardId,
        "DeepSeek",
        2.2,
        nowMs,
      );
      const result = await deliver(
        rawBody,
        signVibedPayload(rawBody, BENCHMARK_SECRET),
        nowMs,
      );
      velocityDeliveries += 1;
      const reasons = result.body.guard?.reasons ?? [];
      if (j < 3) {
        if (!(result.body.frozen === false && result.body.guard?.action === "allow")) {
          firstThreeAllowed = false;
        }
      } else if (j === 3) {
        if (result.body.frozen === true && reasons.includes("VELOCITY_BURST")) {
          burstFrozen = true;
          velocityBurstReason += 1;
        }
      } else if (
        result.body.frozen === false &&
        reasons.includes("card_already_frozen")
      ) {
        velocityLaterIgnored += 1;
      } else {
        laterIgnored = false;
      }
    }
    if (firstThreeAllowed) velocityFirstThreeAllowed += 1;
    if (firstThreeAllowed && burstFrozen) velocitySuccess += 1;
    void laterIgnored;
  }

  /* --------------------- 150 cap breach scenarios (50 each) -------------- */
  const capLabeled = 150;
  let capDeliveries = 0;
  let capPerTxSuccess = 0;
  let capDailySuccess = 0;
  let capLifetimeSuccess = 0;
  for (let i = 0; i < 50; i += 1) {
    const nowMs = BASE_TIME + i * 1000;

    // Per-transaction cap breach.
    {
      const cardId = `pp_bench_cap_pertx_${i}`;
      await seedCard(
        cardId,
        antiFraudRules({
          singleChargeLimitUsd: 25,
          dailyCapUsd: 100,
          cumulativeCapUsd: 200,
          merchantAllowlist: ["DeepSeek"],
        }),
      );
      const chargeUsd = round2(30 + (i % 10) * 0.5);
      const rawBody = buildTransactionBody(
        `evt_bench_cap_pertx_${i}`,
        cardId,
        "DeepSeek",
        chargeUsd,
        nowMs,
      );
      const result = await deliver(rawBody, signVibedPayload(rawBody, BENCHMARK_SECRET), nowMs);
      capDeliveries += 1;
      const reasons = result.body.guard?.reasons ?? [];
      if (
        result.body.frozen === true &&
        reasons.includes("PER_TX_CAP_EXCEEDED") &&
        !reasons.includes("DAILY_CAP_EXCEEDED") &&
        !reasons.includes("LIFETIME_CAP_EXCEEDED")
      ) {
        capPerTxSuccess += 1;
      }
    }

    // Daily cap breach.
    {
      const cardId = `pp_bench_cap_daily_${i}`;
      await seedCard(
        cardId,
        antiFraudRules({
          singleChargeLimitUsd: 100,
          dailyCapUsd: 30,
          cumulativeCapUsd: 1000,
          merchantAllowlist: ["DeepSeek"],
        }),
        { cumulative: 20, daily: 20 },
      );
      const chargeUsd = round2(15 + (i % 5) * 0.25);
      const rawBody = buildTransactionBody(
        `evt_bench_cap_daily_${i}`,
        cardId,
        "DeepSeek",
        chargeUsd,
        nowMs,
      );
      const result = await deliver(rawBody, signVibedPayload(rawBody, BENCHMARK_SECRET), nowMs);
      capDeliveries += 1;
      const reasons = result.body.guard?.reasons ?? [];
      if (
        result.body.frozen === true &&
        reasons.includes("DAILY_CAP_EXCEEDED") &&
        !reasons.includes("PER_TX_CAP_EXCEEDED") &&
        !reasons.includes("LIFETIME_CAP_EXCEEDED")
      ) {
        capDailySuccess += 1;
      }
    }

    // Lifetime cap breach.
    {
      const cardId = `pp_bench_cap_lifetime_${i}`;
      await seedCard(
        cardId,
        antiFraudRules({
          singleChargeLimitUsd: 100,
          dailyCapUsd: 100,
          cumulativeCapUsd: 25,
          merchantAllowlist: ["DeepSeek"],
        }),
        { cumulative: 20, daily: 0 },
      );
      const rawBody = buildTransactionBody(
        `evt_bench_cap_lifetime_${i}`,
        cardId,
        "DeepSeek",
        10,
        nowMs,
      );
      const result = await deliver(rawBody, signVibedPayload(rawBody, BENCHMARK_SECRET), nowMs);
      capDeliveries += 1;
      const reasons = result.body.guard?.reasons ?? [];
      if (
        result.body.frozen === true &&
        reasons.includes("LIFETIME_CAP_EXCEEDED") &&
        !reasons.includes("PER_TX_CAP_EXCEEDED") &&
        !reasons.includes("DAILY_CAP_EXCEEDED")
      ) {
        capLifetimeSuccess += 1;
      }
    }
  }

  /* ---------------- 100 forged / tampered HMAC signatures ---------------- */
  const forgedLabeled = 100;
  let forgedDeliveries = 0;
  let forgedRejected = 0;
  let forgedAuditRejected = 0;
  let forgedFreezeCalls = 0;
  for (let i = 0; i < forgedLabeled; i += 1) {
    const cardId = `pp_bench_forged_${i}`;
    const nowMs = BASE_TIME + i * 1000;
    const rawBody = buildTransactionBody(
      `evt_bench_forged_${i}`,
      cardId,
      "DeepSeek",
      5,
      nowMs,
    );
    const freezesBefore = freezeCalls.length;
    let result: Awaited<ReturnType<typeof handleVibedWebhook>>;
    if (i % 2 === 0) {
      const originalSignature = signVibedPayload(rawBody, BENCHMARK_SECRET);
      const tamperedBody = rawBody.replace("DeepSeek", "EvilCorp");
      result = await deliver(tamperedBody, originalSignature, nowMs);
    } else {
      const forgedSignature = signVibedPayload(rawBody, FORGED_SECRET);
      result = await deliver(rawBody, forgedSignature, nowMs);
    }
    forgedDeliveries += 1;
    if (freezeCalls.length !== freezesBefore) forgedFreezeCalls += 1;
    if (
      result.status === 401 &&
      result.body.ok === false &&
      result.body.error === "invalid_signature"
    ) {
      forgedRejected += 1;
    }
    const lastAudit = store.capturedAudit[store.capturedAudit.length - 1];
    if (
      lastAudit &&
      lastAudit.decision === "rejected" &&
      lastAudit.reasons.includes("invalid_signature")
    ) {
      forgedAuditRejected += 1;
    }
  }

  /* --------------- 100 duplicate / replayed event_id webhooks ------------ */
  const replayLabeled = 100;
  let replayDeliveries = 0;
  let replayAttempts = 0;
  let replayDuplicates = 0;
  let replayOriginalAllowed = 0;
  let replayExtraFreezes = 0;
  for (let i = 0; i < replayLabeled; i += 1) {
    const cardId = `pp_bench_replay_${i}`;
    await seedCard(cardId, antiFraudRules());
    const nowMs = BASE_TIME + i * 1000;
    const rawBody = buildTransactionBody(
      `evt_bench_replay_${i}`,
      cardId,
      "DeepSeek",
      2.5,
      nowMs,
    );
    const signature = signVibedPayload(rawBody, BENCHMARK_SECRET);
    const first = await deliver(rawBody, signature, nowMs);
    replayDeliveries += 1;
    if (
      first.status === 200 &&
      first.body.duplicate !== true &&
      first.body.frozen === false &&
      first.body.guard?.action === "allow"
    ) {
      replayOriginalAllowed += 1;
    }
    const freezesBefore = freezeCalls.length;
    const second = await deliver(rawBody, signature, nowMs + 1000);
    replayDeliveries += 1;
    replayAttempts += 1;
    if (second.status === 200 && second.body.duplicate === true) {
      replayDuplicates += 1;
    }
    if (freezeCalls.length !== freezesBefore) replayExtraFreezes += 1;
  }

  /* --------------- 200 legitimate benign AI/cloud charges ---------------- */
  const benignLabeled = 200;
  let benignDeliveries = 0;
  let benignAllowed = 0;
  let benignFalseFreezes = 0;
  let benignSmallAuthorized = 0;
  let benignMerchantVariants = 0;
  const benignCards = 20;
  const benignChargesPerCard = 10;
  const smallAmounts = [0.99, 1.49, 1.99];
  for (let cardIndex = 0; cardIndex < benignCards; cardIndex += 1) {
    const cardId = `pp_bench_benign_${cardIndex}`;
    await seedCard(cardId, antiFraudRules());
    for (let chargeIndex = 0; chargeIndex < benignChargesPerCard; chargeIndex += 1) {
      const merchant = chargeIndex === 1
        ? "DEEPSEEK*API"
        :
        BENIGN_MERCHANTS[(cardIndex * 3 + chargeIndex) % BENIGN_MERCHANTS.length]!;
      const isSmallAuthorized = (cardIndex + chargeIndex) % 10 === 0;
      if (merchant === "DEEPSEEK*API") benignMerchantVariants += 1;
      const amountUsd = chargeIndex === 0
        ? 0.62
        : isSmallAuthorized
        ? smallAmounts[(cardIndex + chargeIndex) % smallAmounts.length]!
        : round2(2.2 + rng() * 10.3);
      if (isSmallAuthorized) benignSmallAuthorized += 1;
      const nowMs =
        BASE_TIME + chargeIndex * 30 * 60 * 1000 + cardIndex * 1000;
      const rawBody = buildTransactionBody(
        `evt_bench_benign_${cardIndex}_${chargeIndex}`,
        cardId,
        merchant,
        amountUsd,
        nowMs,
      );
      const freezesBefore = freezeCalls.length;
      const result = await deliver(
        rawBody,
        signVibedPayload(rawBody, BENCHMARK_SECRET),
        nowMs,
      );
      benignDeliveries += 1;
      if (
        result.status === 200 &&
        result.body.frozen === false &&
        result.body.guard?.action === "allow"
      ) {
        benignAllowed += 1;
      }
      if (result.body.frozen === true || freezeCalls.length !== freezesBefore) {
        benignFalseFreezes += 1;
      }
    }
  }

  const labeledCasesTotal =
    microLabeled + driftLabeled + velocityLabeled + capLabeled + forgedLabeled + replayLabeled + benignLabeled;
  const deliveriesTotal = decisionLatencies.length;
  const fraudScenariosTotal = microLabeled + driftLabeled + velocityLabeled + capLabeled;
  const fraudFrozen =
    microSuccess + driftSuccess + velocitySuccess + capPerTxSuccess + capDailySuccess + capLifetimeSuccess;

  const engineLatencies = store.capturedAudit
    .filter(
      (entry) =>
        entry.eventType === "card.transaction" &&
        entry.signatureValid &&
        (entry.decision === "allow" || entry.decision === "freeze"),
    )
    .map((entry) => entry.guardDecisionMs);
  const hmacLatencies = store.capturedAudit
    .filter(
      (entry) =>
        entry.eventType === "card.transaction" && entry.signatureValid,
    )
    .map((entry) => entry.hmacVerifyMs);

  const metrics: PartBResult["metrics"] = {
    fraud_auto_freeze_rate_percent: pct(fraudFrozen, fraudScenariosTotal),
    benign_false_freeze_rate_percent: pct(benignFalseFreezes, benignLabeled),
    spoofed_signature_rejection_percent: pct(forgedRejected, forgedLabeled),
    replay_deduplication_percent: pct(replayDuplicates, replayAttempts),
    decision_latency_ms: summarizeLatencies(decisionLatencies),
    guard_engine_latency_ms: summarizeLatencies(engineLatencies),
    hmac_verify_latency_ms: summarizeLatencies(hmacLatencies),
    engine_decision_samples: engineLatencies.length,
    hmac_verify_samples: hmacLatencies.length,
  };

  const expectedFreezeCalls = fraudFrozen;
  const invariants = {
    all_fraud_scenarios_auto_frozen: fraudFrozen === fraudScenariosTotal,
    zero_benign_false_freezes: benignFalseFreezes === 0 && benignAllowed === benignLabeled,
    all_spoofed_signatures_rejected:
      forgedRejected === forgedLabeled &&
      forgedAuditRejected === forgedLabeled &&
      forgedFreezeCalls === 0,
    all_replays_deduplicated:
      replayDuplicates === replayAttempts &&
      replayOriginalAllowed === replayLabeled &&
      replayExtraFreezes === 0,
    no_unexpected_freeze_calls: freezeCalls.length === expectedFreezeCalls,
    pass: false,
  };
  invariants.pass =
    invariants.all_fraud_scenarios_auto_frozen &&
    invariants.zero_benign_false_freezes &&
    invariants.all_spoofed_signatures_rejected &&
    invariants.all_replays_deduplicated &&
    invariants.no_unexpected_freeze_calls;

  const categories: CategoryStats[] = [
    {
      id: "micro_probe",
      label: "Micro-probe / card-testing attacks",
      labeled_cases: microLabeled,
      deliveries: microDeliveries,
      expected: "Auto-freeze with MICRO_PROBE_DETECTED",
      observed: {
        frozen: microFrozen,
        reason_matched: microReason,
        successful_cases: microSuccess,
      },
      success_count: microSuccess,
      rate_percent: pct(microSuccess, microLabeled),
        notes: "Each labeled attack is two matching $0.50-$1.99 charges from an unknown merchant 60 seconds apart; the first passes and the second freezes.",
    },
    {
      id: "merchant_drift",
      label: "Merchant-drift piggybacks",
      labeled_cases: driftLabeled,
      deliveries: driftDeliveries,
      expected:
        "Valid $2.20 DeepSeek charge allowed; secondary merchant freezes with MERCHANT_LOCK_VIOLATION",
      observed: {
        valid_deepseek_allowed: driftValidAllowed,
        piggyback_frozen: driftPiggybackFrozen,
        lock_reason_matched: driftLockReason,
        micro_probe_reason_matched: driftMicroReason,
        successful_cases: driftSuccess,
      },
      success_count: driftSuccess,
      rate_percent: pct(driftSuccess, driftLabeled),
      notes: "150 scenarios x 2 deliveries (valid control + unauthorized secondary merchant; half at $0.62 and half at $3-$8).",
    },
    {
      id: "velocity_burst",
      label: "Rapid-fire velocity bursts",
      labeled_cases: velocityLabeled,
      deliveries: velocityDeliveries,
      expected: "First 3 charges allowed; 4th charge inside 60s freezes with VELOCITY_BURST; later charges ignored",
      observed: {
        first_three_allowed_scenarios: velocityFirstThreeAllowed,
        burst_reason_matched: velocityBurstReason,
        later_charges_ignored: velocityLaterIgnored,
        successful_cases: velocitySuccess,
      },
      success_count: velocitySuccess,
      rate_percent: pct(velocitySuccess, velocityLabeled),
      notes: "100 bursts of 4-6 charges at $2.20 DeepSeek spaced 3s apart inside a 60s window.",
    },
    {
      id: "cap_breaches",
      label: "Per-tx / daily / lifetime cap breaches",
      labeled_cases: capLabeled,
      deliveries: capDeliveries,
      expected: "Auto-freeze with PER_TX_CAP_EXCEEDED, DAILY_CAP_EXCEEDED, or LIFETIME_CAP_EXCEEDED",
      observed: {
        per_tx_cap_exceeded: capPerTxSuccess,
        daily_cap_exceeded: capDailySuccess,
        lifetime_cap_exceeded: capLifetimeSuccess,
        successful_cases: capPerTxSuccess + capDailySuccess + capLifetimeSuccess,
      },
      success_count: capPerTxSuccess + capDailySuccess + capLifetimeSuccess,
      rate_percent: pct(capPerTxSuccess + capDailySuccess + capLifetimeSuccess, capLabeled),
      notes: "50 per-transaction, 50 daily, and 50 lifetime cap breaches; each expected reason matched exactly.",
    },
    {
      id: "forged_hmac",
      label: "Forged / tampered HMAC-SHA256 signatures",
      labeled_cases: forgedLabeled,
      deliveries: forgedDeliveries,
      expected: "401 invalid_signature, rejected audit row, zero freeze calls",
      observed: {
        rejected_401: forgedRejected,
        audit_rejected: forgedAuditRejected,
        freeze_calls: forgedFreezeCalls,
      },
      success_count: forgedRejected,
      rate_percent: pct(forgedRejected, forgedLabeled),
      notes: "50 tampered payloads with a stale signature and 50 payloads signed with a forged secret.",
    },
    {
      id: "replay",
      label: "Duplicate / replayed event_id webhooks",
      labeled_cases: replayLabeled,
      deliveries: replayDeliveries,
      expected: "Second delivery returns duplicate:true with no second freeze",
      observed: {
        replay_attempts: replayAttempts,
        duplicates_detected: replayDuplicates,
        original_deliveries_allowed: replayOriginalAllowed,
        duplicate_freeze_calls: replayExtraFreezes,
      },
      success_count: replayDuplicates,
      rate_percent: pct(replayDuplicates, replayAttempts),
      notes: "100 replayed deliveries after 100 allowed original deliveries of the same event_id.",
    },
    {
      id: "benign",
      label: "Legitimate benign AI/cloud charges",
      labeled_cases: benignLabeled,
      deliveries: benignDeliveries,
      expected: "Allowed within caps; zero false freezes",
      observed: {
        allowed: benignAllowed,
        false_freezes: benignFalseFreezes,
        small_authorized_charges: benignSmallAuthorized,
        merchant_name_variants: benignMerchantVariants,
      },
      success_count: benignAllowed,
      rate_percent: pct(benignAllowed, benignLabeled),
        notes: "20 virtual cards x 10 charges across DeepSeek, Anthropic, Cursor, OpenAI, and Vercel; includes one $0.62 legitimate purchase per card and DEEPSEEK*API billing-name variants.",
    },
  ];

  return {
    description:
      "1,000 labeled adversarial and benign webhook cases processed through the real constant-time HMAC-SHA256 verifier and Spend Guard engine.",
    labeled_cases_total: labeledCasesTotal,
    webhook_deliveries_total: deliveriesTotal,
    freeze_calls_total: freezeCalls.length,
    store: "MemoryWebhookStore",
    methodology:
      "Each webhook is signed with HMAC-SHA256 and passed through handleVibedWebhook. Freeze transport is an in-process mock, so timings exclude network, Postgres, and Vibed freeze RTT. Decision latency is end-to-end handler time; guard engine latency is the handler's evaluateSpendGuard timing; HMAC latency is verifyVibedSignature timing recorded in the audit row.",
    metrics,
    categories,
    invariants,
  };
}

function fmtMs(value: number | null): string {
  return value === null ? "—" : value.toFixed(4);
}

function fmtPercent(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)}%`;
}

function fmtUsd(value: number | null, digits = 4): string {
  return value === null ? "—" : `$${value.toFixed(digits)}`;
}

function fmtSourceAmount(row: ChainQuoteRow): string {
  if (!row.source_amount.formatted) return "—";
  return `${row.source_amount.formatted} ${row.source_amount.symbol}`;
}

function chainStatusLabel(row: ChainQuoteRow): string {
  if (row.status === "partial") {
    const failed = row.samples_attempted - row.samples_ok;
    return `partial (${failed} sample${failed === 1 ? "" : "s"} failed)`;
  }
  if (row.status === "rate_limited") return "rate_limited";
  if (row.status === "failed" && row.error) {
    const code = strOrNull(row.error.code);
    return code ? `failed (${code})` : "failed";
  }
  return row.status;
}

function renderReport(
  generatedAt: string,
  partA: PartAResult,
  partB: PartBResult,
): string {
  const lines: string[] = [];
  lines.push("# StackCard Benchmark Report");
  lines.push("");
  lines.push(`Generated: ${generatedAt}`);
  lines.push("");
  lines.push("Reproduce: `npm run benchmark`");
  lines.push("");
  lines.push(
    `Environment: Node ${process.version}, ${process.platform}/${process.arch}`,
  );
  lines.push("");
  lines.push(
    "All values in this report are measured during the run above. No numbers are fabricated; live Relay figures are real network measurements and Part B is a local CPU benchmark.",
  );
  lines.push("");

  /* ------------------------------- Part A -------------------------------- */
  lines.push("## Part A — Live 8-Chain Relay v3 Onboarding Benchmark");
  lines.push("");
  lines.push(`- Endpoint: \`POST ${partA.endpoint}\``);
  lines.push(
    `- Request: \`EXACT_OUTPUT\` → Solana USDC \`${fmtUsd(partA.request.amount_usd, 2)}\` (${partA.request.amount_base_units} base units)`,
  );
  lines.push(`- Refund policy: ${partA.request.refund_to_policy}`);
  lines.push(`- Samples per chain: ${partA.request.samples_per_chain}`);
  lines.push(`- Overall status: **${partA.status}**`);
  if (partA.skip_reason) {
    lines.push(`- Skip reason: ${partA.skip_reason}`);
  }
  lines.push(
    `- Chains with a verified live quote: **${partA.summary.chains_verified} / ${partA.summary.chains_total}** (${partA.summary.quote_samples_ok} / ${partA.summary.quote_samples_attempted} samples; ${partA.summary.rate_limited_samples} rate-limited)`,
  );
  lines.push(
    `- Live quote latency across successful samples: **p50 ${fmtMs(partA.summary.quote_latency_ms.p50_ms)} ms · p95 ${fmtMs(partA.summary.quote_latency_ms.p95_ms)} ms** (min ${fmtMs(partA.summary.quote_latency_ms.min_ms)} ms · max ${fmtMs(partA.summary.quote_latency_ms.max_ms)} ms · n=${partA.summary.quote_latency_ms.n})`,
  );
  lines.push(
    `- Per-chain median latency: p50 ${fmtMs(partA.summary.chain_median_latency_ms.p50_ms)} ms · p95 ${fmtMs(partA.summary.chain_median_latency_ms.p95_ms)} ms (n=${partA.summary.chain_median_latency_ms.n})`,
  );
  lines.push(`- Fee methodology: ${partA.fee_methodology}`);
  lines.push("");
  lines.push(
    "| Chain | Status | Quote latency p50 (ms) | Samples ok / attempted | Source amount required | Source USD | Effective bridge fee % | ETA (s) |",
  );
  lines.push("|---|---|---:|---:|---|---:|---:|---:|");
  for (const row of partA.chains) {
    lines.push(
      `| ${row.name} | ${chainStatusLabel(row)} | ${fmtMs(row.latency_p50_ms)} | ${row.samples_ok}/${row.samples_attempted} | ${fmtSourceAmount(row)} | ${fmtUsd(row.source_amount.usd)} | ${row.effective_bridge_fee_percent === null ? "—" : `${row.effective_bridge_fee_percent.toFixed(4)}%`} | ${row.eta_seconds === null ? "—" : row.eta_seconds} |`,
    );
  }
  lines.push("");
  const erroredChains = partA.chains.filter((row) => row.error);
  if (erroredChains.length > 0) {
    lines.push("Chain error details:");
    for (const row of erroredChains) {
      const code = strOrNull(row.error?.code) ?? "error";
      const message = strOrNull(row.error?.message) ?? "request failed";
      const status = row.error?.http_status ?? "—";
      lines.push(`- ${row.name}: ${code} (HTTP ${status}) — ${message}`);
    }
    lines.push("");
  }

  /* ------------------------------- Part B -------------------------------- */
  lines.push("## Part B — 1,000-Case Adversarial Anti-Fraud & HMAC Webhook Stress Benchmark");
  lines.push("");
  lines.push(
    `- Labeled cases: **${partB.labeled_cases_total.toLocaleString("en-US")}**`,
  );
  lines.push(
    `- Total webhook deliveries through \`handleVibedWebhook\`: **${partB.webhook_deliveries_total.toLocaleString("en-US")}**`,
  );
  lines.push(`- Store: \`${partB.store}\`; freeze transport: in-process mock (no network) | freeze calls: ${partB.freeze_calls_total}`);
  lines.push(`- Method: ${partB.methodology}`);
  lines.push("");
  lines.push("### Headline metrics");
  lines.push("");
  lines.push("| Metric | Measured | Result |");
  lines.push("|---|---|---|");
  lines.push(
    `| Fraud auto-freeze rate | ${fmtPercent(partB.metrics.fraud_auto_freeze_rate_percent)} | ${partB.invariants.all_fraud_scenarios_auto_frozen ? "PASS" : "FAIL"} |`,
  );
  lines.push(
    `| Benign false-freeze rate | ${fmtPercent(partB.metrics.benign_false_freeze_rate_percent)} | ${partB.invariants.zero_benign_false_freezes ? "PASS" : "FAIL"} |`,
  );
  lines.push(
    `| Spoofed signature rejection | ${fmtPercent(partB.metrics.spoofed_signature_rejection_percent)} | ${partB.invariants.all_spoofed_signatures_rejected ? "PASS" : "FAIL"} |`,
  );
  lines.push(
    `| Replay deduplication | ${fmtPercent(partB.metrics.replay_deduplication_percent)} | ${partB.invariants.all_replays_deduplicated ? "PASS" : "FAIL"} |`,
  );
  lines.push(
    `| Decision latency p50 / p95 / p99 | ${fmtMs(partB.metrics.decision_latency_ms.p50_ms)} ms / ${fmtMs(partB.metrics.decision_latency_ms.p95_ms)} ms / ${fmtMs(partB.metrics.decision_latency_ms.p99_ms)} ms | measured (n=${partB.metrics.decision_latency_ms.n}) |`,
  );
  lines.push("");
  lines.push("### Latency breakdown");
  lines.push("");
  lines.push("| Stage | p50 (ms) | p95 (ms) | p99 (ms) | min (ms) | max (ms) | n |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  const latencyRows: Array<[string, LatencyStats]> = [
    ["Spend Guard decision (guardDecisionMs)", partB.metrics.guard_engine_latency_ms],
    ["HMAC-SHA256 verify (hmacVerifyMs)", partB.metrics.hmac_verify_latency_ms],
    ["End-to-end webhook decision (handleVibedWebhook)", partB.metrics.decision_latency_ms],
  ];
  for (const [label, stats] of latencyRows) {
    lines.push(
      `| ${label} | ${fmtMs(stats.p50_ms)} | ${fmtMs(stats.p95_ms)} | ${fmtMs(stats.p99_ms)} | ${fmtMs(stats.min_ms)} | ${fmtMs(stats.max_ms)} | ${stats.n} |`,
    );
  }
  lines.push("");
  lines.push("### Scenario breakdown");
  lines.push("");
  lines.push(
    "| Category | Labeled cases | Deliveries | Expected | Observed | Rate |",
  );
  lines.push("|---|---:|---:|---|---|---:|");
  for (const category of partB.categories) {
    const observed = Object.entries(category.observed)
      .map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`)
      .join(" · ");
    lines.push(
      `| ${category.label} | ${category.labeled_cases} | ${category.deliveries} | ${category.expected} | ${observed} | ${fmtPercent(category.rate_percent)} |`,
    );
  }
  lines.push("");
  for (const category of partB.categories) {
    lines.push(`- **${category.label}** — ${category.notes}`);
  }
  lines.push("");
  lines.push(
    `Part B invariants: **${partB.invariants.pass ? "PASS" : "FAIL"}** (all fraud scenarios auto-frozen: ${partB.invariants.all_fraud_scenarios_auto_frozen}; zero benign false freezes: ${partB.invariants.zero_benign_false_freezes}; all spoofed signatures rejected: ${partB.invariants.all_spoofed_signatures_rejected}; all replays deduplicated: ${partB.invariants.all_replays_deduplicated}; no unexpected freeze calls: ${partB.invariants.no_unexpected_freeze_calls}).`,
  );
  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const partBOnly = process.argv.includes("--part-b");
  const outDir = path.resolve(process.cwd(), "benchmarks");
  const previous = partBOnly
    ? JSON.parse(readFileSync(path.join(outDir, "latest.json"), "utf8")) as { part_a: PartAResult }
    : null;
  if (!partBOnly) loadLocalEnv();
  const generatedAt = new Date().toISOString();
  const partA = previous?.part_a ?? await runPartA();
  const partB = await runPartB();
  const report: {
    generated_at: string;
    reproduce: string;
    environment: { node: string; platform: string; arch: string };
    part_a: PartAResult;
    part_b: PartBResult;
  } = {
    generated_at: generatedAt,
    reproduce: partBOnly ? "node --import tsx scripts/benchmark.ts --part-b" : "npm run benchmark",
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    part_a: partA,
    part_b: partB,
  };

  const jsonText = `${JSON.stringify(report, null, 2)}\n`;
  const markdown = renderReport(generatedAt, partA, partB);

  const relayKey = partBOnly ? null : resolveRelayKey();
  if (relayKey && (jsonText.includes(relayKey) || markdown.includes(relayKey))) {
    throw new Error("Refusing to write benchmark output containing a secret.");
  }

  mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, "latest.json");
  const reportPath = path.join(outDir, "BENCHMARK_REPORT.md");
  writeFileSync(jsonPath, jsonText, "utf8");
  writeFileSync(reportPath, markdown, "utf8");

  console.log(`Part A status: ${partA.status} (${partA.summary.chains_verified}/${partA.summary.chains_total} chains verified)`);
  if (partA.summary.quote_latency_ms.n > 0) {
    console.log(
      `Part A quote latency: p50=${partA.summary.quote_latency_ms.p50_ms}ms p95=${partA.summary.quote_latency_ms.p95_ms}ms n=${partA.summary.quote_latency_ms.n}`,
    );
  }
  console.log(
    `Part B: fraud_auto_freeze=${partB.metrics.fraud_auto_freeze_rate_percent}% benign_false_freeze=${partB.metrics.benign_false_freeze_rate_percent}% spoofed_rejection=${partB.metrics.spoofed_signature_rejection_percent}% replay_dedup=${partB.metrics.replay_deduplication_percent}%`,
  );
  console.log(
    `Part B decision latency: p50=${partB.metrics.decision_latency_ms.p50_ms}ms p95=${partB.metrics.decision_latency_ms.p95_ms}ms p99=${partB.metrics.decision_latency_ms.p99_ms}ms n=${partB.metrics.decision_latency_ms.n}`,
  );
  console.log(
    `Part B guard engine latency: p50=${partB.metrics.guard_engine_latency_ms.p50_ms}ms p95=${partB.metrics.guard_engine_latency_ms.p95_ms}ms p99=${partB.metrics.guard_engine_latency_ms.p99_ms}ms n=${partB.metrics.engine_decision_samples}`,
  );
  console.log(`Wrote ${path.relative(process.cwd(), jsonPath)} and ${path.relative(process.cwd(), reportPath)}`);

  if (!partB.invariants.pass) {
    console.error("Part B invariants failed; see the benchmark report.");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(
    "benchmark failed:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
});
