import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as quotePOST } from "@/app/api/quote/route";
import {
  SOLANA_CHAIN_ID,
  SOLANA_USDC_MINT,
  SOURCE_CHAINS,
  RelayClient,
} from "@/lib/relay/client";
import { installFetchMock, jsonResponse } from "./helpers/http";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const EVM_REFUND = "0x1111111111111111111111111111111111111111";
const EVM_ZERO = "0x0000000000000000000000000000000000000000";
const TRON_REFUND = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
const TRON_ZERO = "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb";

const RELAY_QUOTE_FIXTURE = {
  requestId: "0xrelay_req_1",
  steps: [
    {
      id: "deposit",
      action: "Deposit funds",
      description: "Send USDC on Base",
      kind: "transaction",
      status: "incomplete",
      depositAddress: { address: "0xdeposit0000000000000000000000000000000001", type: "strict" },
    },
  ],
  fees: {
    execution: { usd: "-0.02", amount: "20000", amountFormatted: "0.02" },
    swap: { usd: "-0.05", amount: "50000", amountFormatted: "0.05" },
    platform: { usd: "0", amount: "0", amountFormatted: "0" },
    currency: { chainId: 8453, symbol: "USDC", decimals: 6 },
  },
  details: {
    operation: "bridge",
    currencyIn: {
      currency: { chainId: 8453, symbol: "USDC", decimals: 6, address: SOURCE_CHAINS.base.currencyAddress },
      amount: "15430000",
      amountFormatted: "15.43",
      amountUsd: "15.43",
    },
    currencyOut: {
      currency: { chainId: SOLANA_CHAIN_ID, symbol: "USDC", decimals: 6, address: SOLANA_USDC_MINT },
      amount: "15340000",
      amountFormatted: "15.34",
      amountUsd: "15.34",
    },
    totalImpact: { usd: "-0.07", percent: "-0.45" },
    swapImpact: { usd: "0", percent: "0" },
    rate: "0.994814",
    timeEstimate: 12,
  },
  warnings: [],
};

function quoteRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("RELAY_API_KEY", "relay-unit-test-key");
  vi.stubEnv("RELAY_QUOTE_PATH", "/quote/v3");
});

describe("POST /api/quote", () => {
  it("calls Relay /quote/v3 with x-api-key and returns deposit address, fees, ETA, and exact receive amount", async () => {
    const { calls } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://api.relay.link/quote/v3");
    expect(call.method).toBe("POST");
    expect(call.headers.get("x-api-key")).toBe("relay-unit-test-key");
    expect(call.headers.get("authorization")).toBeNull();
    expect(call.body).toMatchObject({
      originChainId: 8453,
      originCurrency: SOURCE_CHAINS.base.currencyAddress,
      destinationChainId: SOLANA_CHAIN_ID,
      destinationCurrency: SOLANA_USDC_MINT,
      amount: "15340000",
      tradeType: "EXACT_OUTPUT",
      useDepositAddress: true,
      strict: true,
      recipient: PAY_ADDRESS,
      refundTo: EVM_REFUND,
      user: EVM_REFUND,
    });

    expect(body.ok).toBe(true);
    expect(body.quote.requestId).toBe("0xrelay_req_1");
    expect(body.quote.depositAddress).toBe("0xdeposit0000000000000000000000000000000001");
    expect(body.quote.depositAddressType).toBe("strict");
    expect(body.quote.etaSeconds).toBe(12);
    expect(body.quote.fees.totalUsd).toBe(0.07);
    expect(body.quote.fees.breakdown.execution.usd).toBe(-0.02);
    expect(body.quote.destination.exactReceive.formatted).toBe("15.34");
    expect(body.quote.destination.exactReceive.baseUnits).toBe("15340000");
    expect(body.quote.source.amount.formatted).toBe("15.43");
    expect(body.quote.source.token.symbol).toBe("USDC");
    expect(body.quote.totalImpact).toEqual({ usd: "-0.07", percent: "-0.45" });
  });

  it("requires an explicit refundTo address for every chain before calling Relay", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    for (const sourceChain of [
      "base",
      "arbitrum",
      "polygon",
      "ethereum",
      "tron",
      "bsc",
      "gnosis",
      "hyperliquid",
    ] as const) {
      const missing = await quotePOST(
        quoteRequest({ sourceChain, payAddress: PAY_ADDRESS, payAmountUsd: 15.34 }),
      );
      expect(missing.status).toBe(400);
      const missingBody = await missing.json();
      expect(missingBody.error).toBe("refund_to_required");
      expect(missingBody.message).toMatch(/refund address/i);

      const blank = await quotePOST(
        quoteRequest({
          sourceChain,
          payAddress: PAY_ADDRESS,
          payAmountUsd: 15.34,
          refundTo: "   ",
        }),
      );
      expect(blank.status).toBe(400);
      expect((await blank.json()).error).toBe("refund_to_required");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects zero, malformed, or cross-chain refundTo addresses for every chain type", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    const cases = [
      { sourceChain: "base", refundTo: EVM_ZERO, pattern: /valid non-zero Base/i },
      { sourceChain: "base", refundTo: "0x1234", pattern: /valid non-zero Base/i },
      { sourceChain: "arbitrum", refundTo: TRON_REFUND, pattern: /valid non-zero Arbitrum/i },
      { sourceChain: "tron", refundTo: TRON_ZERO, pattern: /valid non-zero TRON/i },
      { sourceChain: "tron", refundTo: EVM_REFUND, pattern: /valid non-zero TRON/i },
      { sourceChain: "tron", refundTo: "T123", pattern: /valid non-zero TRON/i },
    ] as const;

    for (const testCase of cases) {
      const response = await quotePOST(
        quoteRequest({
          sourceChain: testCase.sourceChain,
          payAddress: PAY_ADDRESS,
          payAmountUsd: 15.34,
          refundTo: testCase.refundTo,
        }),
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error).toBe("invalid_refund_to");
      expect(body.message).toMatch(testCase.pattern);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a valid non-zero TRON refundTo address to Relay", async () => {
    const { calls } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));
    const ok = await quotePOST(
      quoteRequest({
        sourceChain: "tron",
        token: "USDT",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: TRON_REFUND,
      }),
    );
    expect(ok.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({
      originChainId: 728126428,
      originCurrency: SOURCE_CHAINS.tron.currencyAddress,
      refundTo: TRON_REFUND,
      user: TRON_REFUND,
      tradeType: "EXACT_OUTPUT",
      amount: "15340000",
    });
  });

  it("rejects zero or malformed explicit user addresses", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
        user: EVM_ZERO,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_user");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects unsupported origin tokens and origin currency mismatches", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    const wrongToken = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        token: "USDT",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    expect(wrongToken.status).toBe(400);
    expect((await wrongToken.json()).error).toBe("unsupported_origin_token");

    const wrongCurrency = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        originCurrency: "0x55d398326f99059ff775485246999027b3197955",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    expect(wrongCurrency.status).toBe(400);
    expect((await wrongCurrency.json()).error).toBe("unsupported_origin_token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects Solana direct, unsupported chains, and invalid amounts before calling Relay", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    const solana = await quotePOST(
      quoteRequest({ sourceChain: "solana", payAddress: PAY_ADDRESS, payAmountUsd: 15.34 }),
    );
    expect(solana.status).toBe(400);
    expect((await solana.json()).error).toBe("solana_direct");

    const ton = await quotePOST(
      quoteRequest({ sourceChain: "ton", payAddress: PAY_ADDRESS, payAmountUsd: 15.34 }),
    );
    expect(ton.status).toBe(400);
    expect((await ton.json()).error).toBe("unsupported_source_chain");

    const badAmount = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 0,
        refundTo: EVM_REFUND,
      }),
    );
    expect(badAmount.status).toBe(400);
    expect((await badAmount.json()).error).toBe("invalid_amount");

    const noRecipient = await quotePOST(
      quoteRequest({ sourceChain: "base", payAmountUsd: 15.34, refundTo: EVM_REFUND }),
    );
    expect(noRecipient.status).toBe(400);
    expect((await noRecipient.json()).error).toBe("pay_address_required");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps Relay 401 to 502 relay_auth_failed without leaking the API key", async () => {
    installFetchMock(() =>
      jsonResponse(
        { message: "Invalid API key", errorCode: "UNAUTHORIZED", requestId: "req_unauth" },
        { status: 401 },
      ),
    );

    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.error).toBe("relay_auth_failed");
    expect(body.upstreamCode).toBe("UNAUTHORIZED");
    expect(JSON.stringify(body)).not.toContain("relay-unit-test-key");
  });

  it("maps Relay 503 with Retry-After onto 503 relay_unavailable", async () => {
    installFetchMock(() =>
      jsonResponse(
        { message: "Rate limited", errorCode: "UNAVAILABLE" },
        { status: 503, headers: { "Retry-After": "7" } },
      ),
    );

    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error).toBe("relay_unavailable");
    expect(body.retryAfterSeconds).toBe(7);
    expect(response.headers.get("retry-after")).toBe("7");
  });

  it("maps Relay 400 errors onto 400 relay_bad_request", async () => {
    installFetchMock(() =>
      jsonResponse(
        { message: "Amount is too high", errorCode: "AMOUNT_TOO_HIGH" },
        { status: 400 },
      ),
    );
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 99_999,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toBe("relay_bad_request");
    expect(body.upstreamCode).toBe("AMOUNT_TOO_HIGH");
    expect(body.message).toMatch(/quote limit/i);
  });

  it("maps the strict deposit address Relay error to a plain, actionable message", async () => {
    installFetchMock(() =>
      jsonResponse(
        {
          message: "EXACT_OUTPUT is only supported for strict deposit addresses",
          errorCode: "BAD_REQUEST",
        },
        { status: 400 },
      ),
    );
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "ethereum",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 36.1,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toBe("relay_strict_deposit_required");
    expect(body.message).toMatch(/another refund address/i);
    expect(body.message).toMatch(/another chain/i);
    expect(body.message).toMatch(/Solana USDC directly/i);
    expect(JSON.stringify(body)).not.toContain("EXACT_OUTPUT is only supported");
  });

  it("does not expose raw unknown Relay 400 messages", async () => {
    installFetchMock(() =>
      jsonResponse(
        { message: "internal upstream detail should not reach the browser", errorCode: "SOMETHING_ODD" },
        { status: 400 },
      ),
    );
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toBe("relay_bad_request");
    expect(JSON.stringify(body)).not.toContain("internal upstream detail");
    expect(body.message).toMatch(/Solana USDC directly/i);
  });

  it("rejects a non-strict deposit address from Relay", async () => {
    installFetchMock(() =>
      jsonResponse({
        ...RELAY_QUOTE_FIXTURE,
        steps: [
          {
            ...RELAY_QUOTE_FIXTURE.steps[0],
            depositAddress: {
              address: "0xdeposit0000000000000000000000000000000001",
              type: "open",
            },
          },
        ],
      }),
    );
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toBe("relay_invalid_quote");
    expect(body.message).toMatch(/strict/);
  });

  it("rejects a quote that only has step.data.to and no real deposit address", async () => {
    installFetchMock(() =>
      jsonResponse({
        ...RELAY_QUOTE_FIXTURE,
        steps: [
          {
            id: "deposit",
            status: "incomplete",
            data: { to: "0xcalldatatarget00000000000000000000000001" },
          },
        ],
      }),
    );
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toBe("relay_invalid_quote");
    expect(body.message).toMatch(/deposit address/i);
    expect(JSON.stringify(body)).not.toContain("0xcalldatatarget");
  });

  it("returns 503 relay_unconfigured without calling network when RELAY_API_KEY is missing", async () => {
    vi.stubEnv("RELAY_API_KEY", "");
    const { fetchMock } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));

    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error).toBe("relay_unconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 502 relay_invalid_quote when Relay omits a deposit address", async () => {
    installFetchMock(() => jsonResponse({ ...RELAY_QUOTE_FIXTURE, steps: [] }));
    const response = await quotePOST(
      quoteRequest({
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: 15.34,
        refundTo: EVM_REFUND,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toBe("relay_invalid_quote");
  });

  it("RelayClient enforces a valid non-zero refundTo for every chain outside the route", async () => {
    const fetchImpl = vi.fn();
    const client = new RelayClient({
      apiKey: "relay-unit-test-key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(
      client.quoteExactOutputDeposit({
        sourceChain: "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: 5,
        refundTo: "",
      }),
    ).rejects.toThrow(/refundTo is required/i);
    await expect(
      client.quoteExactOutputDeposit({
        sourceChain: "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: 5,
        refundTo: EVM_ZERO,
      }),
    ).rejects.toThrow(/valid non-zero Base/i);
    await expect(
      client.quoteExactOutputDeposit({
        sourceChain: "tron",
        recipient: PAY_ADDRESS,
        payAmountUsd: 5,
        refundTo: TRON_ZERO,
      }),
    ).rejects.toThrow(/valid non-zero TRON/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
