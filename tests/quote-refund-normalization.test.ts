import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as quotePOST } from "@/app/api/quote/route";
import { installFetchMock, jsonResponse } from "./helpers/http";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const VALID_MIXED_CASE_EVM = "0x8ba1f109551bD432803012645Ac136ddd64DBA72";

const RELAY_QUOTE_FIXTURE = {
  requestId: "relay_req_lower",
  steps: [
    {
      id: "deposit",
      action: "Deposit",
      description: "Send USDC on Base",
      kind: "transaction",
      status: "incomplete",
      depositAddress: { address: "0xdepositlower0000000000000000000000001", type: "strict" },
    },
  ],
  fees: { execution: { usd: "-0.02", amount: "1", amountFormatted: "0.02" } },
  details: {
    currencyIn: { amount: "15340000", amountFormatted: "15.34", amountUsd: "15.34" },
    currencyOut: { amount: "15340000", amountFormatted: "15.34", amountUsd: "15.34" },
    timeEstimate: 1,
  },
  warnings: [],
};

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("RELAY_API_KEY", "relay-unit-test-key");
  vi.stubEnv("RELAY_QUOTE_PATH", "/quote/v3");
});

describe("POST /api/quote refundTo normalisation", () => {
  it("lowercases EVM refundTo before calling Relay", async () => {
    const { calls } = installFetchMock(() => jsonResponse(RELAY_QUOTE_FIXTURE));
    const response = await quotePOST(
      new Request("http://localhost/api/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceChain: "base",
          payAddress: PAY_ADDRESS,
          payAmountUsd: 15.34,
          refundTo: VALID_MIXED_CASE_EVM,
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({
      refundTo: VALID_MIXED_CASE_EVM.toLowerCase(),
      user: VALID_MIXED_CASE_EVM.toLowerCase(),
    });
  });
});
