import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as pricingGET } from "@/app/api/pricing/route";
import {
  PRICING_CACHE_TTL_MS,
  clearPricingCache,
  getVibedPricing,
} from "@/lib/vibed/pricing";
import { installFetchMock, jsonResponse } from "./helpers/http";

const PRICING_FIXTURE = {
  currency: "USD",
  card_issue_usd: 20.1,
  topup_fee_percent: 3,
  topup_fixed_fee_usd: 0,
  topup_min_usd: 9,
  topup_max_usd: null,
  close_fee_usd: 0,
  examples: [{ amount_usd: 10, you_pay_usd: 10.3 }],
  online_card: {
    card_issue_usd: 10.05,
    topup_fee_percent: 3.8,
    topup_fixed_fee_usd: 0.1,
    topup_min_usd: 5,
    examples: [{ amount_usd: 10, you_pay_usd: 10.48 }],
  },
};

beforeEach(() => {
  clearPricingCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/pricing", () => {
  it("returns live Vibed pricing split into online and standard virtual card tiers", async () => {
    const { calls } = installFetchMock(() => jsonResponse(PRICING_FIXTURE));

    const response = await pricingGET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://vibed.cards/api/v1/pricing");
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers.get("authorization")).toBeNull();
    expect(body.ok).toBe(true);
    expect(body.cached).toBe(false);
    expect(body.stale).toBe(false);
    expect(body.tiers.online.card_issue_usd).toBe(10.05);
    expect(body.tiers.online.label).toBe("Online virtual card");
    expect(body.tiers.online.phone_required).toBe(false);
    expect(body.tiers.online.topup_min_usd).toBe(5);
    expect(body.tiers.standard.card_issue_usd).toBe(20.1);
    expect(body.tiers.standard.label).toBe("Standard virtual card");
    expect(body.tiers.standard.phone_required).toBe(true);
    expect(body.tiers.standard.wallets).toEqual(["Apple Pay", "Google Pay"]);
    expect(body.raw.online_card.card_issue_usd).toBe(10.05);
  });

  it("caches pricing briefly across requests", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse(PRICING_FIXTURE));

    const first = await pricingGET();
    const second = await pricingGET();
    const firstBody = await first.json();
    const secondBody = await second.json();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(firstBody.cached).toBe(false);
    expect(secondBody.cached).toBe(true);
    expect(secondBody.tiers.online.card_issue_usd).toBe(10.05);
  });

  it("returns a clean 502 when Vibed pricing is unavailable", async () => {
    installFetchMock(() =>
      jsonResponse({ error: { code: "UNAVAILABLE", message: "down" } }, { status: 503 }),
    );

    const response = await pricingGET();
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.ok).toBe(false);
    expect(body.error).toBe("pricing_unavailable");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects a malformed pricing payload", async () => {
    installFetchMock(() => jsonResponse({ card_issue_usd: 20 }));
    const response = await pricingGET();
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toBe("pricing_unavailable");
  });

  it("serves a stale cached snapshot when an expired refresh fails", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(PRICING_FIXTURE))
      .mockRejectedValueOnce(new Error("network down"));

    const fresh = await getVibedPricing({ fetchImpl, now: () => 1_000 });
    expect(fresh.cached).toBe(false);

    const stale = await getVibedPricing({
      fetchImpl,
      now: () => 1_000 + PRICING_CACHE_TTL_MS + 1,
    });
    expect(stale.cached).toBe(true);
    expect(stale.stale).toBe(true);
    expect(stale.tiers.standard.card_issue_usd).toBe(20.1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
