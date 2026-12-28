import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as cardsGET } from "@/app/api/cards/route";
import { GET as cardGET } from "@/app/api/cards/[id]/route";
import { POST as paymentPOST, GET as paymentGET } from "@/app/api/cards/payment/route";
import { POST as freezePOST } from "@/app/api/cards/[id]/freeze/route";
import { POST as unfreezePOST } from "@/app/api/cards/[id]/unfreeze/route";
import { POST as walletCodePOST } from "@/app/api/cards/[id]/wallet-code/route";
import { GET as codesGET } from "@/app/api/cards/[id]/codes/route";
import { POST as sandboxPaymentPOST } from "@/app/api/sandbox/cards/payment/route";
import { GET as sandboxCardGET } from "@/app/api/sandbox/cards/[id]/route";
import { getRuntimeWebhookStore, resetRuntimeWebhookStore } from "@/lib/webhooks/store";
import { installFetchMock, jsonResponse } from "./helpers/http";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

const PAYMENT_FIXTURE = {
  id: "8c1e0000-0000-0000-0000-000000000001",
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
  checkout_url: "https://vibed.cards/pay/8c1e0000",
  solana_pay_url: `solana:${PAY_ADDRESS}?amount=36.1`,
  expires_at: "2026-12-29T10:00:00.000Z",
  livemode: true,
};

const CARD_FIXTURE = {
  id: "pp_card_1",
  status: "active",
  type: "standard",
  last4: "4242",
  expiry: "12/29",
  balance_usd: 50,
  frozen: false,
  wallet_method: "link",
  client_ref: "user_1",
  activation_pending: false,
  first_topup_min_usd: 10,
  created_at: "2026-12-28T10:00:00.000Z",
  // Sensitive fields that must never be forwarded by StackCard.
  number: "4111111111114242",
  cvv: "123",
  billing_address: "1 Secret Street",
  details_url: "https://vibed.cards/secret-reveal",
};

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

function jsonRequest(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function cardActionRequest(url: string, idempotencyKey: string | null = "idem_action_1") {
  const headers: Record<string, string> = {};
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  return new Request(url, { method: "POST", headers });
}

beforeEach(() => {
  resetRuntimeWebhookStore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_unit_test_key");
  vi.stubEnv("VIBED_TEST_API_KEY", "vbd_test_unit_test_key");
  vi.stubEnv("VIBED_API_KEY", "");
});

describe("POST /api/cards/payment", () => {
  it("creates a Vibed customer payment with Idempotency-Key, client_ref, and Bearer auth", async () => {
    const { calls } = installFetchMock(() => jsonResponse(PAYMENT_FIXTURE));

    const response = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        { amount_usd: 25, card_type: "online", client_ref: "user_1", email: "a@example.com" },
        { "Idempotency-Key": "idem-payment-1" },
      ),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/payments");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("idem-payment-1");
    expect(calls[0]?.body).toEqual({
      type: "card",
      amount_usd: 25,
      card_type: "online",
      client_ref: "user_1",
      email: "a@example.com",
    });
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("live");
    expect(body.client_ref).toBe("user_1");
    expect(body.settlement).toBe("solana_direct");
    expect(body.payment.id).toBe(PAYMENT_FIXTURE.id);
    expect(body.payment.pay_address).toBe(PAY_ADDRESS);
    expect(body.payment.pay_amount).toBe(36.1);
    expect(body.payment.checkout_url).toBe(PAYMENT_FIXTURE.checkout_url);
    expect(JSON.stringify(body)).not.toContain("vbd_live_unit_test_key");
  });

  it("requires Idempotency-Key, client_ref, and an E.164 phone for standard virtual cards", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(PAYMENT_FIXTURE));

    const noIdem = await paymentPOST(
      jsonRequest("http://localhost/api/cards/payment", {
        amount_usd: 25,
        client_ref: "user_1",
      }),
    );
    expect(noIdem.status).toBe(400);
    expect((await noIdem.json()).error).toBe("idempotency_key_required");

    const noRef = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        { amount_usd: 25 },
        { "Idempotency-Key": "idem-2" },
      ),
    );
    expect(noRef.status).toBe(400);
    expect((await noRef.json()).error).toBe("client_ref_required");

    const noPhone = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        { amount_usd: 15, card_type: "standard", client_ref: "user_1" },
        { "Idempotency-Key": "idem-3" },
      ),
    );
    expect(noPhone.status).toBe(400);
    expect((await noPhone.json()).error).toBe("phone_required");

    const badPhone = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        { amount_usd: 15, card_type: "standard", client_ref: "user_1", phone: "555-1234" },
        { "Idempotency-Key": "idem-4" },
      ),
    );
    expect(badPhone.status).toBe(400);
    expect((await badPhone.json()).error).toBe("invalid_phone");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards phone for standard virtual cards and reports relay settlement when requested", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({ ...PAYMENT_FIXTURE, card_type: "standard" }),
    );
    const response = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        {
          amount_usd: 20,
          card_type: "standard",
          client_ref: "user_1",
          phone: "+14155550123",
          source_chain: "base",
        },
        { "Idempotency-Key": "idem-5" },
      ),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.body).toMatchObject({
      type: "card",
      amount_usd: 20,
      card_type: "standard",
      client_ref: "user_1",
      phone: "+14155550123",
    });
    expect(body.settlement).toBe("relay_exact_output_deposit");
  });

  it("uses the sandbox vbd_test_ key on /api/sandbox/cards/payment", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({ ...PAYMENT_FIXTURE, livemode: false }),
    );
    const response = await sandboxPaymentPOST(
      jsonRequest(
        "http://localhost/api/sandbox/cards/payment",
        { amount_usd: 10, card_type: "online", client_ref: "sandbox_user" },
        { "Idempotency-Key": "idem-sandbox-1" },
      ),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_test_unit_test_key");
    expect(body.mode).toBe("sandbox");
  });

  it.each([
    [401, "UNAUTHORIZED", {}, 502, "vibed_auth_failed"],
    [402, "INSUFFICIENT_BALANCE", {}, 402, "vibed_insufficient_balance"],
    [409, "CARD_NOT_READY", {}, 409, "virtual_card_not_ready"],
    [502, "ISSUE_FAILED", {}, 502, "vibed_upstream_failed"],
    [503, "PROVIDER_BUSY", { "Retry-After": "9" }, 503, "vibed_provider_busy"],
    [503, "UNAVAILABLE", {}, 503, "vibed_provider_busy"],
    [400, "BAD_AMOUNT", {}, 400, "vibed_bad_request"],
  ])(
    "maps Vibed errors onto clean StackCard HTTP errors",
    async (upstreamStatus, upstreamCode, headers, expectedStatus, expectedError) => {
      installFetchMock(() =>
        jsonResponse(
          { error: { code: upstreamCode, message: "upstream message" } },
          { status: upstreamStatus, headers },
        ),
      );
      const response = await paymentPOST(
        jsonRequest(
          "http://localhost/api/cards/payment",
          { amount_usd: 25, card_type: "online", client_ref: "user_1" },
          { "Idempotency-Key": "idem-error" },
        ),
      );
      const body = await response.json();
      expect(response.status).toBe(expectedStatus);
      expect(body.error).toBe(expectedError);
      expect(body.upstreamCode).toBe(upstreamCode);
      expect(JSON.stringify(body)).not.toContain("vbd_live_unit_test_key");
      const retryAfter = (headers as Record<string, string>)["Retry-After"];
      if (retryAfter) {
        expect(response.headers.get("retry-after")).toBe(retryAfter);
        expect(body.retryAfterSeconds).toBe(Number(retryAfter));
      }
    },
  );

  it("returns 503 vibed_unconfigured without network when the live key is missing", async () => {
    vi.stubEnv("VIBED_LIVE_API_KEY", "");
    const { fetchMock } = installFetchMock(() => jsonResponse(PAYMENT_FIXTURE));
    const response = await paymentPOST(
      jsonRequest(
        "http://localhost/api/cards/payment",
        { amount_usd: 25, card_type: "online", client_ref: "user_1" },
        { "Idempotency-Key": "idem-missing-env" },
      ),
    );
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error).toBe("vibed_unconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/cards/payment", () => {
  it("polls Vibed payment status and returns the completed card_id", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({
        ...PAYMENT_FIXTURE,
        status: "completed",
        card_id: "pp_card_1",
        received_usdc: 36.1,
      }),
    );
    const response = await paymentGET(
      new Request(`http://localhost/api/cards/payment?id=${encodeURIComponent(PAYMENT_FIXTURE.id)}`),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe(
      `https://vibed.cards/api/v1/payments/${encodeURIComponent(PAYMENT_FIXTURE.id)}`,
    );
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(body.payment.status).toBe("completed");
    expect(body.payment.card_id).toBe("pp_card_1");
    expect(body.payment.received_usdc).toBe(36.1);
  });

  it("requires an id query parameter", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(PAYMENT_FIXTURE));
    const response = await paymentGET(new Request("http://localhost/api/cards/payment"));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("payment_id_required");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/cards/[id] and list", () => {
  it("returns a sanitized virtual card without PAN/CVV and never requests reveal", async () => {
    const { calls } = installFetchMock(() => jsonResponse(CARD_FIXTURE));
    const response = await cardGET(
      new Request("http://localhost/api/cards/pp_card_1"),
      params("pp_card_1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(body.ok).toBe(true);
    expect(body.card.id).toBe("pp_card_1");
    expect(body.card.last4).toBe("4242");
    expect(body.card.balance_usd).toBe(50);
    expect(body.card.activation_pending).toBe(false);
    expect(body.activation_label).toBeNull();
    const text = JSON.stringify(body);
    expect(text).not.toContain("4111111111114242");
    expect(text).not.toContain("123");
    expect(text).not.toContain("Secret Street");
    expect(text).not.toContain("secret-reveal");
  });

  it("reports activation_pending with the 'Switching on…' label", async () => {
    installFetchMock(() =>
      jsonResponse({
        ...CARD_FIXTURE,
        activation_pending: true,
        last4: null,
        expiry: null,
        balance_usd: null,
      }),
    );
    const response = await cardGET(
      new Request("http://localhost/api/cards/pp_card_1"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.card.activation_pending).toBe(true);
    expect(body.activation_label).toBe("Switching on…");
  });

  it("uses the sandbox vbd_test_ key on /api/sandbox/cards/[id]", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({ ...CARD_FIXTURE, livemode: false }),
    );
    const response = await sandboxCardGET(
      new Request("http://localhost/api/sandbox/cards/pp_card_1"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_test_unit_test_key");
    expect(body.mode).toBe("sandbox");
  });

  it("maps Vibed 503 PROVIDER_BUSY with Retry-After", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "PROVIDER_BUSY", message: "busy" } },
        { status: 503, headers: { "Retry-After": "30" } },
      ),
    );
    const response = await cardGET(
      new Request("http://localhost/api/cards/pp_card_1"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error).toBe("vibed_provider_busy");
    expect(body.retryAfterSeconds).toBe(30);
    expect(response.headers.get("retry-after")).toBe("30");
  });

  it("lists and sanitizes virtual cards filtered by client_ref", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({ data: [CARD_FIXTURE, { ...CARD_FIXTURE, id: "pp_card_2" }] }),
    );
    const response = await cardsGET(
      new Request("http://localhost/api/cards?client_ref=user_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards?client_ref=user_1");
    expect(body.cards).toHaveLength(2);
    expect(body.cards[0].id).toBe("pp_card_1");
    expect(JSON.stringify(body)).not.toContain("4111111111114242");
  });
});

describe("freeze / unfreeze routes", () => {
  it("requires Idempotency-Key and forwards freeze with Bearer auth, updating local state", async () => {
    getRuntimeWebhookStore().seedCard({
      cardId: "pp_card_1",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 100, singleChargeLimitUsd: 25 },
    });
    const missing = await freezePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/freeze", null),
      params("pp_card_1"),
    );
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("idempotency_key_required");

    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_card_1", status: "frozen" }),
    );
    const response = await freezePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/freeze", "freeze-key-1"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1/freeze");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("freeze-key-1");
    expect(body.frozen).toBe(true);
    expect(body.status).toBe("frozen");
    expect((await getRuntimeWebhookStore().getCard("pp_card_1"))?.frozen).toBe(true);
  });

  it("unfreezes the virtual card and clears local frozen state", async () => {
    getRuntimeWebhookStore().seedCard({
      cardId: "pp_card_1",
      cumulativeSpendUsd: 12,
      frozen: true,
      rules: { cumulativeCapUsd: 100, singleChargeLimitUsd: 25 },
    });
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_card_1", status: "active" }),
    );
    const response = await unfreezePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/unfreeze", "unfreeze-key-1"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1/unfreeze");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("unfreeze-key-1");
    expect(body.frozen).toBe(false);
    expect(body.status).toBe("active");
    expect((await getRuntimeWebhookStore().getCard("pp_card_1"))?.frozen).toBe(false);
  });

  it("maps freeze 409 CARD_NOT_READY onto 409", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "CARD_NOT_READY", message: "not ready" } },
        { status: 409 },
      ),
    );
    const response = await freezePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/freeze", "freeze-key-2"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error).toBe("virtual_card_not_ready");
  });
});

describe("GET /api/cards/[id]/codes", () => {
  it("returns sanitized verification codes with no-store headers", async () => {
    const { calls } = installFetchMock(() =>
      jsonResponse({
        codes: [
          { code: "482913", kind: "payment_3ds", received_at: "2026-12-28T10:00:00.000Z" },
          { broken: true },
        ],
        wallet_code_status: "none",
      }),
    );
    const response = await codesGET(
      new Request("http://localhost/api/cards/pp_card_1/codes"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1/codes");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(body.codes).toEqual([
      { code: "482913", kind: "payment_3ds", received_at: "2026-12-28T10:00:00.000Z" },
    ]);
    expect(body.wallet_code_status).toBe("none");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("POST /api/cards/[id]/wallet-code", () => {
  it("returns a fresh wallet link with QR on desktop and never persists the link", async () => {
    getRuntimeWebhookStore().seedCard({
      cardId: "pp_card_1",
      cumulativeSpendUsd: 0,
      frozen: false,
      rules: { cumulativeCapUsd: 100, singleChargeLimitUsd: 25 },
    });
    const walletLink = "https://wallet.vibed.example/add/one-time-secret-token";
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_card_1", status: "link", wallet_link: walletLink }),
    );

    const response = await walletCodePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/wallet-code", "wallet-key-1"),
      params("pp_card_1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_card_1/wallet-code");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("wallet-key-1");
    expect(body.status).toBe("link");
    expect(body.wallet_link).toBe(walletLink);
    expect(body.wallet_qr_data_url).toMatch(/^data:image\/png;base64,/);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");

    const store = getRuntimeWebhookStore();
    expect(JSON.stringify(await store.listCards())).not.toContain(walletLink);
    expect(JSON.stringify(await store.listAudit())).not.toContain(walletLink);
  });

  it("returns manual status when the virtual card cannot be added by link", async () => {
    installFetchMock(() => jsonResponse({ id: "pp_card_1", status: "manual" }));
    const response = await walletCodePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/wallet-code", "wallet-key-2"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.status).toBe("manual");
    expect(body.wallet_link).toBeNull();
    expect(body.wallet_qr_data_url).toBeNull();
    expect(body.note).toMatch(/virtual card/i);
  });

  it("maps 409 CARD_NOT_ACTIVE to a 'switching on' virtual card message", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "CARD_NOT_ACTIVE", message: "card not active" } },
        { status: 409 },
      ),
    );
    const response = await walletCodePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/wallet-code", "wallet-key-3"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error).toBe("virtual_card_switching_on");
    expect(body.message).toMatch(/virtual card/i);
    expect(body.message).toMatch(/switching on/i);
  });

  it("maps 409 WALLET_NOT_SUPPORTED for online virtual cards", async () => {
    installFetchMock(() =>
      jsonResponse(
        { error: { code: "WALLET_NOT_SUPPORTED", message: "wallet not supported" } },
        { status: 409 },
      ),
    );
    const response = await walletCodePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/wallet-code", "wallet-key-4"),
      params("pp_card_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error).toBe("wallet_not_supported");
    expect(body.message).toMatch(/online virtual cards/i);
  });

  it("requires Idempotency-Key", async () => {
    const { fetchMock } = installFetchMock(() =>
      jsonResponse({ id: "pp_card_1", status: "manual" }),
    );
    const response = await walletCodePOST(
      cardActionRequest("http://localhost/api/cards/pp_card_1/wallet-code", null),
      params("pp_card_1"),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("idempotency_key_required");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
