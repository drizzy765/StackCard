import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webhookPOST } from "@/app/api/webhooks/vibed/route";
import { getRuntimeWebhookStore, resetRuntimeWebhookStore } from "@/lib/webhooks/store";
import { installFetchMock, jsonResponse } from "./helpers/http";
import { hmacHex } from "./helpers/sign";

const SECRET = "whsec_test_ping_secret";

function pingRequest(signature?: string) {
  const rawBody = JSON.stringify({
    id: "evt_ping_1",
    type: "test.ping",
    created_at: "2026-12-28T10:00:00.000Z",
    livemode: true,
    data: {},
  });
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signature !== undefined) {
    headers["X-Vibed-Signature"] = signature;
  }
  return {
    rawBody,
    request: new Request("http://localhost/api/webhooks/vibed", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  };
}

beforeEach(() => {
  resetRuntimeWebhookStore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("VIBED_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_unit_test_key");
  vi.stubEnv("VIBED_TEST_API_KEY", "vbd_test_unit_test_key");
  vi.stubEnv("DATABASE_URL", "");
});

describe("Vibed test.ping webhook", () => {
  it("accepts a valid HMAC signature, records the ping in audit, and returns 200 { ok, event }", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse({}));
    const rawBody = JSON.stringify({
      id: "evt_ping_1",
      type: "test.ping",
      created_at: "2026-12-28T10:00:00.000Z",
      livemode: true,
      data: {},
    });
    const { request } = pingRequest(hmacHex(rawBody, SECRET));

    const response = await webhookPOST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, event: "test.ping" });
    expect(fetchMock).not.toHaveBeenCalled();

    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]).toMatchObject({
      eventId: "evt_ping_1",
      eventType: "test.ping",
      signatureValid: true,
      decision: "ignored",
      reasons: ["test_ping"],
      httpStatus: 200,
    });
  });

  it("rejects a test.ping with an invalid signature and audits the rejection", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse({}));
    const { request } = pingRequest("deadbeef");

    const response = await webhookPOST(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ ok: false, error: "invalid_signature" });
    expect(fetchMock).not.toHaveBeenCalled();

    const audit = await getRuntimeWebhookStore().listAudit();
    expect(audit[0]).toMatchObject({
      signatureValid: false,
      decision: "rejected",
      reasons: ["invalid_signature"],
      httpStatus: 401,
    });
  });

  it("rejects a test.ping with no signature header", async () => {
    const rawBody = JSON.stringify({
      id: "evt_ping_missing",
      type: "test.ping",
      created_at: "2026-12-28T10:00:00.000Z",
      data: {},
    });
    const response = await webhookPOST(
      new Request("http://localhost/api/webhooks/vibed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: rawBody,
      }),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "invalid_signature" });
  });
});
