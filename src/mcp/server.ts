import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { isValidNonZeroAddressForVm } from "@/lib/addresses";
import {
  DATABASE_PROBE_TIMEOUT_MS,
  classifyDatabaseError,
  probeDatabaseConnection,
} from "@/lib/db";
import {
  DEFAULT_MICRO_PROBE_THRESHOLD_USD,
  DEFAULT_VELOCITY_MAX_TX,
  DEFAULT_VELOCITY_WINDOW_SEC,
  type GuardRules,
} from "@/lib/guard/engine";
import { toGuardRulesPayload } from "@/lib/guard/rules";
import {
  RelayClient,
  SOURCE_CHAINS,
  isSourceChainId,
  type RelayQuoteResponse,
} from "@/lib/relay/client";
import { mapRelayQuote } from "@/lib/relay/format";
import { loadLocalEnv } from "@/lib/server-env";
import {
  createVibedClient,
  type CreatePaymentInput,
  type VibedClient,
  type VibedMode,
  type VibedPayment,
} from "@/lib/vibed/client";
import {
  MemoryWebhookStore,
  PostgresWebhookStore,
  type WebhookStore,
} from "@/lib/webhooks/store";
import type { SourceChainId } from "@/lib/api-types";

export const SUPPORTED_SOURCE_CHAINS: SourceChainId[] = [
  "base",
  "arbitrum",
  "polygon",
  "ethereum",
  "tron",
  "bsc",
  "gnosis",
  "hyperliquid",
];

const DEFAULT_QUOTE_AMOUNT_USD = 15.34;
const DEFAULT_FUNDING_AMOUNT_USD = 5;
const MAX_CAP_USD = 1_000_000;
const MAX_FUNDING_USD = 100_000;
const MAX_MERCHANTS = 50;
const MAX_MERCHANT_LENGTH = 100;
const MAX_CARD_ID_LENGTH = 128;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const E164_RE = /^\+[1-9]\d{7,14}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]+$/;

export type McpVibedClient = Pick<
  VibedClient,
  "createPayment" | "freezeCard" | "paySandboxPayment" | "activateSandboxCard" | "getCard"
>;

export type McpDependencies = {
  store?: WebhookStore;
  mode?: VibedMode;
  now?: () => number;
  newId?: () => string;
  createRelayClient?: () => Pick<RelayClient, "quoteExactOutputDeposit">;
  createVibedClient?: (mode: VibedMode) => McpVibedClient;
  /** Connectivity probe for Postgres reachability; defaults to probeDatabaseConnection. */
  checkDatabase?: () => Promise<boolean>;
};

export type McpStoreResolution =
  | {
      ok: true;
      store: WebhookStore;
      persistence: "postgres" | "memory";
      storage: "postgres" | "sandbox_memory";
      sandboxStorage: boolean;
      storageLabel: string;
    }
  | {
      ok: false;
      error:
        | "database_not_configured"
        | "database_unreachable"
        | "database_memory_not_allowed";
      step: "database";
      reason: string;
      databaseErrorType?: string;
      message: string;
    };

type OkMcpStoreResolution = Extract<McpStoreResolution, { ok: true }>;

const mcpGlobal = globalThis as typeof globalThis & {
  __stackcardSandboxStore?: MemoryWebhookStore;
};

/** Test helper: clear cached MCP sandbox storage. */
export function resetMcpRuntimeStore(): void {
  delete mcpGlobal.__stackcardSandboxStore;
}

type DatabaseProbeOutcome = {
  ok: boolean;
  errorType: string;
  message?: string;
};

async function runDatabaseProbe(deps: McpDependencies): Promise<DatabaseProbeOutcome> {
  if (deps.checkDatabase) {
    const check = deps.checkDatabase;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race([
        Promise.resolve()
          .then(() => check())
          .then(
            (ok) => ({ kind: "value" as const, ok: Boolean(ok) }),
            (error) => ({ kind: "error" as const, error }),
          ),
        new Promise<{ kind: "timeout" }>((resolve) => {
          timer = setTimeout(
            () => resolve({ kind: "timeout" }),
            DATABASE_PROBE_TIMEOUT_MS,
          );
          if (typeof timer === "object" && "unref" in timer) {
            timer.unref();
          }
        }),
      ]);
      if (outcome.kind === "timeout") {
        return {
          ok: false,
          errorType: "timeout",
          message: `Database probe timed out after ${DATABASE_PROBE_TIMEOUT_MS}ms`,
        };
      }
      if (outcome.kind === "error") {
        return {
          ok: false,
          errorType: classifyDatabaseError(outcome.error),
          message: safeErrorMessage(outcome.error),
        };
      }
      return outcome.ok
        ? { ok: true, errorType: "ok" }
        : { ok: false, errorType: "unreachable", message: "Database probe returned false" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const result = await probeDatabaseConnection(DATABASE_PROBE_TIMEOUT_MS);
  return {
    ok: result.ok,
    errorType: result.errorType ?? (result.ok ? "ok" : "unknown"),
    message: result.message,
  };
}

/** Sandbox mode always uses process-local in-memory storage, never Postgres. */
function sandboxStoreResolution(deps: McpDependencies): OkMcpStoreResolution {
  if (deps.store && !(deps.store instanceof PostgresWebhookStore)) {
    return {
      ok: true,
      store: deps.store,
      persistence: "memory",
      storage: "sandbox_memory",
      sandboxStorage: true,
      storageLabel: "local in-memory sandbox storage",
    };
  }
  if (!mcpGlobal.__stackcardSandboxStore) {
    mcpGlobal.__stackcardSandboxStore = new MemoryWebhookStore();
  }
  return {
    ok: true,
    store: mcpGlobal.__stackcardSandboxStore,
    persistence: "memory",
    storage: "sandbox_memory",
    sandboxStorage: true,
    storageLabel: "local in-memory sandbox storage",
  };
}

/**
 * Live mode never falls back to memory and never caches a failed probe.
 * Every call requires DATABASE_URL plus a successful reachability probe.
 */
async function liveStoreResolution(
  deps: McpDependencies,
  purpose: "request" | "status" | "freeze",
): Promise<McpStoreResolution> {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  if (!url) {
    const message =
      purpose === "request"
        ? "Live mode requires DATABASE_URL to be configured; no Vibed order was created."
        : purpose === "status"
          ? "Live guard status requires a configured Postgres database (DATABASE_URL is not set); the in-memory store is never used for live cards."
          : "Live persistence requires a configured Postgres database (DATABASE_URL is not set); the in-memory store is never used for live cards.";
    return {
      ok: false,
      error: "database_not_configured",
      step: "database",
      reason: "not_configured",
      message,
    };
  }
  if (deps.store instanceof MemoryWebhookStore) {
    const message =
      purpose === "request"
        ? "Live mode requires Postgres persistence and cannot use the in-memory store; no Vibed order was created."
        : purpose === "status"
          ? "Live guard status requires Postgres persistence and cannot use the in-memory store."
          : "Live freeze persistence requires Postgres and cannot use the in-memory store.";
    return {
      ok: false,
      error: "database_memory_not_allowed",
      step: "database",
      reason: "memory_not_allowed",
      message,
    };
  }

  const probe = await runDatabaseProbe(deps);
  if (!probe.ok) {
    const message =
      purpose === "request"
        ? `Live mode requires a reachable Postgres database; no Vibed order was created. Database probe failed: ${probe.errorType}.`
        : purpose === "status"
          ? `Live guard status requires a reachable Postgres database; the in-memory store is never used for live cards. Database probe failed: ${probe.errorType}.`
          : `Live persistence requires a reachable Postgres database; the freeze is still applied through Vibed. Database probe failed: ${probe.errorType}.`;
    return {
      ok: false,
      error: "database_unreachable",
      step: "database",
      reason: "unreachable",
      databaseErrorType: probe.errorType,
      message,
    };
  }

  return {
    ok: true,
    store: deps.store ?? new PostgresWebhookStore(url),
    persistence: "postgres",
    storage: "postgres",
    sandboxStorage: false,
    storageLabel: "Postgres",
  };
}

/** Resolve the store for MCP tools based on the explicit mode. */
export async function resolveMcpStore(
  deps: McpDependencies = {},
  mode: VibedMode = deps.mode ?? resolveMcpMode(),
): Promise<McpStoreResolution> {
  if (mode === "sandbox") {
    return sandboxStoreResolution(deps);
  }
  return liveStoreResolution(deps, "status");
}

function persistenceFields(resolution: OkMcpStoreResolution): Record<string, unknown> {
  if (resolution.persistence === "memory") {
    return {
      persistence: "memory",
      storage: resolution.storage,
      sandboxStorage: true,
      storageLabel: resolution.storageLabel,
      persistenceNote:
        "Sandbox mode uses local in-memory sandbox storage; test data never mixes with live Postgres data or /api/stats.",
    };
  }
  return {
    persistence: "postgres",
    storage: resolution.storage,
    sandboxStorage: false,
    storageLabel: resolution.storageLabel,
  };
}

function modeLabels(mode: VibedMode): Record<string, unknown> {
  return { sandbox: mode === "sandbox", livemode: mode === "live" };
}

function redactSecrets(message: string): string {
  let output = message;
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== "string" || value.length < 4) continue;
    if (/(KEY|SECRET|TOKEN|PASSWORD|PASS|DATABASE_URL|URL)/i.test(key)) {
      output = output.split(value).join("[redacted]");
    }
  }
  output = output
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[redacted-database-url]")
    .replace(/https?:\/\/[^\s"']+/gi, "[redacted-url]");
  return output.length > 300 ? `${output.slice(0, 297)}...` : output;
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return redactSecrets(error.message);
  }
  if (typeof error === "string" && error) {
    return redactSecrets(error);
  }
  return "Unknown error";
}

export type BoundedCardRequest = {
  amountUsd: number;
  cardType: "online" | "standard";
  phone: string | null;
  perTxCapUsd: number;
  dailyCapUsd: number;
  lifetimeCapUsd: number;
  allowedMerchants: string[];
  singleMerchantLock: string | null;
  microProbeThresholdUsd: number;
  clientRef: string;
  idempotencyKey: string | null;
};

export type QuoteFundingRequest = {
  sourceChain: SourceChainId;
  payAddress: string;
  refundTo: string;
  payAmountUsd: number;
};

export type SpendGuardStatusRequest = {
  cardId: string;
  auditLimit: number;
};

export type FreezeVirtualCardRequest = {
  cardId: string;
  idempotencyKey: string | null;
};

type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundMs(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function safeString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function safeNumber(value: unknown): number | null {
  return finiteNumber(value) ? value : null;
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowed: string[],
): string | null {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) {
      if (key === "microProbeProtection") {
        return "microProbeProtection is forced on for agent-requested virtual cards and cannot be set.";
      }
      if (key === "velocityMaxTx" || key === "velocityWindowSec") {
        return "The velocity burst breaker is forced on for agent-requested virtual cards and cannot be tuned here.";
      }
      return `Unsupported field: ${key}`;
    }
  }
  return null;
}

export function resolveMcpMode(env: NodeJS.ProcessEnv = process.env): VibedMode {
  const raw = (env.STACKCARD_MCP_MODE ?? env.STACKCARD_MODE ?? "").trim().toLowerCase();
  if (raw === "sandbox" || raw === "test") {
    return "sandbox";
  }
  return "live";
}

function parseMerchantList(
  value: unknown,
): ValidationResult<string[]> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: "allowedMerchants is required and must be a non-empty array of merchant names.",
    };
  }
  if (value.length === 0) {
    return {
      ok: false,
      error: "allowedMerchants must contain at least one merchant; unrestricted virtual cards are rejected.",
    };
  }
  const seen = new Set<string>();
  const merchants: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      return { ok: false, error: "allowedMerchants must contain only strings." };
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      return { ok: false, error: "allowedMerchants cannot contain blank entries." };
    }
    if (trimmed.length > MAX_MERCHANT_LENGTH) {
      return {
        ok: false,
        error: `allowedMerchants entries must be ${MAX_MERCHANT_LENGTH} characters or fewer.`,
      };
    }
    const normalized = trimmed.toUpperCase();
    if (normalized === "*" || normalized === "ANY" || normalized === "ALL" || trimmed.includes("*")) {
      return {
        ok: false,
        error: "Wildcard merchant entries are not allowed; list explicit merchant names.",
      };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      merchants.push(trimmed);
    }
  }
  if (merchants.length > MAX_MERCHANTS) {
    return {
      ok: false,
      error: `allowedMerchants supports at most ${MAX_MERCHANTS} merchants.`,
    };
  }
  return { ok: true, value: merchants };
}

export function validateBoundedCardRequest(
  input: unknown,
): ValidationResult<BoundedCardRequest> {
  if (!isPlainRecord(input)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const unknownKeyError = assertAllowedKeys(input, [
    "perTxCapUsd",
    "dailyCapUsd",
    "allowedMerchants",
    "lifetimeCapUsd",
    "amountUsd",
    "cardType",
    "phone",
    "singleMerchantLock",
    "microProbeThresholdUsd",
    "clientRef",
    "idempotencyKey",
  ]);
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }

  if (!finiteNumber(input.perTxCapUsd) || input.perTxCapUsd <= 0) {
    return {
      ok: false,
      error: "perTxCapUsd is required and must be an explicit positive number.",
    };
  }
  if (input.perTxCapUsd > MAX_CAP_USD) {
    return { ok: false, error: `perTxCapUsd cannot exceed ${MAX_CAP_USD}.` };
  }

  if (!finiteNumber(input.dailyCapUsd) || input.dailyCapUsd <= 0) {
    return {
      ok: false,
      error: "dailyCapUsd is required and must be an explicit positive number.",
    };
  }
  if (input.dailyCapUsd > MAX_CAP_USD) {
    return { ok: false, error: `dailyCapUsd cannot exceed ${MAX_CAP_USD}.` };
  }

  const merchants = parseMerchantList(input.allowedMerchants);
  if (!merchants.ok) {
    return merchants;
  }

  let lifetimeCapUsd = input.dailyCapUsd;
  if (input.lifetimeCapUsd !== undefined) {
    if (!finiteNumber(input.lifetimeCapUsd) || input.lifetimeCapUsd <= 0) {
      return { ok: false, error: "lifetimeCapUsd must be a positive number when provided." };
    }
    if (input.lifetimeCapUsd > MAX_CAP_USD) {
      return { ok: false, error: `lifetimeCapUsd cannot exceed ${MAX_CAP_USD}.` };
    }
    lifetimeCapUsd = input.lifetimeCapUsd;
  }

  let amountUsd = DEFAULT_FUNDING_AMOUNT_USD;
  if (input.amountUsd !== undefined) {
    if (!finiteNumber(input.amountUsd) || input.amountUsd <= 0) {
      return { ok: false, error: "amountUsd must be a positive number when provided." };
    }
    if (input.amountUsd > MAX_FUNDING_USD) {
      return { ok: false, error: `amountUsd cannot exceed ${MAX_FUNDING_USD}.` };
    }
    amountUsd = roundMoney(input.amountUsd);
  }

  const cardTypeRaw = input.cardType ?? "online";
  if (cardTypeRaw !== "online" && cardTypeRaw !== "standard") {
    return { ok: false, error: "cardType must be 'online' or 'standard'." };
  }
  const cardType: "online" | "standard" = cardTypeRaw;

  let phone: string | null = null;
  if (input.phone !== undefined && input.phone !== null) {
    if (typeof input.phone !== "string") {
      return { ok: false, error: "phone must be a string." };
    }
    const trimmedPhone = input.phone.trim();
    if (trimmedPhone) {
      if (!E164_RE.test(trimmedPhone)) {
        return {
          ok: false,
          error: "phone must be an E.164 number, for example +14155550123.",
        };
      }
      phone = trimmedPhone;
    }
  }
  if (cardType === "standard" && !phone) {
    return { ok: false, error: "Standard virtual cards require an E.164 phone number." };
  }

  let singleMerchantLock: string | null = null;
  if (input.singleMerchantLock !== undefined && input.singleMerchantLock !== null) {
    if (typeof input.singleMerchantLock !== "string") {
      return { ok: false, error: "singleMerchantLock must be a string or null." };
    }
    const trimmedLock = input.singleMerchantLock.trim();
    if (trimmedLock.length > MAX_MERCHANT_LENGTH) {
      return {
        ok: false,
        error: `singleMerchantLock must be ${MAX_MERCHANT_LENGTH} characters or fewer.`,
      };
    }
    if (trimmedLock) {
      const lockNormalized = trimmedLock.toUpperCase();
      if (!merchants.value.some((merchant) => merchant.toUpperCase() === lockNormalized)) {
        return {
          ok: false,
          error: "singleMerchantLock must match one of allowedMerchants.",
        };
      }
      singleMerchantLock = trimmedLock;
    }
  }

  let microProbeThresholdUsd = DEFAULT_MICRO_PROBE_THRESHOLD_USD;
  if (input.microProbeThresholdUsd !== undefined) {
    if (
      !finiteNumber(input.microProbeThresholdUsd) ||
      input.microProbeThresholdUsd <= 0 ||
      input.microProbeThresholdUsd > 1000
    ) {
      return {
        ok: false,
        error: "microProbeThresholdUsd must be a positive number no greater than 1000.",
      };
    }
    microProbeThresholdUsd = roundMoney(input.microProbeThresholdUsd);
  }

  let clientRef = "stackcard-mcp-agent";
  if (input.clientRef !== undefined) {
    if (typeof input.clientRef !== "string" || !input.clientRef.trim()) {
      return { ok: false, error: "clientRef must be a non-empty string when provided." };
    }
    const trimmedRef = input.clientRef.trim();
    if (trimmedRef.length > 128) {
      return { ok: false, error: "clientRef must be 128 characters or fewer." };
    }
    clientRef = trimmedRef;
  }

  let idempotencyKey: string | null = null;
  if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
    if (typeof input.idempotencyKey !== "string") {
      return { ok: false, error: "idempotencyKey must be a string." };
    }
    const trimmedKey = input.idempotencyKey.trim();
    if (
      trimmedKey.length === 0 ||
      trimmedKey.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
      !IDEMPOTENCY_KEY_RE.test(trimmedKey)
    ) {
      return {
        ok: false,
        error: "idempotencyKey must be 1-128 characters of letters, numbers, dots, colons, dashes, or underscores.",
      };
    }
    idempotencyKey = trimmedKey;
  }

  return {
    ok: true,
    value: {
      amountUsd,
      cardType,
      phone,
      perTxCapUsd: roundMoney(input.perTxCapUsd),
      dailyCapUsd: roundMoney(input.dailyCapUsd),
      lifetimeCapUsd: roundMoney(lifetimeCapUsd),
      allowedMerchants: merchants.value,
      singleMerchantLock,
      microProbeThresholdUsd,
      clientRef,
      idempotencyKey,
    },
  };
}

export function validateQuoteFundingRequest(
  input: unknown,
): ValidationResult<QuoteFundingRequest> {
  if (!isPlainRecord(input)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const unknownKeyError = assertAllowedKeys(input, [
    "sourceChain",
    "payAddress",
    "refundTo",
    "payAmountUsd",
  ]);
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }

  if (typeof input.sourceChain !== "string" || !isSourceChainId(input.sourceChain)) {
    return {
      ok: false,
      error: `sourceChain must be one of: ${SUPPORTED_SOURCE_CHAINS.join(", ")}.`,
    };
  }
  const sourceChain = input.sourceChain;
  const chain = SOURCE_CHAINS[sourceChain];

  if (typeof input.payAddress !== "string" || !SOLANA_ADDRESS_RE.test(input.payAddress.trim())) {
    return {
      ok: false,
      error:
        "payAddress must be the Solana USDC pay_address returned by request_bounded_virtual_card (a valid Solana address).",
    };
  }
  const payAddress = input.payAddress.trim();

  if (typeof input.refundTo !== "string") {
    return {
      ok: false,
      error: "refundTo is required and must be a valid origin-chain address.",
    };
  }
  const refundTo = input.refundTo.trim();
  if (!isValidNonZeroAddressForVm(chain.vm, refundTo)) {
    return {
      ok: false,
      error: `refundTo must be a valid non-zero ${chain.name} origin-chain address.`,
    };
  }

  let payAmountUsd = DEFAULT_QUOTE_AMOUNT_USD;
  if (input.payAmountUsd !== undefined) {
    if (!finiteNumber(input.payAmountUsd) || input.payAmountUsd <= 0) {
      return { ok: false, error: "payAmountUsd must be a positive number when provided." };
    }
    if (input.payAmountUsd > MAX_CAP_USD) {
      return { ok: false, error: `payAmountUsd cannot exceed ${MAX_CAP_USD}.` };
    }
    payAmountUsd = roundMoney(input.payAmountUsd);
  }

  return { ok: true, value: { sourceChain, payAddress, refundTo, payAmountUsd } };
}

export function validateSpendGuardStatusRequest(
  input: unknown,
): ValidationResult<SpendGuardStatusRequest> {
  if (!isPlainRecord(input)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const unknownKeyError = assertAllowedKeys(input, ["cardId", "auditLimit"]);
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }
  const cardId = safeString(input.cardId);
  if (!cardId || cardId.length > MAX_CARD_ID_LENGTH) {
    return { ok: false, error: "cardId is required (1-128 characters)." };
  }
  let auditLimit = 10;
  if (input.auditLimit !== undefined) {
    if (
      !finiteNumber(input.auditLimit) ||
      !Number.isInteger(input.auditLimit) ||
      input.auditLimit < 1 ||
      input.auditLimit > 50
    ) {
      return { ok: false, error: "auditLimit must be an integer between 1 and 50." };
    }
    auditLimit = input.auditLimit;
  }
  return { ok: true, value: { cardId, auditLimit } };
}

export function validateFreezeVirtualCardRequest(
  input: unknown,
): ValidationResult<FreezeVirtualCardRequest> {
  if (!isPlainRecord(input)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const unknownKeyError = assertAllowedKeys(input, ["cardId", "idempotencyKey"]);
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }
  const cardId = safeString(input.cardId);
  if (!cardId || cardId.length > MAX_CARD_ID_LENGTH) {
    return { ok: false, error: "cardId is required (1-128 characters)." };
  }
  let idempotencyKey: string | null = null;
  if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
    if (typeof input.idempotencyKey !== "string") {
      return { ok: false, error: "idempotencyKey must be a string." };
    }
    const trimmed = input.idempotencyKey.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
      !IDEMPOTENCY_KEY_RE.test(trimmed)
    ) {
      return {
        ok: false,
        error: "idempotencyKey must be 1-128 characters of letters, numbers, dots, colons, dashes, or underscores.",
      };
    }
    idempotencyKey = trimmed;
  }
  return { ok: true, value: { cardId, idempotencyKey } };
}

export function buildBoundedGuardRules(request: BoundedCardRequest): GuardRules {
  return {
    cumulativeCapUsd: request.lifetimeCapUsd,
    singleChargeLimitUsd: request.perTxCapUsd,
    dailyCapUsd: request.dailyCapUsd,
    merchantAllowlist: [...request.allowedMerchants],
    merchantBlocklist: [],
    categoryAllowlist: [],
    categoryBlocklist: [],
    autoFreeze: true,
    // Forced on regardless of caller input.
    microProbeProtection: true,
    microProbeThresholdUsd: request.microProbeThresholdUsd,
    singleMerchantLock: request.singleMerchantLock,
    velocityMaxTx: DEFAULT_VELOCITY_MAX_TX,
    velocityWindowSec: DEFAULT_VELOCITY_WINDOW_SEC,
  };
}

function mapUpstreamError(
  prefix: string,
  error: unknown,
  step: "env" | "vibed" | "vibed_sandbox" | "relay",
): Record<string, unknown> {
  const err = isPlainRecord(error) ? error : {};
  const message =
    typeof err.message === "string" && err.message
      ? redactSecrets(err.message)
      : "Upstream request failed.";
  const code = typeof err.code === "string" && err.code ? err.code : prefix;
  return {
    ok: false,
    error: prefix,
    step,
    code,
    message,
    ...(typeof err.status === "number" ? { upstreamStatus: err.status } : {}),
    ...(typeof err.retryAfterSeconds === "number"
      ? { retryAfterSeconds: err.retryAfterSeconds }
      : {}),
  };
}

export async function quoteCrossChainFunding(
  input: unknown,
  deps: McpDependencies = {},
): Promise<Record<string, unknown>> {
  const validated = validateQuoteFundingRequest(input);
  if (!validated.ok) {
    return { ok: false, error: "invalid_request", message: validated.error };
  }
  const request = validated.value;

  let client: Pick<RelayClient, "quoteExactOutputDeposit">;
  try {
    client = deps.createRelayClient ? deps.createRelayClient() : new RelayClient();
  } catch (error) {
    return mapUpstreamError("relay_config_error", error, "env");
  }

  const startedAt = performance.now();
  let quote: RelayQuoteResponse;
  try {
    quote = await client.quoteExactOutputDeposit({
      sourceChain: request.sourceChain,
      recipient: request.payAddress,
      payAmountUsd: request.payAmountUsd,
      refundTo: request.refundTo,
    });
  } catch (error) {
    return mapUpstreamError("relay_quote_failed", error, "relay");
  }
  const latencyMs = roundMs(performance.now() - startedAt);

  let mapped: ReturnType<typeof mapRelayQuote>;
  try {
    mapped = mapRelayQuote(quote, {
      sourceChain: request.sourceChain,
      payAddress: request.payAddress,
      payAmountUsd: request.payAmountUsd,
    });
  } catch (error) {
    return {
      ok: false,
      error: "invalid_quote_response",
      message: error instanceof Error ? error.message : "Relay returned an unusable quote.",
    };
  }

  return {
    ok: true,
    sourceChain: request.sourceChain,
    latencyMs,
    quote: mapped,
  };
}

export async function requestBoundedVirtualCard(
  input: unknown,
  deps: McpDependencies = {},
): Promise<Record<string, unknown>> {
  const validated = validateBoundedCardRequest(input);
  if (!validated.ok) {
    return { ok: false, error: "invalid_request", message: validated.error };
  }
  const request = validated.value;
  const mode = deps.mode ?? resolveMcpMode();
  const newId = deps.newId ?? (() => randomUUID());
  const idempotencyKey =
    request.idempotencyKey ?? `mcp-bounded-virtual-card-${newId()}`;
  const upstreamStep = mode === "sandbox" ? "vibed_sandbox" : "vibed";

  let liveResolution: OkMcpStoreResolution | null = null;
  if (mode === "live") {
    const resolved = await liveStoreResolution(deps, "request");
    if (!resolved.ok) {
      return { ...resolved, mode };
    }
    liveResolution = resolved;
  }

  let client: McpVibedClient;
  try {
    client = deps.createVibedClient
      ? deps.createVibedClient(mode)
      : createVibedClient(mode);
  } catch (error) {
    return mapUpstreamError("vibed_config_error", error, "env");
  }

  let payment: VibedPayment;
  try {
    const payload: CreatePaymentInput = {
      type: "card",
      amount_usd: request.amountUsd,
      card_type: request.cardType,
      client_ref: request.clientRef,
      ...(request.phone ? { phone: request.phone } : {}),
    };
    payment = await client.createPayment(payload, idempotencyKey);
  } catch (error) {
    return mapUpstreamError("vibed_create_payment_failed", error, upstreamStep);
  }

  const paymentId = safeString(payment?.id);
  if (!paymentId) {
    return {
      ok: false,
      error: "vibed_invalid_response",
      step: upstreamStep,
      message: "Vibed did not return a payment id for the virtual card funding order.",
    };
  }

  let finalPayment: VibedPayment = payment;
  let cardId = safeString(payment.card_id);

  if (mode === "sandbox") {
    let simulated: VibedPayment;
    try {
      simulated = await client.paySandboxPayment(
        paymentId,
        `sandbox-pay-${paymentId}`,
      );
    } catch (error) {
      return mapUpstreamError("vibed_sandbox_pay_failed", error, "vibed_sandbox");
    }
    finalPayment = { ...payment, ...simulated };
    cardId = safeString(finalPayment.card_id);
    if (!cardId) {
      return {
        ok: false,
        error: "vibed_sandbox_no_card_id",
        step: "vibed_sandbox",
        message:
          "Vibed sandbox simulated payment completed but did not return a virtual card id.",
      };
    }

    let card;
    try {
      card = await client.getCard(cardId);
    } catch (error) {
      return mapUpstreamError(
        "vibed_sandbox_card_lookup_failed",
        error,
        "vibed_sandbox",
      );
    }
    const needsActivation =
      card?.activation_pending === true ||
      (typeof card?.status === "string" && card.status !== "active");
    if (needsActivation) {
      try {
        const activated = await client.activateSandboxCard(
          cardId,
          `sandbox-activate-${cardId}`,
        );
        if (activated && typeof activated.status === "string") {
          card = { ...card, ...activated };
        }
      } catch (error) {
        return mapUpstreamError(
          "vibed_sandbox_activate_failed",
          error,
          "vibed_sandbox",
        );
      }
    }
  }

  const rules = buildBoundedGuardRules(request);
  const resolution = liveResolution ?? sandboxStoreResolution(deps);
  const store = resolution.store;
  let persistenceOperation = "upsert_payment_intent";

  try {
    await store.upsertPaymentIntent({
      idempotencyKey,
      vibedPaymentId: paymentId,
      mode,
      cardType: request.cardType,
      amountUsd: safeNumber(finalPayment.amount_usd) ?? request.amountUsd,
      payAmount: safeNumber(finalPayment.pay_amount),
      payAddress: safeString(finalPayment.pay_address),
      status: safeString(finalPayment.status) ?? "waiting",
      expiresAt: safeString(finalPayment.expires_at),
      clientRef: request.clientRef,
      email: null,
    });
    if (cardId) {
      persistenceOperation = "set_guard_rules";
      await store.setRules(cardId, rules);
      persistenceOperation = "upsert_card_record";
      await store.upsertCardRecord({
        vibedCardId: cardId,
        mode,
        cardType: request.cardType,
        status: "active",
      });
    } else {
      persistenceOperation = "set_pending_guard_rules";
      await store.setPendingGuardRules(paymentId, rules);
    }
  } catch (error) {
    return {
      ok: false,
      error: "persistence_failed",
      step: "database",
      databaseOperation: persistenceOperation,
      ...persistenceFields(resolution),
      message: `Database persistence failed at ${persistenceOperation}: ${safeErrorMessage(error)}. Do not fund until resolved.`,
    };
  }

  const livemode =
    mode === "sandbox"
      ? false
      : typeof finalPayment.livemode === "boolean"
        ? finalPayment.livemode
        : true;

  return {
    ok: true,
    mode,
    ...modeLabels(mode),
    livemode,
    cardId,
    ...persistenceFields(resolution),
    funding: {
      paymentId,
      status: safeString(finalPayment.status) ?? "unknown",
      payAmount: safeNumber(finalPayment.pay_amount),
      payCurrency: safeString(finalPayment.pay_currency),
      payNetwork: safeString(finalPayment.pay_network),
      payAddress: safeString(finalPayment.pay_address),
      checkoutUrl: safeString(finalPayment.checkout_url),
      solanaPayUrl: safeString(finalPayment.solana_pay_url),
      expiresAt: safeString(finalPayment.expires_at),
    },
    guard: {
      perTxCapUsd: request.perTxCapUsd,
      dailyCapUsd: request.dailyCapUsd,
      lifetimeCapUsd: request.lifetimeCapUsd,
      allowedMerchants: [...request.allowedMerchants],
      singleMerchantLock: request.singleMerchantLock,
      microProbeProtection: true,
      microProbeThresholdUsd: request.microProbeThresholdUsd,
      velocityMaxTx: rules.velocityMaxTx,
      velocityWindowSec: rules.velocityWindowSec,
      appliedToCardId: cardId,
      pendingUntilVirtualCardIssued: cardId === null,
    },
  };
}

export async function getSpendGuardStatus(
  input: unknown,
  deps: McpDependencies = {},
): Promise<Record<string, unknown>> {
  const validated = validateSpendGuardStatusRequest(input);
  if (!validated.ok) {
    return { ok: false, error: "invalid_request", message: validated.error };
  }
  const { cardId, auditLimit } = validated.value;
  const mode = deps.mode ?? resolveMcpMode();
  const resolution =
    mode === "sandbox"
      ? sandboxStoreResolution(deps)
      : await liveStoreResolution(deps, "status");
  if (!resolution.ok) {
    return { ...resolution, mode };
  }
  const store = resolution.store;
  const now = deps.now ?? (() => Date.now());

  let card: Awaited<ReturnType<WebhookStore["getCard"]>>;
  try {
    card = await store.getCard(cardId);
  } catch (error) {
    return {
      ok: false,
      error: "database_read_failed",
      step: "database",
      databaseOperation: "get_card",
      message: `Database read failed at get_card: ${safeErrorMessage(error)}`,
    };
  }
  if (!card) {
    return {
      ok: false,
      error: "virtual_card_not_found",
      ...persistenceFields(resolution),
      message: `No Spend Guard rules are stored for virtual card ${cardId}.`,
    };
  }

  const rules = toGuardRulesPayload(card.rules);
  const dailyCapUsd = rules.dailyCapUsd;
  const velocityMaxTx = rules.velocityMaxTx ?? DEFAULT_VELOCITY_MAX_TX;
  const velocityWindowSec = rules.velocityWindowSec ?? DEFAULT_VELOCITY_WINDOW_SEC;
  const nowMs = now();
  const windowStart = nowMs - velocityWindowSec * 1000;
  const velocityWindowCount = card.recentTransactionTimestamps.filter(
    (timestamp) => timestamp >= windowStart && timestamp <= nowMs,
  ).length;

  let auditEntries: Awaited<ReturnType<WebhookStore["listAudit"]>>;
  let freezeEntries: Awaited<ReturnType<WebhookStore["listFreezeAudit"]>>;
  try {
    [auditEntries, freezeEntries] = await Promise.all([
      store.listAudit({ cardId, limit: auditLimit }),
      store.listFreezeAudit(cardId),
    ]);
  } catch (error) {
    return {
      ok: false,
      error: "database_read_failed",
      step: "database",
      databaseOperation: "list_audit",
      message: `Database read failed at list_audit: ${safeErrorMessage(error)}`,
    };
  }

  return {
    ok: true,
    ...modeLabels(mode),
    cardId,
    ...persistenceFields(resolution),
    frozen: card.frozen,
    remainingCaps: {
      perTransactionUsd: rules.singleChargeLimitUsd,
      dailyUsd:
        dailyCapUsd === null
          ? null
          : roundMoney(Math.max(0, dailyCapUsd - card.dailySpendUsd)),
      lifetimeUsd: roundMoney(
        Math.max(0, rules.cumulativeCapUsd - card.cumulativeSpendUsd),
      ),
    },
    spend: {
      cumulativeSpendUsd: card.cumulativeSpendUsd,
      dailySpendUsd: card.dailySpendUsd,
      dailySpendDate: card.dailySpendDate,
    },
    rules,
    antiFraudRules: {
      microProbeProtection: rules.microProbeProtection ?? true,
      microProbeThresholdUsd:
        rules.microProbeThresholdUsd ?? DEFAULT_MICRO_PROBE_THRESHOLD_USD,
      singleMerchantLock: rules.singleMerchantLock ?? null,
      velocityMaxTx,
      velocityWindowSec,
      velocityWindowCount,
      velocityWindowRemainingTx: Math.max(0, velocityMaxTx - velocityWindowCount),
    },
    recentAuditVerdicts: auditEntries.map((entry) => ({
      receivedAt: entry.receivedAt,
      eventId: entry.eventId,
      eventType: entry.eventType,
      decision: entry.decision,
      reasons: entry.reasons,
      chargeUsd: entry.chargeUsd,
      merchant: entry.merchant,
      category: entry.category,
      httpStatus: entry.httpStatus,
      guardDecisionMs: entry.guardDecisionMs,
    })),
    recentFreezes: freezeEntries.slice(0, 10).map((entry) => ({
      eventId: entry.eventId,
      reason: entry.reason,
      chargeUsd: entry.chargeUsd,
      createdAt: entry.createdAt,
    })),
  };
}

export async function freezeVirtualCard(
  input: unknown,
  deps: McpDependencies = {},
): Promise<Record<string, unknown>> {
  const validated = validateFreezeVirtualCardRequest(input);
  if (!validated.ok) {
    return { ok: false, error: "invalid_request", message: validated.error };
  }
  const { cardId } = validated.value;
  const mode = deps.mode ?? resolveMcpMode();
  const newId = deps.newId ?? (() => randomUUID());
  const now = deps.now ?? (() => Date.now());
  const idempotencyKey =
    validated.value.idempotencyKey ?? `mcp-freeze-${newId()}`;

  let client: McpVibedClient;
  try {
    client = deps.createVibedClient
      ? deps.createVibedClient(mode)
      : createVibedClient(mode);
  } catch (error) {
    return mapUpstreamError("vibed_config_error", error, "env");
  }

  let upstream: { id: string; status: string };
  try {
    upstream = await client.freezeCard(cardId, idempotencyKey);
  } catch (error) {
    return mapUpstreamError(
      "vibed_freeze_failed",
      error,
      mode === "sandbox" ? "vibed_sandbox" : "vibed",
    );
  }

  const resolution =
    mode === "sandbox"
      ? sandboxStoreResolution(deps)
      : await liveStoreResolution(deps, "freeze");
  if (!resolution.ok) {
    return {
      ok: true,
      ...modeLabels(mode),
      cardId,
      persistence: "postgres",
      storage: "postgres",
      sandboxStorage: false,
      storageLabel: "Postgres",
      frozen: true,
      status: safeString(upstream?.status) ?? "frozen",
      idempotencyKey,
      persisted: false,
      persistenceError: resolution.message,
      ...(resolution.databaseErrorType
        ? { databaseErrorType: resolution.databaseErrorType }
        : {}),
    };
  }
  const store = resolution.store;
  const createdAt = new Date(now()).toISOString();
  let persisted = true;
  let persistenceError: string | null = null;
  try {
    await store.setFrozen(cardId, true);
    const card = await store.getCard(cardId);
    await store.recordFreeze({
      cardId,
      eventId: idempotencyKey,
      reason: "MCP_EMERGENCY_FREEZE",
      chargeUsd: 0,
      projectedCumulativeUsd: card?.cumulativeSpendUsd ?? 0,
      createdAt,
    });
    await store.recordAudit({
      id: newId(),
      receivedAt: createdAt,
      eventId: idempotencyKey,
      eventType: "mcp.freeze",
      cardId,
      livemode: null,
      signatureValid: true,
      hmacVerifyMs: 0,
      guardDecisionMs: 0,
      decision: "freeze",
      reasons: ["MCP_EMERGENCY_FREEZE"],
      chargeUsd: 0,
      merchant: null,
      category: null,
      httpStatus: 200,
    });
  } catch (error) {
    persisted = false;
    persistenceError = safeErrorMessage(error);
  }

  return {
    ok: true,
    ...modeLabels(mode),
    cardId,
    ...persistenceFields(resolution),
    frozen: true,
    status: safeString(upstream?.status) ?? "frozen",
    idempotencyKey,
    persisted,
    ...(persistenceError ? { persistenceError: `Database persistence failed at freeze: ${persistenceError}` } : {}),
  };
}

function toToolResult(outcome: Record<string, unknown>): CallToolResult {
  const result: CallToolResult = {
    content: [{ type: "text", text: JSON.stringify(outcome, null, 2) }],
  };
  if (outcome.ok === true) {
    result.structuredContent = outcome;
  } else {
    result.isError = true;
  }
  return result;
}

const quoteInputSchema = z
  .object({
    sourceChain: z
      .enum(SUPPORTED_SOURCE_CHAINS as [SourceChainId, ...SourceChainId[]])
      .describe("Origin chain to bridge stablecoins from."),
    payAddress: z
      .string()
      .min(32)
      .max(44)
      .describe(
        "Solana USDC pay_address returned by request_bounded_virtual_card for the funding order.",
      ),
    refundTo: z
      .string()
      .min(1)
      .max(64)
      .describe(
        "Valid non-zero origin-chain (sourceChain) address that receives the refund.",
      ),
    payAmountUsd: z
      .number()
      .positive()
      .max(MAX_CAP_USD)
      .optional()
      .describe("Exact Solana USDC output in USD; defaults to 15.34."),
  })
  .strict();

const boundedCardInputSchema = z
  .object({
    perTxCapUsd: z
      .number()
      .positive()
      .max(MAX_CAP_USD)
      .describe("Required explicit per-transaction cap for the virtual card."),
    dailyCapUsd: z
      .number()
      .positive()
      .max(MAX_CAP_USD)
      .describe("Required explicit daily cap for the virtual card."),
    allowedMerchants: z
      .array(z.string().min(1).max(MAX_MERCHANT_LENGTH))
      .min(1)
      .max(MAX_MERCHANTS)
      .describe("Required explicit merchant allowlist; unrestricted virtual cards are rejected."),
    lifetimeCapUsd: z
      .number()
      .positive()
      .max(MAX_CAP_USD)
      .optional()
      .describe("Optional lifetime cap; defaults to dailyCapUsd."),
    amountUsd: z
      .number()
      .positive()
      .max(MAX_FUNDING_USD)
      .optional()
      .describe("Optional virtual card funding load in USD; defaults to 5."),
    cardType: z
      .enum(["online", "standard"])
      .optional()
      .describe("Virtual card type; defaults to online."),
    phone: z
      .string()
      .max(32)
      .optional()
      .describe("E.164 phone number, required only for standard virtual cards."),
    singleMerchantLock: z
      .string()
      .max(MAX_MERCHANT_LENGTH)
      .nullable()
      .optional()
      .describe("Optional exact vendor lock; must be one of allowedMerchants."),
    microProbeThresholdUsd: z
      .number()
      .positive()
      .max(1000)
      .optional()
      .describe("Optional micro-probe threshold in USD; defaults to 2.00. One small purchase passes; a second charge from outside the allowlist within 10 minutes trips the rule."),
    clientRef: z
      .string()
      .max(128)
      .optional()
      .describe("Optional client reference used to group virtual card orders."),
    idempotencyKey: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .optional()
      .describe("Optional idempotency key for the funding order."),
  })
  .strict();

const spendGuardStatusInputSchema = z
  .object({
    cardId: z
      .string()
      .min(1)
      .max(MAX_CARD_ID_LENGTH)
      .describe("Virtual card id to inspect."),
    auditLimit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("Optional number of recent audit verdicts to return (1-50, default 10)."),
  })
  .strict();

const freezeVirtualCardInputSchema = z
  .object({
    cardId: z
      .string()
      .min(1)
      .max(MAX_CARD_ID_LENGTH)
      .describe("Virtual card id to freeze immediately."),
    idempotencyKey: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .optional()
      .describe("Optional idempotency key for the emergency freeze call."),
  })
  .strict();

export function createStackcardMcpServer(deps: McpDependencies = {}): McpServer {
  const server = new McpServer({ name: "stackcard-mcp", version: "0.1.0" });

  server.registerTool(
    "quote_cross_chain_funding",
    {
      title: "Quote cross-chain virtual card funding",
      description:
        "Get a live Relay v3 EXACT_OUTPUT quote to fund a StackCard virtual card with Solana USDC from Base, Arbitrum, Polygon, Ethereum, TRON, BNB, Gnosis, or Hyperliquid. payAddress must be the Solana USDC pay_address returned by request_bounded_virtual_card, and refundTo must be a valid non-zero origin-chain address for the selected sourceChain. Read-only; Relay credentials stay server-side.",
      inputSchema: quoteInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => toToolResult(await quoteCrossChainFunding(args, deps)),
  );

  server.registerTool(
    "request_bounded_virtual_card",
    {
      title: "Request a bounded virtual card",
      description:
        "Request a new bounded StackCard virtual card. Requires explicit perTxCapUsd, dailyCapUsd, and allowedMerchants (unrestricted requests are rejected), forces micro-probe protection on, and forces the velocity burst breaker on. In sandbox mode the payment is simulated through Vibed's sandbox endpoints so the response includes a sandbox virtual card id labelled livemode:false. Returns funding deposit details and the virtual card id only; never returns raw card number, expiry, or CVV.",
      inputSchema: boundedCardInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => toToolResult(await requestBoundedVirtualCard(args, deps)),
  );

  server.registerTool(
    "get_spend_guard_status",
    {
      title: "Get Spend Guard status",
      description:
        "Read a virtual card's Spend Guard status: remaining per-transaction, daily, and lifetime caps, active anti-fraud rules, freeze status, and recent signed audit verdicts. Never returns raw card number, expiry, or CVV.",
      inputSchema: spendGuardStatusInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => toToolResult(await getSpendGuardStatus(args, deps)),
  );

  server.registerTool(
    "freeze_virtual_card",
    {
      title: "Freeze virtual card (emergency kill switch)",
      description:
        "Emergency kill switch: immediately freeze a StackCard virtual card through Vibed and persist the frozen state. Never returns raw card number, expiry, or CVV.",
      inputSchema: freezeVirtualCardInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (args) => toToolResult(await freezeVirtualCard(args, deps)),
  );

  return server;
}

async function main(): Promise<void> {
  loadLocalEnv();
  const server = createStackcardMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("stackcard-mcp ready on stdio");
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((error) => {
    console.error(
      "stackcard-mcp failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    process.exitCode = 1;
  });
}
