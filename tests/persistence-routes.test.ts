import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as paymentGET, POST as paymentPOST } from "@/app/api/cards/payment/route";
import { POST as quotePOST } from "@/app/api/quote/route";
import { GET as bridgeGET } from "@/app/api/bridge-status/route";
import { getRuntimeWebhookStore, resetRuntimeWebhookStore } from "@/lib/webhooks/store";
import { installFetchMock, jsonResponse } from "./helpers/http";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const DEPOSIT_ADDRESS = "0xdepositpersist00000000000000000000000001";
const REFUND = "0x1111111111111111111111111111111111111111";

const PAYMENT_FIXTURE = {
  id: "pay_persist_1",
  object: "payment",
  status: "waiting",
  purpose: "card",
  card_type: "online",
  card_id: null,
  amount_usd: 25,
  price_usd: 36.1,
  fee_usd: 0,
  pay_amount: 36.1,
  pay_currency: "USDC",
  pay_network: "solana",
  pay_address: PAY_ADDRESS,
  checkout_url: "https://vibed.cards/pay/persist",
  expires_at: "2026-12-29T10:00:00.000Z",
  livemode: true,
};

const QUOTE_FIXTURE = {
  requestId: "relay_req_persist_1",
  steps: [
    {
      id: "deposit",
      action: "Deposit",
      description: "Send USDC on Base",
      kind: "transaction",
      status: "incomplete",
      depositAddress: { address: DEPOSIT_ADDRESS, type: "strict" },
    },
  ],
  fees: { execution: { usd: "-0.02", amount: "1", amountFormatted: "0.02" } },
  details: {
    currencyIn: { amount: "36120000", amountFormatted: "36.12", amountUsd: "36.12" },
    currencyOut: { amount: "36100000", amountFormatted: "36.10", amountUsd: "36.10" },
    timeEstimate: 1,
  },
  warnings: [],
};

beforeEach(() => {
  resetRuntimeWebhookStore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_unit_test_key");
  vi.stubEnv("VIBED_TEST_API_KEY", "vbd_test_unit_test_key");
  vi.stubEnv("RELAY_API_KEY", "relay-unit-test-key");
});

describe("funding order and bridge quote persistence wiring", () => {
  it("applies amount-scaled default Spend Guard rules when /fund payment status returns a virtual card", async () => {
    installFetchMock((url) => {
      if (url.endsWith("/payments")) return jsonResponse(PAYMENT_FIXTURE);
      if (url.endsWith(`/payments/${PAYMENT_FIXTURE.id}`)) {
        return jsonResponse({ ...PAYMENT_FIXTURE, status: "completed", card_id: "pp_fund_status" });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    const created = await paymentPOST(new Request("http://localhost/api/cards/payment", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "idem-fund-status" },
      body: JSON.stringify({ amount_usd: 25, card_type: "online", client_ref: "fund_status_owner" }),
    }));
    expect(created.status).toBe(200);
    const status = await paymentGET(new Request(`http://localhost/api/cards/payment?id=${PAYMENT_FIXTURE.id}`));
    expect(status.status).toBe(200);
    expect((await getRuntimeWebhookStore().getCard("pp_fund_status"))?.rules).toMatchObject({
      singleChargeLimitUsd: 25, dailyCapUsd: 25, cumulativeCapUsd: 200,
    });
  });

  it("persists a payment intent, bridge quote, and bridge status through the runtime store", async () => {
    installFetchMock((url) => {
      if (url.endsWith("/payments")) return jsonResponse(PAYMENT_FIXTURE);
      if (url.endsWith("/quote/v3")) return jsonResponse(QUOTE_FIXTURE);
      if (url.includes("/requests/v3")) {
        return jsonResponse({
          requests: [
            {
              id: "relay_req_persist_1",
              status: "success",
              depositAddress: { address: DEPOSIT_ADDRESS, type: "strict" },
              data: { outTxs: [{ txHash: "sol_tx_persist_1" }] },
              createdAt: "2026-12-28T10:00:00.000Z",
              updatedAt: "2026-12-28T10:00:05.000Z",
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });

    const paymentResponse = await paymentPOST(
      new Request("http://localhost/api/cards/payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "idem-persist-route-1",
        },
        body: JSON.stringify({
          amount_usd: 25,
          card_type: "online",
          client_ref: "user_persist_route",
        }),
      }),
    );
    expect(paymentResponse.status).toBe(200);

    const store = getRuntimeWebhookStore();
    const intent = await store.getPaymentIntentByVibedId("pay_persist_1");
    expect(intent).toMatchObject({
      idempotencyKey: "idem-persist-route-1",
      payAddress: PAY_ADDRESS,
      status: "waiting",
      clientRef: "user_persist_route",
    });
    expect(intent?.id).toBeTruthy();

    const quoteResponse = await quotePOST(
      new Request("http://localhost/api/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceChain: "base",
          payAddress: PAY_ADDRESS,
          payAmountUsd: 36.1,
          refundTo: REFUND,
        }),
      }),
    );
    expect(quoteResponse.status).toBe(200);

    const quote = await store.getBridgeQuoteByPaymentIntentId(intent!.id);
    expect(quote).toMatchObject({
      sourceChain: "base",
      relayRequestId: "relay_req_persist_1",
      depositAddress: DEPOSIT_ADDRESS,
      status: "quoted",
      amountBaseUnits: "36100000",
    });

    const bridgeResponse = await bridgeGET(
      new Request(
        `http://localhost/api/bridge-status?depositAddress=${encodeURIComponent(DEPOSIT_ADDRESS)}`,
      ),
    );
    expect(bridgeResponse.status).toBe(200);
    const updatedQuote = await store.getBridgeQuoteByPaymentIntentId(intent!.id);
    expect(updatedQuote?.status).toBe("settled");
    expect(updatedQuote?.solanaTxSignature).toBe("sol_tx_persist_1");
  });
});
