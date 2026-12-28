import { beforeEach, describe, expect, it } from "vitest";
import { GET as guardGET, PUT as guardPUT } from "@/app/api/cards/[id]/guard/route";
import { GET as sandboxGuardGET } from "@/app/api/sandbox/cards/[id]/guard/route";
import { GET as auditGET } from "@/app/api/guard/audit/route";
import { DEFAULT_GUARD_RULES } from "@/lib/guard/rules";
import {
  getRuntimeWebhookStore,
  resetRuntimeWebhookStore,
  utcDateKey,
} from "@/lib/webhooks/store";

const CLIENT_COOKIE = "stackcard_client_ref=user_guard_test";

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

function putRequest(body: unknown) {
  return new Request("http://localhost/api/cards/pp_guard_1/guard", {
    method: "PUT",
    headers: { "Content-Type": "application/json", cookie: CLIENT_COOKIE },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  resetRuntimeWebhookStore();
  const store = getRuntimeWebhookStore();
  for (const cardId of ["pp_guard_1", "pp_guard_af", "pp_guard_2"]) {
    await store.upsertCardRecord({
      vibedCardId: cardId,
      mode: "live",
      cardType: "online",
      status: "active",
      clientRef: "user_guard_test",
    });
  }
});

describe("/api/cards/[id]/guard", () => {
  it("returns default suggested rules with persisted=false for an unconfigured virtual card", async () => {
    const response = await guardGET(
      new Request("http://localhost/api/cards/pp_guard_1/guard", {
        headers: { cookie: CLIENT_COOKIE },
      }),
      params("pp_guard_1"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.cardId).toBe("pp_guard_1");
    expect(body.persisted).toBe(false);
    expect(body.rules).toEqual(DEFAULT_GUARD_RULES);
    expect(body.spend).toEqual({
      cumulativeSpendUsd: 0,
      dailySpendUsd: 0,
      dailySpendDate: utcDateKey(),
      frozen: false,
    });
  });

  it("validates, normalizes, persists, and returns guard rules", async () => {
    const response = await guardPUT(
      putRequest({
        singleChargeLimitUsd: 21,
        dailyCapUsd: 40,
        cumulativeCapUsd: 100,
        merchantAllowlist: "OpenAI, Anthropic\nOpenAI",
        merchantBlocklist: ["TEMU", "temu"],
        categoryAllowlist: ["software", "cloud"],
        categoryBlocklist: "gambling",
      }),
      params("pp_guard_1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.persisted).toBe(true);
    expect(body.rules).toEqual({
      cumulativeCapUsd: 100,
      singleChargeLimitUsd: 21,
      dailyCapUsd: 40,
      merchantAllowlist: ["OpenAI", "Anthropic"],
      merchantBlocklist: ["TEMU"],
      categoryAllowlist: ["software", "cloud"],
      categoryBlocklist: ["gambling"],
      microProbeProtection: true,
      microProbeThresholdUsd: 2,
      singleMerchantLock: null,
      velocityMaxTx: 3,
      velocityWindowSec: 60,
    });

    const stored = await guardGET(
      new Request("http://localhost/api/cards/pp_guard_1/guard", {
        headers: { cookie: CLIENT_COOKIE },
      }),
      params("pp_guard_1"),
    );
    const storedBody = await stored.json();
    expect(storedBody.persisted).toBe(true);
    expect(storedBody.rules).toEqual(body.rules);

    const alias = await sandboxGuardGET(
      new Request("http://localhost/api/sandbox/cards/pp_guard_1/guard", {
        headers: { cookie: CLIENT_COOKIE },
      }),
      params("pp_guard_1"),
    );
    expect((await alias.json()).rules.singleChargeLimitUsd).toBe(21);
  });

  it("persists and returns anti-fraud detector settings", async () => {
    const response = await guardPUT(
      putRequest({
        singleChargeLimitUsd: 25,
        dailyCapUsd: 50,
        cumulativeCapUsd: 200,
        merchantAllowlist: ["DeepSeek"],
        microProbeProtection: false,
        microProbeThresholdUsd: 1.5,
        singleMerchantLock: "DeepSeek",
        velocityMaxTx: 5,
        velocityWindowSec: 30,
      }),
      params("pp_guard_af"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.rules).toMatchObject({
      microProbeProtection: false,
      microProbeThresholdUsd: 1.5,
      singleMerchantLock: "DeepSeek",
      velocityMaxTx: 5,
      velocityWindowSec: 30,
    });

    const stored = await guardGET(
      new Request("http://localhost/api/cards/pp_guard_af/guard", {
        headers: { cookie: CLIENT_COOKIE },
      }),
      params("pp_guard_af"),
    );
    expect((await stored.json()).rules).toEqual(body.rules);
  });

  it("allows dailyCapUsd to be null so daily limits are disabled", async () => {
    const response = await guardPUT(
      putRequest({ singleChargeLimitUsd: 10, dailyCapUsd: null }),
      params("pp_guard_2"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.rules.dailyCapUsd).toBeNull();
    expect(body.rules.cumulativeCapUsd).toBe(DEFAULT_GUARD_RULES.cumulativeCapUsd);
  });

  it.each([
    [{ dailyCapUsd: 50 }, /singleChargeLimitUsd/],
    [{ singleChargeLimitUsd: 0 }, /singleChargeLimitUsd/],
    [{ singleChargeLimitUsd: 25, dailyCapUsd: -5 }, /dailyCapUsd/],
    [{ singleChargeLimitUsd: 25, cumulativeCapUsd: 0 }, /cumulativeCapUsd/],
    [{ singleChargeLimitUsd: 25, merchantBlocklist: [123] }, /merchantBlocklist/],
  ])("rejects invalid guard rules %j", async (body, errorPattern) => {
    const response = await guardPUT(putRequest(body), params("pp_guard_1"));
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error).toBe("invalid_guard_rules");
    expect(json.message).toMatch(errorPattern);
  });
});

describe("GET /api/guard/audit", () => {
  it("returns newest-first signed webhook audit entries with aggregate latency stats", async () => {
    const store = getRuntimeWebhookStore();
    await store.recordAudit({
      id: "audit-1",
      receivedAt: "2026-12-28T10:00:00.000Z",
      eventId: "evt_1",
      eventType: "card.transaction",
      cardId: "pp_guard_1",
      livemode: true,
      signatureValid: true,
      hmacVerifyMs: 0.01,
      guardDecisionMs: 0.02,
      decision: "allow",
      reasons: [],
      chargeUsd: 5,
      merchant: "OPENAI",
      category: "software",
      httpStatus: 200,
    });
    await store.recordAudit({
      id: "audit-2",
      receivedAt: "2026-12-28T10:00:01.000Z",
      eventId: "evt_2",
      eventType: "card.transaction",
      cardId: "pp_guard_1",
      livemode: true,
      signatureValid: true,
      hmacVerifyMs: 0.01,
      guardDecisionMs: 0.06,
      decision: "freeze",
      reasons: ["daily_cap"],
      chargeUsd: 120,
      merchant: "CURSOR",
      category: "software",
      httpStatus: 200,
    });
    await store.recordAudit({
      id: "audit-3",
      receivedAt: "2026-12-28T10:00:02.000Z",
      eventId: null,
      eventType: null,
      cardId: null,
      livemode: null,
      signatureValid: false,
      hmacVerifyMs: 0.01,
      guardDecisionMs: 0,
      decision: "rejected",
      reasons: ["invalid_signature"],
      chargeUsd: 0,
      merchant: null,
      category: null,
      httpStatus: 401,
    });

    const response = await auditGET(
      new Request("http://localhost/api/guard/audit?cardId=pp_guard_1&limit=10", {
        headers: { cookie: CLIENT_COOKIE },
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.entries.map((entry: { id: string }) => entry.id)).toEqual([
      "audit-2",
      "audit-1",
    ]);
    expect(body.entries[0].reasons).toEqual(["daily_cap"]);
    expect(body.entries[0].guardDecisionMs).toBe(0.06);
    expect(body.summary).toMatchObject({
      total: 2,
      verified: 2,
      rejected: 0,
      allowed: 1,
      frozen: 1,
      duplicates: 0,
      avg_guard_ms: 0.04,
      max_guard_ms: 0.06,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");

    const all = await auditGET(
      new Request("http://localhost/api/guard/audit", {
        headers: { cookie: CLIENT_COOKIE },
      }),
    );
    const allBody = await all.json();
    expect(allBody.entries).toHaveLength(3);
    expect(allBody.summary.rejected).toBe(1);
  });

  it("clamps invalid limit query values", async () => {
    const response = await auditGET(
      new Request("http://localhost/api/guard/audit?limit=not-a-number", {
        headers: { cookie: CLIENT_COOKIE },
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).entries).toEqual([]);
  });
});
