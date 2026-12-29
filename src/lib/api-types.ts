/**
 * Shared request/response contracts for StackCard server routes and client views.
 * No secrets and no Node-only imports belong in this file.
 */

export type SourceChainId =
  | "tron"
  | "base"
  | "bsc"
  | "polygon"
  | "arbitrum"
  | "ethereum"
  | "gnosis"
  | "hyperliquid";

export type VibedMode = "live" | "sandbox";

export type ApiErrorBody = {
  ok: false;
  error: string;
  message: string;
  upstreamStatus?: number;
  upstreamCode?: string;
  retryAfterSeconds?: number;
  requestId?: string;
  details?: unknown;
};

/* ------------------------------- Pricing -------------------------------- */

export type PricingExample = {
  amount_usd: number;
  you_pay_usd: number;
};

export type PricingTier = {
  card_type: "online" | "standard";
  label: string;
  description: string;
  card_issue_usd: number;
  topup_fee_percent: number;
  topup_fixed_fee_usd: number;
  topup_min_usd: number;
  topup_max_usd: number | null;
  examples: PricingExample[];
  kyc_required: false;
  phone_required: boolean;
  wallet_method: "online_checkout" | "link";
  wallets: string[];
};

export type VibedPricingRaw = {
  currency?: string;
  card_issue_usd: number;
  topup_fee_percent: number;
  topup_fixed_fee_usd: number;
  topup_min_usd: number;
  topup_max_usd?: number | null;
  close_fee_usd?: number;
  examples?: PricingExample[];
  online_card: {
    card_issue_usd: number;
    topup_fee_percent: number;
    topup_fixed_fee_usd: number;
    topup_min_usd: number;
    examples?: PricingExample[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type PricingResponse = {
  ok: true;
  source: string;
  fetched_at: string;
  cached: boolean;
  stale: boolean;
  currency: string;
  tiers: {
    online: PricingTier;
    standard: PricingTier;
  };
  raw: VibedPricingRaw;
};

/* -------------------------------- Quote --------------------------------- */

export type QuoteAmount = {
  baseUnits: string;
  formatted: string;
  usd: string | null;
};

export type QuoteFeeComponent = {
  usd: number | null;
  amount: string | null;
  amountFormatted: string | null;
};

export type QuoteResponse = {
  ok: true;
  quote: {
    requestId: string | null;
    depositAddress: string;
    depositAddressType: string | null;
    source: {
      id: SourceChainId;
      name: string;
      chainId: number;
      token: {
        symbol: string;
        address: string;
        decimals: number;
      };
      amount: QuoteAmount;
    };
    destination: {
      chainId: number;
      name: "Solana";
      token: {
        symbol: "USDC";
        mint: string;
        decimals: 6;
      };
      recipient: string;
      exactReceive: QuoteAmount;
    };
    etaSeconds: number | null;
    fees: {
      totalUsd: number;
      breakdown: Record<string, QuoteFeeComponent>;
    };
    totalImpact: { usd: string; percent: string } | null;
    swapImpact: { usd: string; percent: string } | null;
    rate: string | null;
    warnings: Array<{ code: string; message: string }>;
  };
};

/* ----------------------------- Bridge status ---------------------------- */

export type BridgeStatus =
  | "waiting"
  | "confirming"
  | "settled"
  | "refunded"
  | "failed"
  | "unknown";

export type BridgeStatusResponse = {
  ok: true;
  depositAddress: string;
  status: BridgeStatus;
  relayStatus: string | null;
  found: boolean;
  requestId: string | null;
  originChainId: number | null;
  destinationChainId: number | null;
  originTxHash: string | null;
  destinationTxHash: string | null;
  refundTxHash: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  polledAt: string;
};

/* ------------------------------- Payments ------------------------------- */

export type PaymentSummary = {
  id: string;
  status: string;
  purpose: string | null;
  card_type: "online" | "standard" | null;
  card_id: string | null;
  amount_usd: number;
  price_usd: number | null;
  fee_usd: number | null;
  pay_amount: number;
  pay_currency: string;
  pay_network: string;
  pay_address: string;
  checkout_url: string | null;
  solana_pay_url: string | null;
  expires_at: string | null;
  livemode: boolean | null;
  received_usdc: number | null;
  error: string | null;
};

export type CreatePaymentResponse = {
  ok: true;
  mode: VibedMode;
  client_ref: string;
  settlement: "solana_direct" | "relay_exact_output_deposit";
  payment: PaymentSummary;
};

export type PaymentStatusResponse = {
  ok: true;
  mode: VibedMode;
  payment: PaymentSummary;
};

/* ------------------------------- Virtual cards -------------------------- */

export type SanitizedCard = {
  id: string;
  status: string;
  type: string | null;
  last4: string | null;
  expiry: string | null;
  balance_usd: number | null;
  balance_as_of: string | null;
  frozen: boolean;
  wallet_method: string | null;
  client_ref: string | null;
  activation_pending: boolean;
  first_topup_min_usd: number | null;
  name: string | null;
  email: string | null;
  created_at: string | null;
};

export type CardResponse = {
  ok: true;
  mode: VibedMode;
  card: SanitizedCard;
  activation_label: string | null;
};

export type CardsListResponse = {
  ok: true;
  mode: VibedMode;
  cards: SanitizedCard[];
};

export type CardActionResponse = {
  ok: true;
  mode: VibedMode;
  id: string;
  status: string;
  frozen: boolean;
};

export type CardRevealResponse = {
  ok: true;
  mode: VibedMode;
  id: string;
  last4: string | null;
  expiry: string | null;
  number: string | null;
  cvv: string | null;
  billing_address: string | null;
  details_url: string | null;
};

export type VirtualCardTransaction = {
  id: string;
  description: string;
  amountUsd: number;
  status: string;
  declineReason: string | null;
  date: string | null;
};

export type CardTransactionsResponse = {
  ok: true;
  mode: VibedMode;
  transactions: VirtualCardTransaction[];
  stale: boolean;
  asOf: string | null;
};

export type WalletCodeResponse = {
  ok: true;
  mode: VibedMode;
  id: string;
  status: "link" | "manual" | string;
  wallet_link: string | null;
  wallet_qr_data_url: string | null;
  note: string | null;
};

export type VerificationCode = {
  code: string;
  kind: string;
  received_at: string;
};

export type CodesResponse = {
  ok: true;
  mode: VibedMode;
  codes: VerificationCode[];
  wallet_code_status: string | null;
};

/* ------------------------------ Spend Guard ----------------------------- */

export type GuardRulesPayload = {
  cumulativeCapUsd: number;
  singleChargeLimitUsd: number;
  dailyCapUsd: number | null;
  merchantAllowlist: string[];
  merchantBlocklist: string[];
  categoryAllowlist: string[];
  categoryBlocklist: string[];
  autoFreeze?: boolean;
  microProbeProtection?: boolean;
  microProbeThresholdUsd?: number;
  singleMerchantLock?: string | null;
  velocityMaxTx?: number;
  velocityWindowSec?: number;
};

export type GuardStateResponse = {
  ok: true;
  cardId: string;
  persisted: boolean;
  rules: GuardRulesPayload;
  spend: {
    cumulativeSpendUsd: number;
    dailySpendUsd: number;
    dailySpendDate: string | null;
    frozen: boolean;
  };
};

export type WebhookAuditEntry = {
  id: string;
  receivedAt: string;
  eventId: string | null;
  eventType: string | null;
  cardId: string | null;
  livemode: boolean | null;
  signatureValid: boolean;
  hmacVerifyMs: number;
  guardDecisionMs: number;
  decision: "allow" | "freeze" | "ignored" | "duplicate" | "rejected" | "error";
  reasons: string[];
  chargeUsd: number;
  merchant: string | null;
  category: string | null;
  httpStatus: number;
};

export type WebhookAuditResponse = {
  ok: true;
  entries: WebhookAuditEntry[];
  summary: {
    total: number;
    verified: number;
    rejected: number;
    allowed: number;
    frozen: number;
    duplicates: number;
    avg_guard_ms: number;
    max_guard_ms: number;
  };
  polledAt: string;
};

/* ------------------------------- Site stats ------------------------------ */

export type StatsResponse = {
  cardsIssued: number;
  autoFreezes: number;
  sandboxVisitors: number;
};
