import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as revealPOST } from "@/app/api/cards/[id]/reveal/route";
import { GET as transactionsGET } from "@/app/api/cards/[id]/transactions/route";
import { GET as sandboxTransactionsGET } from "@/app/api/sandbox/cards/[id]/transactions/route";
import { installFetchMock, jsonResponse } from "./helpers/http";

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_unit_test_key");
  vi.stubEnv("VIBED_TEST_API_KEY", "vbd_test_unit_test_key");
  vi.stubEnv("VIBED_API_KEY", "");
});

describe("POST /api/cards/[id]/reveal", () => {
  it("fetches revealed virtual card details with no-store headers and whitelists fields", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({
        id: "pp_card_1",
        status: "active",
        last4: "4242",
        expiry: "12/29",
        number: "4111111111114242",
        cvv: "123",
        billing_address: "1 Gold Street",
        details_url: "https://vibed.cards/secure/reveal",
        unexpected_secret: "must-not-forward",
      }),
    );

    const response = await revealPOST(
      new Request("http://localhost/api/cards/pp_card_1/reveal", { method: "POST" }),
      params("pp_card_1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1?reveal=true");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(body).toMatchObject({
      ok: true,
      mode: "live",
      id: "pp_card_1",
      last4: "4242",
      expiry: "12/29",
      number: "4111111111114242",
      cvv: "123",
      billing_address: "1 Gold Street",
      details_url: "https://vibed.cards/secure/reveal",
    });
    expect(body).not.toHaveProperty("unexpected_secret");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("maps 409 CARD_NOT_ACTIVE while the virtual card is switching on", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "CARD_NOT_ACTIVE", message: "virtual card not active" } },
        { status: 409 },
      ),
    );
    const response = await revealPOST(
      new Request("http://localhost/api/cards/pp_card_1/reveal", { method: "POST" }),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error).toBe("virtual_card_switching_on");
    expect(body.message).toMatch(/virtual card/i);
  });
});

describe("GET /api/cards/[id]/transactions", () => {
  it("returns sanitized virtual card activity with stale metadata", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({
        stale: true,
        as_of: "2026-12-28T10:00:00.000Z",
        data: [
          {
            id: "tx_1",
            description: "OPENAI",
            amount_usd: -20,
            status: "success",
            decline_reason: null,
            date: "2026-12-28T09:59:00.000Z",
          },
          {
            id: "tx_2",
            merchant: "CURSOR",
            amount_usd: -120,
            status: "declined",
            decline_reason: "insufficient_funds",
            date: "2026-12-28T09:58:00.000Z",
          },
          { ignored: true },
        ],
      }),
    );

    const response = await transactionsGET(
      new Request("http://localhost/api/cards/pp_card_1/transactions"),
      params("pp_card_1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1/transactions");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(body.ok).toBe(true);
    expect(body.stale).toBe(true);
    expect(body.asOf).toBe("2026-12-28T10:00:00.000Z");
    expect(body.transactions).toHaveLength(3);
    expect(body.transactions[0]).toEqual({
      id: "tx_1",
      description: "OPENAI",
      amountUsd: -20,
      status: "success",
      declineReason: null,
      date: "2026-12-28T09:59:00.000Z",
    });
    expect(body.transactions[1].description).toBe("CURSOR");
    expect(body.transactions[1].declineReason).toBe("insufficient_funds");
    expect(body.transactions[2]).toMatchObject({
      description: "Virtual card transaction",
      status: "unknown",
      amountUsd: 0,
    });
  });

  it("uses the sandbox test key on /api/sandbox/cards/[id]/transactions", async () => {
    const { calls } = installFetchMock(() => jsonResponse({ data: [] }));
    const response = await sandboxTransactionsGET(
      new Request("http://localhost/api/sandbox/cards/pp_card_1/transactions"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_test_unit_test_key");
    expect(body.mode).toBe("sandbox");
  });

  it("maps PROVIDER_BUSY with Retry-After", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "PROVIDER_BUSY", message: "busy" } },
        { status: 503, headers: { "Retry-After": "12" } },
      ),
    );
    const response = await transactionsGET(
      new Request("http://localhost/api/cards/pp_card_1/transactions"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error).toBe("vibed_provider_busy");
    expect(body.retryAfterSeconds).toBe(12);
  });
});
