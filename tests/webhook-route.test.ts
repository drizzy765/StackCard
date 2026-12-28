import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webhookPOST } from "@/app/api/webhooks/vibed/route";
import {
  getRuntimeWebhookStore,
  resetRuntimeWebhookStore,
  type MemoryWebhookStore,
} from "@/lib/webhooks/store";
import { hmacHex } from "./helpers/sign";
import { installFetchMock, jsonResponse, textResponse } from "./helpers/http";

const SECRET = "whsec_route_test_secret";

function signed(event: object, secret = SECRET) {
  const rawBody = JSON.stringify(event);
  return { rawBody, signature: hmacHex(rawBody, secret) };
}

function webhookRequest(
  rawBody: string,
  signature: string | null,
  headers: Record<string, string> = {},
) {
  const nextHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...headers,
  };
  if (signature !== null) {
    nextHeaders["X-Vibed-Signature"] = signature;
  }
  return new Request("http://localhost/api/webhooks/vibed", {
    method: "POST",
    headers: nextHeaders,
    body: rawBody,
  });
}

function transactionEvent(
  id: string,
  data: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    type: "card.transaction",
    created_at: "2026-12-28T10:00:00.000Z",
    livemode: true,
    data: {
      card_id: "pp_guard_1",
      amount_usd: -120,
      merchant: "CURSOR",
      category: "software",
      status: "success",
      ...data,
    },
    ...extra,
  };
}

async function seedRules(overrides: Record<string, unknown> = {}) {
  await getRuntimeWebhookStore().setRules("pp_guard_1", {
    cumulativeCapUsd: 25,
    singleChargeLimitUsd: 21,
    dailyCapUsd: 50,
    merchantAllowlist: [],
    merchantBlocklist: [],
    categoryAllowlist: [],
    categoryBlocklist: [],
    ...overrides,
  });
}

beforeEach(() => {
  resetRuntimeWebhookStore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("VIBED_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_unit_test_key");
  vi.stubEnv("VIBED_TEST_API_KEY", "vbd_test_unit_test_key");
  vi.stubEnv("VIBED_API_KEY", "");
});

describe("POST /api/webhooks/vibed", () => {
  it("rejects a tampered webhook with 401 and logs the HMAC rejection", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse({ id: "pp_guard_1" }));
    const event = transactionEvent("evt_tamper_route", { amount_usd: -5 });
    const { rawBody, signature } = signed(event);

    const response = await webhookPOST(
      webhookRequest(rawBody.replace("CURSOR", "EVIL"), signature),
    );
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ ok: false, error: "invalid_signature" });
    expect(fetchMock).not.toHaveBeenCalled();
    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]).toMatchObject({
      decision: "rejected",
      signatureValid: false,
      reasons: ["invalid_signature"],
      httpStatus: 401,
    });
    expect(audit[0]?.hmacVerifyMs).toBeGreaterThanOrEqual(0);
  });

  it("auto-freezes a runaway charge through Vibed with an idempotent freeze key and audit latency", async () => {
    await seedRules();
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_runaway_route_1", { amount_usd: -120 }),
    );

    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.frozen).toBe(true);
    expect(body.eventId).toBe("evt_runaway_route_1");
    expect(body.guard.action).toBe("freeze");
    expect(body.guard.reasons).toEqual(
      expect.arrayContaining(["PER_TX_CAP_EXCEEDED", "LIFETIME_CAP_EXCEEDED"]),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/cards/pp_guard_1/freeze");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_live_unit_test_key");
    expect(calls[0]?.headers.get("idempotency-key")).toBe(
      "freeze-evt_runaway_route_1",
    );

    const store = getRuntimeWebhookStore() as MemoryWebhookStore;
    const card = await store.getCard("pp_guard_1");
    expect(card?.frozen).toBe(true);
    expect(card?.cumulativeSpendUsd).toBe(120);
    expect(store.auditLog).toHaveLength(1);
    expect(store.auditLog[0]?.reason).toContain("PER_TX_CAP_EXCEEDED");
    expect(store.auditLog[0]?.eventId).toBe("evt_runaway_route_1");

    const audit = await store.listAudit({ cardId: "pp_guard_1" });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      eventId: "evt_runaway_route_1",
      eventType: "card.transaction",
      cardId: "pp_guard_1",
      livemode: true,
      signatureValid: true,
      decision: "freeze",
      chargeUsd: 120,
      merchant: "CURSOR",
      category: "software",
      httpStatus: 200,
    });
    expect(audit[0]?.hmacVerifyMs).toBeGreaterThanOrEqual(0);
    expect(audit[0]?.guardDecisionMs).toBeGreaterThanOrEqual(0);
  });

  it("deduplicates replayed event ids without freezing twice", async () => {
    await seedRules();
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_replay_route_1", { amount_usd: -120 }),
    );

    const first = await webhookPOST(webhookRequest(rawBody, signature));
    const second = await webhookPOST(webhookRequest(rawBody, signature));
    const secondBody = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(secondBody.duplicate).toBe(true);
    expect(secondBody.frozen).toBeUndefined();
    expect(calls).toHaveLength(1);
    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit).toHaveLength(2);
    expect(audit[0]?.decision).toBe("duplicate");
    expect(audit[1]?.decision).toBe("freeze");
  });

  it("returns 502 when the freeze call fails, releases the event, and succeeds on Vibed's retry", async () => {
    await seedRules();
    let attempt = 0;
    const { calls } = installFetchMock((_url, init) => {
      attempt += 1;
      if (attempt === 1) {
        return textResponse("upstream down", 500);
      }
      return jsonResponse({ id: "pp_guard_1", status: "frozen" }, { status: 200 });
    });
    const { rawBody, signature } = signed(
      transactionEvent("evt_retry_route_1", { amount_usd: -120 }),
    );

    const failed = await webhookPOST(webhookRequest(rawBody, signature));
    const failedBody = await failed.json();
    expect(failed.status).toBe(502);
    expect(failedBody.ok).toBe(false);
    expect(failedBody.error).toBe("freeze_failed");
    expect(failedBody.eventId).toBe("evt_retry_route_1");

    const store = getRuntimeWebhookStore() as MemoryWebhookStore;
    expect(await store.hasProcessed("evt_retry_route_1")).toBe(false);
    expect(store.processedCount).toBe(0);
    expect((await store.getCard("pp_guard_1"))?.frozen).toBe(false);
    expect((await store.getCard("pp_guard_1"))?.cumulativeSpendUsd).toBe(0);
    expect(store.auditLog).toHaveLength(0);
    const failedAudit = await store.listAudit();
    expect(failedAudit[0]).toMatchObject({
      decision: "error",
      httpStatus: 502,
      reasons: expect.arrayContaining(["freeze_failed"]),
    });

    const retried = await webhookPOST(webhookRequest(rawBody, signature));
    const retriedBody = await retried.json();
    expect(retried.status).toBe(200);
    expect(retriedBody.frozen).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.headers.get("idempotency-key") === "freeze-evt_retry_route_1")).toBe(true);
    expect((await store.getCard("pp_guard_1"))?.frozen).toBe(true);
    expect((await store.getCard("pp_guard_1"))?.cumulativeSpendUsd).toBe(120);
    expect(store.auditLog).toHaveLength(1);
    expect(await store.hasProcessed("evt_retry_route_1")).toBe(true);
  });

  it("uses the sandbox vbd_test_ key for livemode=false webhooks", async () => {
    await seedRules();
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_sandbox_route_1", { amount_usd: -120 }, { livemode: false }),
    );

    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(true);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer vbd_test_unit_test_key");
  });

  it("freezes when a daily cap is breached", async () => {
    getRuntimeWebhookStore().seedCard({
      cardId: "pp_guard_1",
      cumulativeSpendUsd: 20,
      dailySpendUsd: 20,
      frozen: false,
      rules: {
        cumulativeCapUsd: 1000,
        singleChargeLimitUsd: 100,
        dailyCapUsd: 30,
      },
    });
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_daily_cap_route_1", { amount_usd: -15, merchant: "OPENAI" }),
    );

    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(true);
    expect(body.guard.reasons).toEqual(["DAILY_CAP_EXCEEDED"]);
    expect(calls).toHaveLength(1);
  });

  it("freezes on merchant and category blocklists", async () => {
    await seedRules({
      merchantBlocklist: ["STAKE"],
      categoryBlocklist: ["gambling"],
    });
    const { calls } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_blocklist_route_1", {
        amount_usd: -5,
        merchant: "Stake.com",
        category: "Online Gambling",
      }),
    );

    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(true);
    expect(body.guard.reasons).toEqual(["MERCHANT_BLOCKED", "category_blocked"]);
    expect(calls).toHaveLength(1);
  });

  it("does not freeze or record spend for declined charges", async () => {
    await seedRules();
    const { fetchMock } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_declined_route_1", {
        amount_usd: -120,
        status: "declined",
      }),
    );

    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const card = await getRuntimeWebhookStore().getCard("pp_guard_1");
    expect(card?.cumulativeSpendUsd).toBe(0);
    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]?.reasons).toEqual(["declined_transaction"]);
  });

  it("records an audited ignore when a virtual card has no guard rules yet", async () => {
    const { fetchMock } = installFetchMock(() =>
      jsonResponse({ id: "pp_guard_1", status: "frozen" }),
    );
    const { rawBody, signature } = signed(
      transactionEvent("evt_no_rules_route_1", { amount_usd: -120 }),
    );
    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]?.reasons).toEqual(["no_guard_rules"]);
    expect(audit[0]?.decision).toBe("ignored");
  });

  it("stores card.otp codes for the 3DS panel without calling freeze", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse({}));
    const { rawBody, signature } = signed({
      id: "evt_otp_route_1",
      type: "card.otp",
      created_at: "2026-12-28T10:00:00.000Z",
      livemode: true,
      data: { card_id: "pp_guard_1", code: "482913", kind: "payment_3ds" },
    });
    const response = await webhookPOST(webhookRequest(rawBody, signature));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.frozen).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((getRuntimeWebhookStore() as MemoryWebhookStore).otps).toEqual([
      { cardId: "pp_guard_1", code: "482913", kind: "payment_3ds" },
    ]);
  });

  it("returns 400 for a correctly signed but malformed event", async () => {
    const rawBody = "{not-json";
    const signature = hmacHex(rawBody, SECRET);
    const response = await webhookPOST(webhookRequest(rawBody, signature));
    expect(response.status).toBe(400);
    expect((await response.json()).ok).toBe(false);
    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]?.decision).toBe("error");
  });

  it("returns 500 when the webhook secret is not configured", async () => {
    vi.stubEnv("VIBED_WEBHOOK_SECRET", "");
    const { fetchMock } = installFetchMock(() => jsonResponse({}));
    const { rawBody, signature } = signed(transactionEvent("evt_no_secret", {}));
    const response = await webhookPOST(webhookRequest(rawBody, signature));
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("webhook_secret_unconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
