import { beforeEach, describe, expect, it } from "vitest";
import {
  GET as guardGET,
  PUT as guardPUT,
} from "@/app/api/cards/[id]/guard/route";
import { GET as auditGET } from "@/app/api/guard/audit/route";
import { getRuntimeWebhookStore, resetRuntimeWebhookStore } from "@/lib/webhooks/store";

const OWNER_COOKIE = "stackcard_client_ref=user_guard_owner";
const OTHER_COOKIE = "stackcard_client_ref=user_someone_else";

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

function getRequest(url: string, cookie?: string) {
  return new Request(url, {
    headers: cookie ? { cookie } : {},
  });
}

function putRequest(id: string, body: unknown, cookie?: string) {
  return new Request(`http://localhost/api/cards/${id}/guard`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resetRuntimeWebhookStore();
});

describe("virtual card guard ownership", () => {
  it("returns 401 unauthorized without a client reference cookie and never writes", async () => {
    const getResponse = await guardGET(
      getRequest("http://localhost/api/cards/pp_not_a_real_card/guard"),
      params("pp_not_a_real_card"),
    );
    expect(getResponse.status).toBe(401);
    expect((await getResponse.json()).error).toBe("unauthorized");

    const putResponse = await guardPUT(
      putRequest("pp_not_a_real_card", { singleChargeLimitUsd: 10 }),
      params("pp_not_a_real_card"),
    );
    expect(putResponse.status).toBe(401);
    expect((await putResponse.json()).error).toBe("unauthorized");

    const auditResponse = await auditGET(
      getRequest("http://localhost/api/guard/audit?cardId=pp_not_a_real_card"),
    );
    expect(auditResponse.status).toBe(401);
    expect((await auditResponse.json()).error).toBe("unauthorized");

    const store = getRuntimeWebhookStore();
    expect(await store.listCards()).toEqual([]);
    expect(await store.getCard("pp_not_a_real_card")).toBeNull();
    expect(await store.getCardOwner("pp_not_a_real_card")).toBeNull();
  });

  it("returns 404 card_not_found for unknown virtual card ids and creates no rules row", async () => {
    const getResponse = await guardGET(
      getRequest("http://localhost/api/cards/pp_not_a_real_card/guard", OWNER_COOKIE),
      params("pp_not_a_real_card"),
    );
    expect(getResponse.status).toBe(404);
    expect((await getResponse.json()).error).toBe("card_not_found");

    const putResponse = await guardPUT(
      putRequest(
        "pp_not_a_real_card",
        { singleChargeLimitUsd: 10 },
        OWNER_COOKIE,
      ),
      params("pp_not_a_real_card"),
    );
    expect(putResponse.status).toBe(404);
    expect((await putResponse.json()).error).toBe("card_not_found");

    const auditResponse = await auditGET(
      getRequest(
        "http://localhost/api/guard/audit?cardId=pp_not_a_real_card",
        OWNER_COOKIE,
      ),
    );
    expect(auditResponse.status).toBe(404);
    expect((await auditResponse.json()).error).toBe("card_not_found");

    const store = getRuntimeWebhookStore();
    expect(await store.listCards()).toEqual([]);
    expect(await store.getCard("pp_not_a_real_card")).toBeNull();
  });

  it("rejects another client's virtual card and allows the owner to read and update rules", async () => {
    const store = getRuntimeWebhookStore();
    await store.upsertCardRecord({
      vibedCardId: "pp_owned_card",
      mode: "live",
      cardType: "online",
      status: "active",
      clientRef: "user_guard_owner",
    });

    const otherGet = await guardGET(
      getRequest("http://localhost/api/cards/pp_owned_card/guard", OTHER_COOKIE),
      params("pp_owned_card"),
    );
    expect(otherGet.status).toBe(404);
    expect((await otherGet.json()).error).toBe("card_not_found");

    const otherPut = await guardPUT(
      putRequest("pp_owned_card", { singleChargeLimitUsd: 10 }, OTHER_COOKIE),
      params("pp_owned_card"),
    );
    expect(otherPut.status).toBe(404);
    expect(await store.getCard("pp_owned_card")).toBeNull();

    const ownerGet = await guardGET(
      getRequest("http://localhost/api/cards/pp_owned_card/guard", OWNER_COOKIE),
      params("pp_owned_card"),
    );
    expect(ownerGet.status).toBe(200);
    expect((await ownerGet.json()).persisted).toBe(false);

    const ownerPut = await guardPUT(
      putRequest(
        "pp_owned_card",
        { singleChargeLimitUsd: 15, dailyCapUsd: 30, cumulativeCapUsd: 100 },
        OWNER_COOKIE,
      ),
      params("pp_owned_card"),
    );
    expect(ownerPut.status).toBe(200);
    expect((await store.getCard("pp_owned_card"))?.rules.singleChargeLimitUsd).toBe(15);

    const ownerAudit = await auditGET(
      getRequest(
        "http://localhost/api/guard/audit?cardId=pp_owned_card",
        OWNER_COOKIE,
      ),
    );
    expect(ownerAudit.status).toBe(200);
    expect((await ownerAudit.json()).entries).toEqual([]);
  });
});
