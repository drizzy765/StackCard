import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  buildBoundedGuardRules,
  createStackcardMcpServer,
  freezeVirtualCard,
  getSpendGuardStatus,
  quoteCrossChainFunding,
  requestBoundedVirtualCard,
  validateBoundedCardRequest,
} from "@/mcp/server";
import { MemoryWebhookStore, resetRuntimeWebhookStore } from "@/lib/webhooks/store";
import type { GuardRules } from "@/lib/guard/engine";
import type { RelayQuoteResponse } from "@/lib/relay/client";
import type { VibedClient, VibedPayment } from "@/lib/vibed/client";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const REFUND_BASE = "0x1111111111111111111111111111111111111111";
const T0 = Date.parse("2026-12-28T12:00:00.000Z");

const VALID_REQUEST = {
  perTxCapUsd: 5,
  dailyCapUsd: 20,
  allowedMerchants: ["DeepSeek"],
};

const PAYMENT_FIXTURE: VibedPayment & Record<string, unknown> = {
  id: "pay_bounded_1",
  object: "payment",
  status: "waiting",
  purpose: "card",
  card_type: "online",
  card_id: "pp_bounded_card_1",
  amount_usd: 5,
  pay_amount: 15.34,
  pay_currency: "USDC",
  pay_network: "solana",
  pay_address: PAY_ADDRESS,
  checkout_url: undefined,
  solana_pay_url: "solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU?amount=15.34",
  expires_at: "2026-12-29T10:00:00.000Z",
  livemode: true,
  // Decoy raw card fields that must never be forwarded by the tool.
  number: "4242424242424242",
  pan: "5555555555554444",
  cvv: "987654",
  expiry: "12/30",
  card_number: "4000000000000002",
};

const QUOTE_FIXTURE: RelayQuoteResponse = {
  requestId: "relay_mcp_quote_1",
  steps: [
    {
      id: "deposit",
      action: "Deposit",
      description: "Send USDC on Base",
      kind: "transaction",
      status: "incomplete",
      depositAddress: { address: "0xdepositmcp0000000000000000000000000001", type: "strict" },
    },
  ],
  fees: { execution: { usd: "-0.02", amount: "1", amountFormatted: "0.02" } },
  details: {
    currencyIn: { amount: "15340000", amountFormatted: "15.34", amountUsd: "15.34" },
    currencyOut: { amount: "15340000", amountFormatted: "15.34", amountUsd: "15.34" },
    timeEstimate: 2,
  },
  warnings: [],
};

function createMockVibed(
  payment: VibedPayment & Record<string, unknown> = PAYMENT_FIXTURE,
) {
  const createPayment = vi.fn(async (): Promise<VibedPayment> => payment);
  const freezeCard = vi.fn(
    async (cardId: string): Promise<{ id: string; status: string }> => ({
      id: cardId,
      status: "frozen",
    }),
  );
  const client = { createPayment, freezeCard } as unknown as Pick<
    VibedClient,
    "createPayment" | "freezeCard"
  >;
  return {
    client,
    createPayment,
    freezeCard,
  };
}

beforeEach(() => {
  resetRuntimeWebhookStore();
  vi.clearAllMocks();
});

describe("stackcard-mcp zero-trust validation", () => {
  it.each([
    ["missing perTxCapUsd", { dailyCapUsd: 20, allowedMerchants: ["DeepSeek"] }, /perTxCapUsd/],
    ["missing dailyCapUsd", { perTxCapUsd: 5, allowedMerchants: ["DeepSeek"] }, /dailyCapUsd/],
    ["missing allowedMerchants", { perTxCapUsd: 5, dailyCapUsd: 20 }, /allowedMerchants/],
    ["empty allowedMerchants", { ...VALID_REQUEST, allowedMerchants: [] }, /allowedMerchants/],
    ["wildcard merchant", { ...VALID_REQUEST, allowedMerchants: ["*"] }, /Wildcard/],
    ["blank merchant", { ...VALID_REQUEST, allowedMerchants: ["  "] }, /blank/],
    ["zero perTxCapUsd", { ...VALID_REQUEST, perTxCapUsd: 0 }, /perTxCapUsd/],
    ["negative dailyCapUsd", { ...VALID_REQUEST, dailyCapUsd: -1 }, /dailyCapUsd/],
    ["infinite cap", { ...VALID_REQUEST, dailyCapUsd: Number.POSITIVE_INFINITY }, /dailyCapUsd/],
    ["disabling micro-probe", { ...VALID_REQUEST, microProbeProtection: false }, /microProbeProtection/],
    ["disabling velocity breaker", { ...VALID_REQUEST, velocityMaxTx: 0 }, /velocity burst breaker/i],
    ["lock outside allowlist", { ...VALID_REQUEST, singleMerchantLock: "OpenAI" }, /allowedMerchants/],
    ["non-object input", "not-an-object", /JSON object/],
  ])("rejects %s", (_label, input, errorPattern) => {
    const result = validateBoundedCardRequest(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(errorPattern);
    }
  });

  it("forces micro-probe protection and the velocity burst breaker on", () => {
    const validated = validateBoundedCardRequest({
      ...VALID_REQUEST,
      lifetimeCapUsd: 50,
      singleMerchantLock: "deepseek",
      microProbeThresholdUsd: 1.5,
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.lifetimeCapUsd).toBe(50);
    expect(validated.value.singleMerchantLock).toBe("deepseek");

    const rules = buildBoundedGuardRules(validated.value);
    expect(rules).toMatchObject({
      cumulativeCapUsd: 50,
      singleChargeLimitUsd: 5,
      dailyCapUsd: 20,
      merchantAllowlist: ["DeepSeek"],
      singleMerchantLock: "deepseek",
      microProbeProtection: true,
      microProbeThresholdUsd: 1.5,
      velocityMaxTx: 3,
      velocityWindowSec: 60,
      autoFreeze: true,
    });
  });

  it("defaults lifetime cap to daily cap and funding amount to 5", () => {
    const validated = validateBoundedCardRequest(VALID_REQUEST);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.value.lifetimeCapUsd).toBe(20);
      expect(validated.value.amountUsd).toBe(5);
      expect(validated.value.cardType).toBe("online");
    }
  });
});

describe("request_bounded_virtual_card", () => {
  it("returns funding deposit details and cardId only, never raw PAN/CVV, and applies guard rules", async () => {
    const store = new MemoryWebhookStore();
    const vibed = createMockVibed();
    const result = await requestBoundedVirtualCard(VALID_REQUEST, {
      store,
      mode: "sandbox",
      newId: () => "fixed-id",
      createVibedClient: () => vibed.client,
    });

    expect(result.ok).toBe(true);
    expect(result.cardId).toBe("pp_bounded_card_1");
    expect(result.mode).toBe("sandbox");
    expect(result.funding).toEqual({
      paymentId: "pay_bounded_1",
      status: "waiting",
      payAmount: 15.34,
      payCurrency: "USDC",
      payNetwork: "solana",
      payAddress: PAY_ADDRESS,
      checkoutUrl: null,
      solanaPayUrl: PAYMENT_FIXTURE.solana_pay_url,
      expiresAt: "2026-12-29T10:00:00.000Z",
    });
    expect(result.guard).toMatchObject({
      perTxCapUsd: 5,
      dailyCapUsd: 20,
      lifetimeCapUsd: 20,
      allowedMerchants: ["DeepSeek"],
      microProbeProtection: true,
      velocityMaxTx: 3,
      velocityWindowSec: 60,
      appliedToCardId: "pp_bounded_card_1",
      pendingUntilVirtualCardIssued: false,
    });

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("4242424242424242");
    expect(serialized).not.toContain("5555555555554444");
    expect(serialized).not.toContain("987654");
    expect(serialized).not.toContain("4000000000000002");
    const parsed = result as Record<string, unknown>;
    expect(parsed.number).toBeUndefined();
    expect(parsed.pan).toBeUndefined();
    expect(parsed.cvv).toBeUndefined();
    expect((parsed.funding as Record<string, unknown>).cvv).toBeUndefined();
    expect(vibed.createPayment).toHaveBeenCalledTimes(1);
    expect(vibed.createPayment).toHaveBeenCalledWith(
      {
        type: "card",
        amount_usd: 5,
        card_type: "online",
        client_ref: "stackcard-mcp-agent",
      },
      "mcp-bounded-virtual-card-fixed-id",
    );

    const card = await store.getCard("pp_bounded_card_1");
    expect(card?.rules).toMatchObject({
      cumulativeCapUsd: 20,
      singleChargeLimitUsd: 5,
      dailyCapUsd: 20,
      merchantAllowlist: ["DeepSeek"],
      microProbeProtection: true,
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    });
    expect(await store.getPaymentIntentByVibedId("pay_bounded_1")).toMatchObject({
      idempotencyKey: "mcp-bounded-virtual-card-fixed-id",
      status: "waiting",
    });
  });

  it("persists pending bounded rules when Vibed has not issued the virtual card yet", async () => {
    const store = new MemoryWebhookStore();
    const vibed = createMockVibed({ ...PAYMENT_FIXTURE, card_id: null });
    const result = await requestBoundedVirtualCard(
      { ...VALID_REQUEST, idempotencyKey: "wanted-key-1" },
      {
        store,
        mode: "live",
        createVibedClient: () => vibed.client,
      },
    );
    expect(result.ok).toBe(true);
    expect(result.cardId).toBeNull();
    expect(result.guard).toMatchObject({
      appliedToCardId: null,
      pendingUntilVirtualCardIssued: true,
    });
    expect(vibed.createPayment).toHaveBeenCalledWith(
      expect.any(Object),
      "wanted-key-1",
    );
    expect(await store.getPendingGuardRules("pay_bounded_1")).toMatchObject({
      singleChargeLimitUsd: 5,
      microProbeProtection: true,
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    });
  });

  it("does not call Vibed when validation rejects an uncapped request", async () => {
    const store = new MemoryWebhookStore();
    const vibed = createMockVibed();
    const result = await requestBoundedVirtualCard(
      { perTxCapUsd: 5, allowedMerchants: ["DeepSeek"] },
      { store, createVibedClient: () => vibed.client },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid_request" });
    expect(vibed.createPayment).not.toHaveBeenCalled();
  });

  it("maps upstream failures without leaking credentials", async () => {
    const store = new MemoryWebhookStore();
    const failing = {
      createPayment: vi.fn(async () => {
        throw Object.assign(new Error("Vibed rejected the server API key"), {
          code: "unauthorized",
          status: 401,
        });
      }),
      freezeCard: vi.fn(),
    };
    const result = await requestBoundedVirtualCard(VALID_REQUEST, {
      store,
      createVibedClient: () => failing,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "vibed_create_payment_failed",
      code: "unauthorized",
      upstreamStatus: 401,
    });
  });
});

describe("quote_cross_chain_funding", () => {
  it("returns a live-format Relay v3 EXACT_OUTPUT quote for a supported chain", async () => {
    const quoteExactOutputDeposit = vi.fn(async () => QUOTE_FIXTURE);
    const result = await quoteCrossChainFunding(
      {
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        refundTo: REFUND_BASE,
        payAmountUsd: 15.34,
      },
      { createRelayClient: () => ({ quoteExactOutputDeposit }) },
    );
    expect(result.ok).toBe(true);
    expect(result.sourceChain).toBe("base");
    expect(typeof result.latencyMs).toBe("number");
    const quote = result.quote as Record<string, unknown>;
    expect(quote).toMatchObject({
      requestId: "relay_mcp_quote_1",
      depositAddress: "0xdepositmcp0000000000000000000000000001",
      etaSeconds: 2,
    });
    expect(quoteExactOutputDeposit).toHaveBeenCalledWith({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: 15.34,
      refundTo: REFUND_BASE,
    });
  });

  it("rejects unsupported chains and zero refund addresses before calling Relay", async () => {
    const quoteExactOutputDeposit = vi.fn();
    const invalidChain = await quoteCrossChainFunding(
      {
        sourceChain: "solana",
        payAddress: PAY_ADDRESS,
        refundTo: REFUND_BASE,
      },
      { createRelayClient: () => ({ quoteExactOutputDeposit }) },
    );
    expect(invalidChain).toMatchObject({ ok: false, error: "invalid_request" });

    const zeroRefund = await quoteCrossChainFunding(
      {
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        refundTo: "0x0000000000000000000000000000000000000000",
      },
      { createRelayClient: () => ({ quoteExactOutputDeposit }) },
    );
    expect(zeroRefund).toMatchObject({ ok: false, error: "invalid_request" });
    expect(quoteExactOutputDeposit).not.toHaveBeenCalled();
  });

  it("rejects Relay quote responses whose deposit address type is not strict", async () => {
    const quoteExactOutputDeposit = vi.fn(async () => ({
      ...QUOTE_FIXTURE,
      steps: [
        {
          ...QUOTE_FIXTURE.steps![0]!,
          depositAddress: {
            address: "0xdepositmcp0000000000000000000000000001",
            type: "open",
          },
        },
      ],
    }));
    const result = await quoteCrossChainFunding(
      {
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        refundTo: REFUND_BASE,
        payAmountUsd: 15.34,
      },
      { createRelayClient: () => ({ quoteExactOutputDeposit }) },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid_quote_response" });
    expect(result.message as string).toMatch(/strict/);
  });
});

describe("get_spend_guard_status and freeze_virtual_card", () => {
  it("returns remaining caps, anti-fraud rules, freeze status, and recent audit verdicts", async () => {
    const store = new MemoryWebhookStore();
    const rules: GuardRules = {
      cumulativeCapUsd: 50,
      singleChargeLimitUsd: 10,
      dailyCapUsd: 20,
      merchantAllowlist: ["DeepSeek"],
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    };
    await store.setRules("pp_status_1", rules);
    await store.addSpend("pp_status_1", 7.5);
    await store.recordTransactionTimestamp("pp_status_1", T0 - 5_000);
    await store.recordTransactionTimestamp("pp_status_1", T0 - 1_000);
    await store.recordAudit({
      id: "audit-mcp-1",
      receivedAt: new Date(T0).toISOString(),
      eventId: "evt_mcp_1",
      eventType: "card.transaction",
      cardId: "pp_status_1",
      livemode: true,
      signatureValid: true,
      hmacVerifyMs: 0.01,
      guardDecisionMs: 0.02,
      decision: "allow",
      reasons: [],
      chargeUsd: 7.5,
      merchant: "DeepSeek",
      category: null,
      httpStatus: 200,
    });

    const result = await getSpendGuardStatus(
      { cardId: "pp_status_1" },
      { store, now: () => T0 },
    );
    expect(result.ok).toBe(true);
    expect(result.frozen).toBe(false);
    expect(result.remainingCaps).toEqual({
      perTransactionUsd: 10,
      dailyUsd: 12.5,
      lifetimeUsd: 42.5,
    });
    expect(result.antiFraudRules).toMatchObject({
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 3,
      velocityWindowSec: 60,
      velocityWindowCount: 2,
      velocityWindowRemainingTx: 1,
    });
    const verdicts = result.recentAuditVerdicts as Array<Record<string, unknown>>;
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({
      eventId: "evt_mcp_1",
      decision: "allow",
      merchant: "DeepSeek",
    });

    const missing = await getSpendGuardStatus(
      { cardId: "pp_missing" },
      { store, now: () => T0 },
    );
    expect(missing).toMatchObject({ ok: false, error: "virtual_card_not_found" });
  });

  it("freezes a virtual card through Vibed and persists frozen state plus audit rows", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_freeze_1", {
      cumulativeCapUsd: 50,
      singleChargeLimitUsd: 10,
      dailyCapUsd: 20,
    });
    const vibed = createMockVibed();
    const result = await freezeVirtualCard(
      { cardId: "pp_freeze_1" },
      {
        store,
        mode: "live",
        now: () => T0,
        newId: () => "freeze-id-1",
        createVibedClient: () => vibed.client,
      },
    );

    expect(result).toMatchObject({
      ok: true,
      cardId: "pp_freeze_1",
      frozen: true,
      status: "frozen",
      idempotencyKey: "mcp-freeze-freeze-id-1",
      persisted: true,
    });
    expect(vibed.freezeCard).toHaveBeenCalledWith(
      "pp_freeze_1",
      "mcp-freeze-freeze-id-1",
    );
    expect((await store.getCard("pp_freeze_1"))?.frozen).toBe(true);
    const audit = await store.listAudit({ cardId: "pp_freeze_1" });
    expect(audit[0]).toMatchObject({
      eventType: "mcp.freeze",
      decision: "freeze",
      reasons: ["MCP_EMERGENCY_FREEZE"],
    });
    expect(await store.listFreezeAudit("pp_freeze_1")).toHaveLength(1);
  });

  it("does not mark the card frozen locally when Vibed rejects the freeze", async () => {
    const store = new MemoryWebhookStore();
    await store.setRules("pp_freeze_2", {
      cumulativeCapUsd: 50,
      singleChargeLimitUsd: 10,
      dailyCapUsd: 20,
    });
    const failing = {
      createPayment: vi.fn(),
      freezeCard: vi.fn(async () => {
        throw Object.assign(new Error("Vibed virtual card is not ready"), {
          code: "card_not_ready",
          status: 409,
        });
      }),
    };
    const result = await freezeVirtualCard(
      { cardId: "pp_freeze_2" },
      { store, createVibedClient: () => failing },
    );
    expect(result).toMatchObject({
      ok: false,
      error: "vibed_freeze_failed",
      code: "card_not_ready",
      upstreamStatus: 409,
    });
    expect((await store.getCard("pp_freeze_2"))?.frozen).toBe(false);
  });
});

describe("stackcard-mcp stdio protocol surface", () => {
  it("lists the four tools with virtual-card descriptions and enforces schemas over MCP", async () => {
    const store = new MemoryWebhookStore();
    const vibed = createMockVibed();
    const server = createStackcardMcpServer({
      store,
      mode: "sandbox",
      newId: () => "protocol-id",
      createVibedClient: () => vibed.client,
    });
    const client = new Client({ name: "stackcard-mcp-test", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([
      "freeze_virtual_card",
      "get_spend_guard_status",
      "quote_cross_chain_funding",
      "request_bounded_virtual_card",
    ]);
    const serializedTools = JSON.stringify(listed.tools);
    expect(serializedTools).toMatch(/virtual card/i);
    expect(serializedTools).not.toMatch(/\b(debit|credit)\b/i);

    const rejected = await client.callTool({
      name: "request_bounded_virtual_card",
      arguments: { perTxCapUsd: 5, allowedMerchants: ["DeepSeek"] },
    });
    expect(rejected.isError).toBe(true);

    const accepted = await client.callTool({
      name: "request_bounded_virtual_card",
      arguments: VALID_REQUEST,
    });
    expect(accepted.isError).not.toBe(true);
    const acceptedPayload = JSON.parse(
      (accepted.content as Array<{ type: string; text: string }>)[0].text,
    );
    expect(acceptedPayload).toMatchObject({
      ok: true,
      cardId: "pp_bounded_card_1",
    });
    expect(JSON.stringify(acceptedPayload)).not.toContain("4242424242424242");

    const status = await client.callTool({
      name: "get_spend_guard_status",
      arguments: { cardId: "pp_bounded_card_1" },
    });
    expect(status.isError).not.toBe(true);
    const statusPayload = JSON.parse(
      (status.content as Array<{ type: string; text: string }>)[0].text,
    );
    expect(statusPayload).toMatchObject({
      ok: true,
      cardId: "pp_bounded_card_1",
    });

    await client.close();
    await server.close();
  });
});
