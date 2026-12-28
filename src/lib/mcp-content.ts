export type McpToolInput = {
  name: string;
  type: string;
  requirement: "required" | "optional";
  description: string;
};

export type McpToolOutput = {
  name: string;
  description: string;
};

export type McpToolDoc = {
  name: string;
  title: string;
  mode: "Read-only" | "Write" | "Emergency";
  description: string;
  inputs: McpToolInput[];
  outputs: McpToolOutput[];
};

export const MCP_TOOL_DOCS: McpToolDoc[] = [
  {
    name: "quote_cross_chain_funding",
    title: "Quote cross-chain virtual card funding",
    mode: "Read-only",
    description:
      "Get a live Relay v3 EXACT_OUTPUT quote to fund a StackCard virtual card with Solana USDC from Base, Arbitrum, Polygon, Ethereum, TRON, BNB, Gnosis, or Hyperliquid. Read-only; Relay credentials stay server-side and valid non-zero refundTo is required.",
    inputs: [
      {
        name: "sourceChain",
        type: '"base" | "arbitrum" | "polygon" | "ethereum" | "tron" | "bsc" | "gnosis" | "hyperliquid"',
        requirement: "required",
        description: "Origin chain to bridge stablecoins from.",
      },
      {
        name: "payAddress",
        type: "string",
        requirement: "required",
        description: "Solana USDC pay_address from the StackCard virtual card funding order.",
      },
      {
        name: "refundTo",
        type: "string",
        requirement: "required",
        description: "Valid non-zero origin-chain refund address for the deposit-address quote.",
      },
      {
        name: "payAmountUsd",
        type: "number",
        requirement: "optional",
        description: "Exact Solana USDC output in USD; defaults to 15.34.",
      },
    ],
    outputs: [
      { name: "ok", description: "Boolean success flag." },
      { name: "sourceChain", description: "Origin chain id." },
      { name: "latencyMs", description: "Measured Relay quote latency." },
      {
        name: "quote.requestId / depositAddress / depositAddressType",
        description: "Relay quote id and one-time deposit address.",
      },
      {
        name: "quote.source",
        description: "Origin chain token, amount, and USD value.",
      },
      {
        name: "quote.destination",
        description: "Solana USDC recipient, token, and exact receive amount.",
      },
      { name: "quote.etaSeconds", description: "Relay time estimate in seconds." },
      { name: "quote.fees", description: "Total USD and per-component fee breakdown." },
      {
        name: "quote.totalImpact / swapImpact / rate",
        description: "Relay price-impact and rate fields.",
      },
      { name: "quote.warnings", description: "Relay warning codes and messages." },
    ],
  },
  {
    name: "request_bounded_virtual_card",
    title: "Request a bounded virtual card",
    mode: "Write",
    description:
      "Request a new bounded StackCard virtual card. Requires explicit perTxCapUsd, dailyCapUsd, and allowedMerchants (unrestricted requests are rejected), forces micro-probe protection on, and forces the velocity burst breaker on. Returns funding deposit details and the virtual card id only; never returns raw card number, expiry, or CVV.",
    inputs: [
      {
        name: "perTxCapUsd",
        type: "number",
        requirement: "required",
        description: "Required explicit per-transaction cap for the virtual card.",
      },
      {
        name: "dailyCapUsd",
        type: "number",
        requirement: "required",
        description: "Required explicit daily cap for the virtual card.",
      },
      {
        name: "allowedMerchants",
        type: "string[]",
        requirement: "required",
        description:
          "Required explicit merchant allowlist; unrestricted virtual cards are rejected.",
      },
      {
        name: "lifetimeCapUsd",
        type: "number",
        requirement: "optional",
        description: "Optional lifetime cap; defaults to dailyCapUsd.",
      },
      {
        name: "amountUsd",
        type: "number",
        requirement: "optional",
        description: "Optional virtual card funding load in USD; defaults to 5.",
      },
      {
        name: "cardType",
        type: '"online" | "standard"',
        requirement: "optional",
        description: "Virtual card type; defaults to online.",
      },
      {
        name: "phone",
        type: "string",
        requirement: "optional",
        description: "E.164 phone number, required only for standard virtual cards.",
      },
      {
        name: "singleMerchantLock",
        type: "string | null",
        requirement: "optional",
        description: "Optional exact vendor lock; must be one of allowedMerchants.",
      },
      {
        name: "microProbeThresholdUsd",
        type: "number",
        requirement: "optional",
        description: "Optional micro-probe threshold in USD; defaults to 2.00.",
      },
      {
        name: "clientRef",
        type: "string",
        requirement: "optional",
        description: "Optional client reference used to group virtual card orders.",
      },
      {
        name: "idempotencyKey",
        type: "string",
        requirement: "optional",
        description: "Optional idempotency key for the funding order.",
      },
    ],
    outputs: [
      { name: "ok", description: "Boolean success flag." },
      { name: "mode", description: "Resolved Vibed mode (live or sandbox)." },
      { name: "cardId", description: "Virtual card id, or null while issuance is pending." },
      {
        name: "funding",
        description:
          "paymentId, status, payAmount, payCurrency, payNetwork, payAddress, checkoutUrl, solanaPayUrl, expiresAt.",
      },
      {
        name: "guard",
        description:
          "perTxCapUsd, dailyCapUsd, lifetimeCapUsd, allowedMerchants, singleMerchantLock, microProbeProtection, microProbeThresholdUsd, velocityMaxTx, velocityWindowSec, appliedToCardId, pendingUntilVirtualCardIssued.",
      },
    ],
  },
  {
    name: "get_spend_guard_status",
    title: "Get Spend Guard status",
    mode: "Read-only",
    description:
      "Read a virtual card's Spend Guard status: remaining per-transaction, daily, and lifetime caps, active anti-fraud rules, freeze status, and recent signed audit verdicts. Never returns raw PAN/CVV.",
    inputs: [
      {
        name: "cardId",
        type: "string",
        requirement: "required",
        description: "Virtual card id to inspect.",
      },
      {
        name: "auditLimit",
        type: "integer",
        requirement: "optional",
        description: "Optional number of recent audit verdicts to return (1-50, default 10).",
      },
    ],
    outputs: [
      { name: "ok", description: "Boolean success flag." },
      { name: "cardId", description: "Virtual card id." },
      { name: "frozen", description: "Current virtual card freeze state." },
      {
        name: "remainingCaps",
        description: "perTransactionUsd, dailyUsd, lifetimeUsd.",
      },
      {
        name: "spend",
        description: "cumulativeSpendUsd, dailySpendUsd, dailySpendDate.",
      },
      {
        name: "rules",
        description: "Persisted Spend Guard rule set for the virtual card.",
      },
      {
        name: "antiFraudRules",
        description:
          "microProbeProtection, microProbeThresholdUsd, singleMerchantLock, velocityMaxTx, velocityWindowSec, velocityWindowCount, velocityWindowRemainingTx.",
      },
      {
        name: "recentAuditVerdicts",
        description: "Recent signed audit verdicts with decision, reasons, and timings.",
      },
      {
        name: "recentFreezes",
        description: "Recent freeze records with eventId, reason, chargeUsd, createdAt.",
      },
    ],
  },
  {
    name: "freeze_virtual_card",
    title: "Freeze virtual card (emergency kill switch)",
    mode: "Emergency",
    description:
      "Emergency kill switch: immediately freeze a StackCard virtual card through Vibed and persist the frozen state. Never returns raw PAN/CVV.",
    inputs: [
      {
        name: "cardId",
        type: "string",
        requirement: "required",
        description: "Virtual card id to freeze immediately.",
      },
      {
        name: "idempotencyKey",
        type: "string",
        requirement: "optional",
        description: "Optional idempotency key for the emergency freeze call.",
      },
    ],
    outputs: [
      { name: "ok", description: "Boolean success flag." },
      { name: "cardId", description: "Virtual card id." },
      { name: "frozen", description: "Set to true after the freeze." },
      { name: "status", description: "Upstream Vibed status." },
      { name: "idempotencyKey", description: "Idempotency key used for the freeze." },
      { name: "persisted", description: "Whether the frozen state and audit row were persisted." },
    ],
  },
];

export const MCP_RUN_COMMAND = "npm run --silent mcp";

export const MCP_CLAUDE_CLI_COMMAND =
  "claude mcp add stackcard -- npm run --silent mcp";

export const MCP_CLIENT_CONFIG = `{
  "mcpServers": {
    "stackcard": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "env": {
        "STACKCARD_MCP_MODE": "sandbox"
      }
    }
  }
}`;

export const CLAUDE_CODE_MCP_CONFIG = MCP_CLIENT_CONFIG;
export const CURSOR_MCP_CONFIG = MCP_CLIENT_CONFIG;

export const MCP_BOUNDED_CARD_EXAMPLE_REQUEST = {
  perTxCapUsd: 5,
  dailyCapUsd: 20,
  allowedMerchants: ["DeepSeek"],
  lifetimeCapUsd: 20,
  amountUsd: 5,
};

export const MCP_BOUNDED_CARD_EXAMPLE_RESPONSE = {
  ok: true,
  mode: "sandbox",
  cardId: "pp_bounded_card_1",
  funding: {
    paymentId: "pay_bounded_1",
    status: "waiting",
    payAmount: 15.34,
    payCurrency: "USDC",
    payNetwork: "solana",
    payAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    checkoutUrl: null,
    solanaPayUrl:
      "solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU?amount=15.34",
    expiresAt: "2026-12-29T10:00:00.000Z",
  },
  guard: {
    perTxCapUsd: 5,
    dailyCapUsd: 20,
    lifetimeCapUsd: 20,
    allowedMerchants: ["DeepSeek"],
    singleMerchantLock: null,
    microProbeProtection: true,
    microProbeThresholdUsd: 2,
    velocityMaxTx: 3,
    velocityWindowSec: 60,
    appliedToCardId: "pp_bounded_card_1",
    pendingUntilVirtualCardIssued: false,
  },
};
