import { usdToBaseUnits } from "@/lib/money";

export const SOLANA_CHAIN_ID = 792703809;
export const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const RELAY_API_BASE = "https://api.relay.link";
/** Current quote endpoint as of Dec 27, 2026. POST /quote is deprecated (retire Feb 23, 2027). */
export const RELAY_QUOTE_PATH = "/quote/v3";
export const RELAY_QUOTE_V1_PATH = "/quote";

export type SourceChainId =
  | "tron"
  | "base"
  | "bsc"
  | "polygon"
  | "arbitrum"
  | "ethereum"
  | "gnosis"
  | "hyperliquid";

export type SourceChain = {
  id: SourceChainId;
  name: string;
  chainId: number;
  vm: "tvm" | "evm" | "hypevm";
  currencySymbol: "USDT" | "USDC";
  currencyAddress: string;
  currencyDecimals: number;
  refundToSender: string;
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
    refundToSender: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
  },
  base: {
    id: "base",
    name: "Base",
    chainId: 8453,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    currencyDecimals: 6,
    refundToSender: "0x0000000000000000000000000000000000000000",
  },
  bsc: {
    id: "bsc",
    name: "BNB Smart Chain",
    chainId: 56,
    vm: "evm",
    currencySymbol: "USDT",
    currencyAddress: "0x55d398326f99059ff775485246999027b3197955",
    currencyDecimals: 18,
    refundToSender: "0x0000000000000000000000000000000000000000",
  },
  polygon: {
    id: "polygon",
    name: "Polygon",
    chainId: 137,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    currencyDecimals: 6,
    refundToSender: "0x0000000000000000000000000000000000000000",
  },
  arbitrum: {
    id: "arbitrum",
    name: "Arbitrum",
    chainId: 42161,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    currencyDecimals: 6,
    refundToSender: "0x0000000000000000000000000000000000000000",
  },
  ethereum: {
    id: "ethereum",
    name: "Ethereum",
    chainId: 1,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    currencyDecimals: 6,
    refundToSender: "0x0000000000000000000000000000000000000000",
  },
  gnosis: {
    id: "gnosis",
    name: "Gnosis",
    chainId: 100,
    vm: "evm",
    currencySymbol: "USDC",
    currencyAddress: "0x2a22f9c3b484c3629090feed35f17ff8f88f76f0",
    currencyDecimals: 6,
    refundToSender: "0x0000000000000000000000000000000000000000",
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
    refundToSender: "0x0000000000000000000000000000000000000000",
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
};

export type BuildQuoteInput = {
  sourceChain: SourceChainId;
  recipient: string;
  payAmountUsd: number;
  user?: string;
};

export function isSourceChainId(value: string): value is SourceChainId {
  return value in SOURCE_CHAINS;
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
  const payload: ExactOutputDepositQuoteRequest = {
    user: input.user ?? source.refundToSender,
    originChainId: source.chainId,
    originCurrency: source.currencyAddress,
    destinationChainId: SOLANA_CHAIN_ID,
    destinationCurrency: SOLANA_USDC_MINT,
    // EXACT_OUTPUT amount is denominated in the destination currency (Solana USDC, 6 decimals).
    amount: usdToBaseUnits(input.payAmountUsd, 6),
    tradeType: "EXACT_OUTPUT",
    recipient: input.recipient,
    useDepositAddress: true,
    refundTo: source.refundToSender,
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
}

export type RelayQuoteResponse = {
  requestId?: string;
  steps?: Array<{
    id?: string;
    depositAddress?: { address?: string; type?: string };
    data?: { to?: string };
  }>;
};

export function extractDepositAddress(quote: RelayQuoteResponse): string | null {
  for (const step of quote.steps ?? []) {
    if (step.depositAddress?.address) {
      return step.depositAddress.address;
    }
    if (step.data?.to) {
      return step.data.to;
    }
  }
  return null;
}

export class RelayClient {
  private readonly apiKey: string | undefined;
  private readonly quotePath: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: { apiKey?: string; quotePath?: string; fetchImpl?: typeof fetch }) {
    this.apiKey = options?.apiKey ?? process.env.RELAY_API_KEY;
    this.quotePath = options?.quotePath ?? process.env.RELAY_QUOTE_PATH ?? RELAY_QUOTE_PATH;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async quoteExactOutputDeposit(input: BuildQuoteInput): Promise<RelayQuoteResponse> {
    const payload = buildExactOutputDepositQuote(input);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers["x-api-key"] = this.apiKey;
    }
    const response = await this.fetchImpl(`${RELAY_API_BASE}${this.quotePath}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const json = (await response.json()) as RelayQuoteResponse & { message?: string };
    if (!response.ok) {
      throw new Error(json.message ?? `Relay quote failed with ${response.status}`);
    }
    return json;
  }
}
