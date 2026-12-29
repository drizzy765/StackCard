import { describe, expect, it, vi } from "vitest";
import {
  VibedClient,
  resolveVibedModeFromPath,
  selectVibedApiKey,
} from "@/lib/vibed/client";

describe("Vibed client dual-mode keys and Idempotency-Key", () => {
  it("selects vbd_test_ for sandbox and vbd_live_ for live", () => {
    const env = {
      VIBED_TEST_API_KEY: "vbd_test_abc",
      VIBED_LIVE_API_KEY: "vbd_live_xyz",
    };
    expect(selectVibedApiKey("sandbox", env)).toBe("vbd_test_abc");
    expect(selectVibedApiKey("live", env)).toBe("vbd_live_xyz");
  });

  it("rejects a live key on sandbox routes and a test key on live routes", () => {
    expect(() =>
      selectVibedApiKey("sandbox", {
        VIBED_TEST_API_KEY: "vbd_live_oops",
        VIBED_LIVE_API_KEY: "vbd_live_xyz",
      }),
    ).toThrow(/vbd_test_/);
    expect(() =>
      selectVibedApiKey("live", {
        VIBED_TEST_API_KEY: "vbd_test_abc",
        VIBED_LIVE_API_KEY: "vbd_test_oops",
      }),
    ).toThrow(/vbd_live_/);
  });

  it("isolates /sandbox paths onto the test key", () => {
    expect(resolveVibedModeFromPath("/sandbox")).toBe("sandbox");
    expect(resolveVibedModeFromPath("/api/sandbox/demo")).toBe("sandbox");
    expect(resolveVibedModeFromPath("/api/payments")).toBe("live");
    expect(resolveVibedModeFromPath("/")).toBe("live");
  });

  it("refuses POST requests that omit Idempotency-Key", async () => {
    const fetchImpl = vi.fn();
    const client = new VibedClient({
      mode: "sandbox",
      apiKey: "vbd_test_abc",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.post("/payments", { amount_usd: 5 }, "")).rejects.toThrow(
      /Idempotency-Key/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends Authorization and Idempotency-Key on POST", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(JSON.stringify({ id: "pay_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const client = new VibedClient({
      mode: "sandbox",
      apiKey: "vbd_test_abc",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await client.createPayment(
      { type: "card", amount_usd: 5, card_type: "online" },
      "pay-user-1",
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer vbd_test_abc");
    expect(headers.get("Idempotency-Key")).toBe("pay-user-1");
  });

  it("calls Vibed sandbox pay and activate endpoints with Idempotency-Key", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(JSON.stringify({ id: "card_test_1", status: "active" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const client = new VibedClient({
      mode: "sandbox",
      apiKey: "vbd_test_abc",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.paySandboxPayment("pay_test_1", "sandbox-pay-pay_test_1");
    await client.activateSandboxCard("card_test_1", "sandbox-activate-card_test_1");

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [payUrl, payInit] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(payUrl).toBe("https://vibed.cards/api/v1/sandbox/payments/pay_test_1/pay");
    expect(payInit.method).toBe("POST");
    expect(new Headers(payInit.headers).get("Idempotency-Key")).toBe(
      "sandbox-pay-pay_test_1",
    );
    expect(payInit.body).toBe("{}");

    const [activateUrl, activateInit] = fetchImpl.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(activateUrl).toBe(
      "https://vibed.cards/api/v1/sandbox/cards/card_test_1/activate",
    );
    expect(activateInit.method).toBe("POST");
    expect(new Headers(activateInit.headers).get("Idempotency-Key")).toBe(
      "sandbox-activate-card_test_1",
    );
  });

  it("refuses sandbox pay and activate calls in live mode", async () => {
    const fetchImpl = vi.fn();
    const client = new VibedClient({
      mode: "live",
      apiKey: "vbd_live_xyz",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.paySandboxPayment("pay_1", "idem-1")).rejects.toThrow(
      /vbd_test_/,
    );
    await expect(client.activateSandboxCard("card_1", "idem-2")).rejects.toThrow(
      /vbd_test_/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
