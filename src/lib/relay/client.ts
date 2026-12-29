import type { SourceChainId } from "@/lib/api-types";
import { isValidNonZeroAddressForVm, type AddressVm } from "@/lib/addresses";
import { usdToBaseUnits } from "@/lib/money";
import { parseRetryAfterSeconds } from "@/lib/retry-after";
import { RelayApiError, RelayConfigError } from "@/lib/relay/errors";

export type { SourceChainId } from "@/lib/api-types";

export const SOLANA_CHAIN_ID = 792703809;
export const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TRON_CHAIN_ID = 728126428;
export const RELAY_API_BASE = "https://api.relay.link";
/** Current quote endpoint as of Dec 27, 2026. POST /quote is deprecated (retire Feb 23, 2027). */
export const RELAY_QUOTE_PATH = "/quote/v3";
export const RELAY_QUOTE_V1_PATH = "/quote";
export const RELAY_REQUESTS_PATH = "/requests/v3";

export type SourceChain = {
  id: SourceChainId;
  name: string;
  chainId: number;
  vm: AddressVm;
  currencySymbol: "USDT" | "USDC";
  currencyAddress: string;
  currencyDecimals: number;
};

export const SOURCE_CHAINS: Record<SourceChainId, SourceChain> = {
  tron: {
    id: "tron",
    name: "TRON",
    chainId: 728126428,
    vm: "tvm",
    currencySymbol: "USDT",
    currencyAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    currencyDecimals: 6,
  },
  base: {
    id: "base",
    name: "Base",
    chainId: 8453,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    currencyDecimals: 6,
  },
  bsc: {
    id: "bsc",
    name: "BNB Smart Chain",
    chainId: 56,
    vm: "evm",
    currencySymbol: "USDT",
    currencyAddress: "0x55d398326f99059ff775485246999027b3197955",
    currencyDecimals: 18,
  },
  polygon: {
    id: "polygon",
    name: "Polygon",
    chainId: 137,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    currencyDecimals: 6,
  },
  arbitrum: {
    id: "arbitrum",
    name: "Arbitrum",
    chainId: 42161,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    currencyDecimals: 6,
  },
  ethereum: {
    id: "ethereum",
    name: "Ethereum",
    chainId: 1,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    currencyDecimals: 6,
  },
  gnosis: {
    id: "gnosis",
    name: "Gnosis",
    chainId: 100,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x2a22f9c3b484c3629090feed35f17ff8f88f76f0",
    currencyDecimals: 6,
  },
  hyperliquid: {
    id: "hyperliquid",
    name: "Hyperliquid",
    chainId: 1337,
    vm: "hypevm",
    currencySymbol: "USDC",
    // Relay featured USDC (Perps), supportsBridging: true, 8 decimals.
    currencyAddress: "0x00000000000000000000000000000000",
    currencyDecimals: 8,
  },
};

export type ExactOutputDepositQuoteRequest = {
  user: string;
  originChainId: number;
  originCurrency: string;
  destinationChainId: number;
  destinationCurrency: string;
  amount: string;
  tradeType: "EXACT_OUTPUT";
  recipient: string;
  useDepositAddress: true;
  refundTo: string;
  strict: true;
};

export type BuildQuoteInput = {
  sourceChain: SourceChainId;
  recipient: string;
  payAmountUsd: number;
  /** Explicit non-zero origin-chain refund address for deposit-address quotes. */
  refundTo: string;
  user?: string;
};

export function isSourceChainId(value: string): value is SourceChainId {
  return value in SOURCE_CHAINS;
}

export function addressesEqual(a: string, b: string): boolean {
  if (a.startsWith("0x") && b.startsWith("0x")) {
    return a.toLowerCase() === b.toLowerCase();
  }
  return a === b;
}

/** Reject tokens that are not the verified stablecoin configured for the chain. */
export function assertVerifiedOriginToken(
  source: SourceChain,
  token?: string | null,
  originCurrency?: string | null,
): void {
  if (token && token.trim().toUpperCase() !== source.currencySymbol) {
    throw new Error(
      `${source.name} quotes only support ${source.currencySymbol}, not ${token}`,
    );
  }
  if (
    originCurrency &&
    !addressesEqual(originCurrency.trim(), source.currencyAddress)
  ) {
    throw new Error(
      `Unsupported origin token address for ${source.name}; expected ${source.currencySymbol}`,
    );
  }
}

export function buildExactOutputDepositQuote(
  input: BuildQuoteInput,
): ExactOutputDepositQuoteRequest {
  if (!isSourceChainId(input.sourceChain)) {
    throw new Error(`Unsupported source chain: ${String(input.sourceChain)}`);
  }
  if (!input.recipient) {
    throw new Error("Relay recipient (Vibed pay_address) is required");
  }
  if (!(input.payAmountUsd > 0)) {
    throw new Error("payAmountUsd must be greater than 0");
  }

  const source = SOURCE_CHAINS[input.sourceChain];
  const refundTo = typeof input.refundTo === "string" ? input.refundTo.trim() : "";
  if (!refundTo) {
    throw new Error(`refundTo is required for ${source.name} deposit-address quotes`);
  }
  if (!isValidNonZeroAddressForVm(source.vm, refundTo)) {
    throw new Error(`refundTo must be a valid non-zero ${source.name} address`);
  }

  let user = refundTo;
  if (typeof input.user === "string" && input.user.trim().length > 0) {
    const explicitUser = input.user.trim();
    if (!isValidNonZeroAddressForVm(source.vm, explicitUser)) {
      throw new Error(`user must be a valid non-zero ${source.name} address`);
    }
    user = explicitUser;
  }

  const payload: ExactOutputDepositQuoteRequest = {
    user,
    originChainId: source.chainId,
    originCurrency: source.currencyAddress,
    destinationChainId: SOLANA_CHAIN_ID,
    destinationCurrency: SOLANA_USDC_MINT,
    // EXACT_OUTPUT amount is denominated in the destination currency (Solana USDC, 6 decimals).
    amount: usdToBaseUnits(input.payAmountUsd, 6),
    tradeType: "EXACT_OUTPUT",
    recipient: input.recipient,
    useDepositAddress: true,
    refundTo,
    strict: true,
  };
  validateExactOutputDepositQuote(payload);
  return payload;
}

export function validateExactOutputDepositQuote(
  payload: Record<string, unknown>,
): asserts payload is ExactOutputDepositQuoteRequest {
  if (payload.tradeType !== "EXACT_OUTPUT") {
    throw new Error("Relay quote tradeType must be EXACT_OUTPUT");
  }
  if (payload.useDepositAddress !== true) {
    throw new Error("Relay quote must set useDepositAddress: true");
  }
  if (payload.strict !== true) {
    throw new Error("Relay quote must set strict: true for EXACT_OUTPUT deposit addresses");
  }
  if (payload.destinationChainId !== SOLANA_CHAIN_ID) {
    throw new Error("Relay destination must be Solana");
  }
  if (payload.destinationCurrency !== SOLANA_USDC_MINT) {
    throw new Error("Relay destination currency must be Solana USDC");
  }
  const allowedOrigins = new Set(Object.values(SOURCE_CHAINS).map((c) => c.chainId));
  if (typeof payload.originChainId !== "number" || !allowedOrigins.has(payload.originChainId)) {
    throw new Error("Relay origin chain is not in the verified StackCard set");
  }
  if (typeof payload.amount !== "string" || !/^[0-9]+$/.test(payload.amount)) {
    throw new Error("Relay amount must be an integer string in destination base units");
  }
  if (typeof payload.recipient !== "string" || payload.recipient.length === 0) {
    throw new Error("Relay recipient is required");
  }
  const source = Object.values(SOURCE_CHAINS).find(
    (chain) => chain.chainId === payload.originChainId,
  );
  if (!source) {
    throw new Error("Relay origin chain is not in the verified StackCard set");
  }
  if (typeof payload.refundTo !== "string" || payload.refundTo.trim().length === 0) {
    throw new Error("Relay refundTo address is required");
  }
  if (!isValidNonZeroAddressForVm(source.vm, payload.refundTo)) {
    throw new Error(`Relay refundTo must be a valid non-zero ${source.name} address`);
  }
  if (typeof payload.user !== "string" || payload.user.trim().length === 0) {
    throw new Error("Relay user address is required");
  }
  if (!isValidNonZeroAddressForVm(source.vm, payload.user)) {
    throw new Error(`Relay user must be a valid non-zero ${source.name} address`);
  }
}

export type RelayAmount = {
  usd?: string | null;
  amount?: string | null;
  amountFormatted?: string | null;
};

export type RelayCurrencyInfo = {
  chainId?: number;
  address?: string;
  symbol?: string;
  name?: string;
  decimals?: number;
  [key: string]: unknown;
};

export type RelayCurrencyAmount = {
  currency?: RelayCurrencyInfo;
  amount?: string;
  amountFormatted?: string;
  amountUsd?: string | null;
  minimumAmount?: string;
  [key: string]: unknown;
};

export type RelayQuoteResponse = {
  requestId?: string;
  warnings?: Array<{ code?: string; message?: string }>;
  steps?: Array<{
    id?: string;
    action?: string;
    description?: string;
    kind?: string;
    status?: string;
    depositAddress?: {
      address?: string;
      type?: string;
      depositor?: string | null;
      depositTxHash?: string | null;
    } | null;
    data?: { to?: string };
    [key: string]: unknown;
  }>;
  fees?: Record<string, RelayAmount | RelayCurrencyInfo | undefined>;
  originGas?: RelayAmount;
  details?: {
    operation?: string;
    sender?: string;
    recipient?: string;
    currencyIn?: RelayCurrencyAmount;
    currencyOut?: RelayCurrencyAmount;
    totalImpact?: { usd?: string; percent?: string } | null;
    swapImpact?: { usd?: string; percent?: string } | null;
    rate?: string;
    timeEstimate?: number;
    [key: string]: unknown;
  };
};

export type RelayRequestTx = {
  txHash?: string;
  chainId?: number;
  status?: string;
  timestamp?: number;
  [key: string]: unknown;
};

export type RelayRequest = {
  id: string;
  status: string;
  user?: string;
  recipient?: string;
  sender?: string | null;
  refundTo?: string | null;
  supersededByRequestId?: string | null;
  depositAddress?: {
    address?: string;
    type?: string;
    depositor?: string | null;
    depositTxHash?: string | null;
  } | null;
  data?: {
    inTxs?: RelayRequestTx[];
    outTxs?: RelayRequestTx[];
    failReason?: string;
    [key: string]: unknown;
  };
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
};

export type RelayRequestsResponse = {
  requests?: RelayRequest[];
  continuation?: string;
};

export function extractDepositAddress(quote: RelayQuoteResponse): string | null {
  for (const step of quote.steps ?? []) {
    if (step.depositAddress?.address) {
      return step.depositAddress.address;
    }
  }
  return null;
}

export function extractDepositAddressType(quote: RelayQuoteResponse): string | null {
  for (const step of quote.steps ?? []) {
    if (step.depositAddress?.address) {
      return step.depositAddress.type ?? null;
    }
  }
  return null;
}

export class RelayClient {
  private readonly apiKey: string | undefined;
  private readonly quotePath: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    apiKey?: string;
    quotePath?: string;
    baseUrl?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = (options?.apiKey ?? process.env.RELAY_API_KEY)?.trim();
    this.quotePath = options?.quotePath ?? process.env.RELAY_QUOTE_PATH ?? RELAY_QUOTE_PATH;
    this.baseUrl = (options?.baseUrl ?? RELAY_API_BASE).replace(/\/$/, "");
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  private requireApiKey(): string {
    if (!this.apiKey || this.apiKey.includes("replace_me")) {
      throw new RelayConfigError("RELAY_API_KEY is not configured");
    }
    return this.apiKey;
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const apiKey = this.requireApiKey();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "x-api-key": apiKey,
    };
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new RelayApiError({
        status: 0,
        code: "network_error",
        message: "Relay API is unreachable",
      });
    }

    const text = await response.text();
    let json: unknown = {};
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        if (response.ok) {
          throw new RelayApiError({
            status: response.status,
            code: "invalid_response",
            message: "Relay returned a malformed JSON response",
          });
        }
      }
    }

    if (!response.ok) {
      const record =
        json && typeof json === "object" && !Array.isArray(json)
          ? (json as Record<string, unknown>)
          : {};
      const upstreamMessage =
        typeof record.message === "string" ? record.message : undefined;
      const errorCode =
        typeof record.errorCode === "string" ? record.errorCode : `http_${response.status}`;
      const requestId =
        typeof record.requestId === "string"
          ? record.requestId
          : response.headers.get("x-request-id") ?? undefined;
      throw new RelayApiError({
        status: response.status,
        code: errorCode,
        message: upstreamMessage ?? `Relay request failed with ${response.status}`,
        upstreamMessage,
        retryAfterSeconds: parseRetryAfterSeconds(response.headers.get("retry-after")),
        requestId,
      });
    }

    return json as T;
  }

  async quoteExactOutputDeposit(input: BuildQuoteInput): Promise<RelayQuoteResponse> {
    // Every deposit-address quote requires a valid non-zero origin-chain refund
    // address. buildExactOutputDepositQuote enforces this for all chains.
    const payload = buildExactOutputDepositQuote(input);
    return this.requestJson<RelayQuoteResponse>("POST", this.quotePath, payload);
  }

  async getRequestsByDepositAddress(depositAddress: string): Promise<RelayRequest[]> {
    const address = depositAddress.trim();
    if (!address) {
      throw new Error("depositAddress is required");
    }
    const query = new URLSearchParams({
      depositAddress: address,
      includePendingRequests: "true",
    });
    const json = await this.requestJson<RelayRequestsResponse>(
      "GET",
      `${RELAY_REQUESTS_PATH}?${query.toString()}`,
    );
    return Array.isArray(json.requests) ? json.requests : [];
  }
}
