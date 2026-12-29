import type {
  BridgeStatus,
  BridgeStatusResponse,
  QuoteFeeComponent,
  QuoteResponse,
  SourceChainId,
} from "@/lib/api-types";
import { usdToBaseUnits } from "@/lib/money";
import {
  SOLANA_CHAIN_ID,
  SOLANA_USDC_MINT,
  SOURCE_CHAINS,
  extractDepositAddress,
  extractDepositAddressType,
  type RelayCurrencyAmount,
  type RelayRequest,
  type RelayRequestTx,
  type RelayQuoteResponse,
} from "@/lib/relay/client";

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function impact(value: unknown): { usd: string; percent: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const usd = asStringOrNull(record.usd);
  const percent = asStringOrNull(record.percent);
  if (usd === null || percent === null) {
    return null;
  }
  return { usd, percent };
}

function quoteAmount(
  amount: RelayCurrencyAmount | undefined,
  fallbackBaseUnits: string,
  fallbackFormatted: string,
  fallbackUsd: string | null,
): { baseUnits: string; formatted: string; usd: string | null } {
  return {
    baseUnits: asStringOrNull(amount?.amount) ?? fallbackBaseUnits,
    formatted: asStringOrNull(amount?.amountFormatted) ?? fallbackFormatted,
    usd: asStringOrNull(amount?.amountUsd) ?? fallbackUsd,
  };
}

export function mapRelayQuote(
  quote: RelayQuoteResponse,
  options: {
    sourceChain: SourceChainId;
    payAddress: string;
    payAmountUsd: number;
  },
): QuoteResponse["quote"] {
  const source = SOURCE_CHAINS[options.sourceChain];
  const depositAddress = extractDepositAddress(quote);
  if (!depositAddress) {
    throw new Error("Relay quote did not return a deposit address");
  }
  const depositAddressType = extractDepositAddressType(quote);
  if (depositAddressType !== "strict") {
    throw new Error(
      `Relay quote deposit address type must be "strict", got ${depositAddressType ?? "missing"}`,
    );
  }

  const currencyIn = quote.details?.currencyIn;
  const currencyOut = quote.details?.currencyOut;
  const expectedReceiveBaseUnits = usdToBaseUnits(options.payAmountUsd, 6);

  const breakdown: Record<string, QuoteFeeComponent> = {};
  let netFeeUsd = 0;
  let hasFee = false;
  for (const [key, raw] of Object.entries(quote.fees ?? {})) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue;
    }
    const entry = raw as Record<string, unknown>;
    const looksLikeFee = "usd" in entry || "amount" in entry || "amountFormatted" in entry;
    if (!looksLikeFee) {
      continue;
    }
    const usd = asNumberOrNull(entry.usd);
    breakdown[key] = {
      usd,
      amount: asStringOrNull(entry.amount),
      amountFormatted: asStringOrNull(entry.amountFormatted),
    };
    if (usd !== null) {
      netFeeUsd += usd;
      hasFee = true;
    }
  }

  const totalUsd = hasFee ? Number(Math.abs(netFeeUsd).toFixed(6)) : 0;

  const warnings = (quote.warnings ?? [])
    .filter((warning) => warning && typeof warning === "object")
    .map((warning) => ({
      code: typeof warning.code === "string" ? warning.code : "WARNING",
      message: typeof warning.message === "string" ? warning.message : "",
    }));

  return {
    requestId: asStringOrNull(quote.requestId),
    depositAddress,
    depositAddressType,
    source: {
      id: source.id,
      name: source.name,
      chainId: source.chainId,
      token: {
        symbol: source.currencySymbol,
        address: source.currencyAddress,
        decimals: source.currencyDecimals,
      },
      amount: quoteAmount(
        currencyIn,
        "0",
        "0",
        null,
      ),
    },
    destination: {
      chainId: SOLANA_CHAIN_ID,
      name: "Solana",
      token: {
        symbol: "USDC",
        mint: SOLANA_USDC_MINT,
        decimals: 6,
      },
      recipient: options.payAddress,
      exactReceive: quoteAmount(
        currencyOut,
        expectedReceiveBaseUnits,
        String(options.payAmountUsd),
        String(options.payAmountUsd),
      ),
    },
    etaSeconds: asNumberOrNull(quote.details?.timeEstimate),
    fees: {
      totalUsd,
      breakdown,
    },
    totalImpact: impact(quote.details?.totalImpact),
    swapImpact: impact(quote.details?.swapImpact),
    rate: asStringOrNull(quote.details?.rate),
    warnings,
  };
}

export function mapRelayStatus(status: string | null | undefined): BridgeStatus {
  switch ((status ?? "").trim().toLowerCase()) {
    case "waiting":
      return "waiting";
    case "depositing":
    case "pending":
    case "submitted":
      return "confirming";
    case "success":
      return "settled";
    case "refund":
      return "refunded";
    case "failure":
      return "failed";
    default:
      return "unknown";
  }
}

function firstTxHash(list: unknown): string | null {
  if (!Array.isArray(list)) {
    return null;
  }
  for (const item of list) {
    if (item && typeof item === "object") {
      const hash = (item as RelayRequestTx).txHash;
      if (typeof hash === "string" && hash.length > 0) {
        return hash;
      }
    }
  }
  return null;
}

export function selectLatestRelayRequest(
  requests: RelayRequest[],
  depositAddress: string,
): RelayRequest | null {
  const matching = requests.filter((request) => {
    const address = request.depositAddress?.address;
    return !address || address.toLowerCase() === depositAddress.toLowerCase();
  });
  if (matching.length === 0) {
    return null;
  }
  const sorted = [...matching].sort((a, b) => {
    const aTime = Date.parse(a.updatedAt ?? a.createdAt ?? "") || 0;
    const bTime = Date.parse(b.updatedAt ?? b.createdAt ?? "") || 0;
    return bTime - aTime;
  });
  return sorted[0] ?? null;
}

export function buildBridgeStatusResponse(
  depositAddress: string,
  requests: RelayRequest[],
  polledAt: string,
): BridgeStatusResponse {
  const request = selectLatestRelayRequest(requests, depositAddress);
  if (!request) {
    return {
      ok: true,
      depositAddress,
      status: "waiting",
      relayStatus: null,
      found: false,
      requestId: null,
      originChainId: null,
      destinationChainId: null,
      originTxHash: null,
      destinationTxHash: null,
      refundTxHash: null,
      createdAt: null,
      updatedAt: null,
      polledAt,
    };
  }

  const data = request.data ?? {};
  const originChainId =
    asNumberOrNull(data.originChainId) ??
    asNumberOrNull((request as Record<string, unknown>).originChainId);
  const destinationChainId =
    asNumberOrNull(data.destinationChainId) ??
    asNumberOrNull((request as Record<string, unknown>).destinationChainId);

  const originTxHash =
    asStringOrNull(request.depositAddress?.depositTxHash) ??
    firstTxHash(data.inTxs);
  const destinationTxHash = firstTxHash(data.outTxs);
  const refundTxHash =
    firstTxHash((data as Record<string, unknown>).refundTxs) ??
    asStringOrNull((request as Record<string, unknown>).refundTxHash);

  return {
    ok: true,
    depositAddress,
    status: mapRelayStatus(request.status),
    relayStatus: asStringOrNull(request.status),
    found: true,
    requestId: asStringOrNull(request.id),
    originChainId,
    destinationChainId,
    originTxHash,
    destinationTxHash,
    refundTxHash,
    createdAt: asStringOrNull(request.createdAt),
    updatedAt: asStringOrNull(request.updatedAt),
    polledAt,
  };
}
