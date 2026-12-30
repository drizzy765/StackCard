import { describe, expect, it } from "vitest";
import { POST as sandboxDemoPOST } from "@/app/api/sandbox/demo/route";
import {
  sandboxShareText,
  sandboxShareUrl,
  sandboxVerdict,
  type DemoResult,
} from "@/app/sandbox/page";
import { SANDBOX_BASE_TIME_MS } from "@/lib/sandbox-scenarios";

function demoRequest(body?: unknown, cookie?: string): Request {
  return new Request("http://localhost/api/sandbox/demo", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("sandbox demo", () => {
  it("keeps the $120 overage default and returns a frozen virtual card verdict", async () => {
    const response = await sandboxDemoPOST();
    const body = (await response.json()) as DemoResult;

    expect(response.status).toBe(200);
    expect(body.mode).toBe("sandbox");
    expect(body.livemode).toBe(false);
    expect(body.storage).toBe("sandbox_memory");
    expect(body.scenario).toBe("overage");
    expect(body.note).toBe(
      "Sandbox run · simulated locally · no live keys · no funds moved.",
    );
    expect(JSON.stringify(body)).not.toMatch(/Day 4|vbd_test_/);
    expect(body.frozen).toBe(true);
    expect(body.decision?.reasons).toEqual(
      expect.arrayContaining(["PER_TX_CAP_EXCEEDED", "LIFETIME_CAP_EXCEEDED"]),
    );
    expect(body.charges).toHaveLength(1);
    expect(body.charges?.[0]).toMatchObject({
      index: 1,
      amount_usd: 120,
      merchant: "CURSOR",
      frozen: true,
      timestamp: new Date(SANDBOX_BASE_TIME_MS).toISOString(),
    });
    expect(sandboxVerdict(body)).toBe(
      "$120 charge is above your $25 per-charge cap and your $200 lifetime cap, so the virtual card was frozen.",
    );
    expect(body.limits).toEqual({ perChargeCapUsd: 25, lifetimeCapUsd: 200 });
    expect(response.headers.get("set-cookie")).toMatch(/stackcard_sandbox_visitor=/);
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(response.headers.get("set-cookie")).toMatch(/SameSite=lax/i);
  });

  it("evaluates micro_probe through the real Spend Guard engine", async () => {
    const response = await sandboxDemoPOST(
      demoRequest({ scenario: "micro_probe" }),
    );
    const body = (await response.json()) as DemoResult;

    expect(response.status).toBe(200);
    expect(body.scenario).toBe("micro_probe");
    expect(body.frozen).toBe(true);
    expect(body.rules?.microProbeThresholdUsd).toBe(2);
    expect(body.charges).toHaveLength(2);
    expect(body.charges?.[0]).toMatchObject({
      amount_usd: 0.62,
      merchant: "Unknown Merchant",
      frozen: false,
    });
    expect(body.charges?.[0]?.decision.reasons).not.toContain("MICRO_PROBE_DETECTED");
    expect(body.charges?.[1]).toMatchObject({ amount_usd: 0.62, frozen: true });
    expect(body.charges?.[1]?.decision.reasons).toContain("MICRO_PROBE_DETECTED");
    expect(sandboxVerdict(body)).toMatch(/\$0\.62/);
    expect(sandboxVerdict(body)).toMatch(/micro-probe/i);
    expect(sandboxVerdict(body)).toMatch(/virtual card was frozen/);
  });

  it("evaluates merchant_drift with an allowed DeepSeek charge then a lock violation", async () => {
    const response = await sandboxDemoPOST(
      demoRequest({ scenario: "merchant_drift" }),
    );
    const body = (await response.json()) as DemoResult;

    expect(response.status).toBe(200);
    expect(body.scenario).toBe("merchant_drift");
    expect(body.charges).toHaveLength(2);
    expect(body.charges?.[0]).toMatchObject({
      amount_usd: 2.2,
      merchant: "DeepSeek",
      frozen: false,
    });
    expect(body.charges?.[0]?.decision.action).toBe("allow");
    expect(body.charges?.[1]).toMatchObject({
      amount_usd: 8,
      merchant: "Another Merchant",
      frozen: true,
    });
    expect(body.charges?.[1]?.decision.reasons).toContain("MERCHANT_LOCK_VIOLATION");
    expect(body.frozen).toBe(true);
    expect(sandboxVerdict(body)).toMatch(/DeepSeek/);
    expect(sandboxVerdict(body)).toMatch(/\$2\.20 charge at DeepSeek was allowed/);
    expect(sandboxVerdict(body)).toMatch(/\$8 charge at Another Merchant/);
  });

  it("evaluates velocity_burst on the fourth charge 10 seconds apart", async () => {
    const response = await sandboxDemoPOST(
      demoRequest({ scenario: "velocity_burst" }),
    );
    const body = (await response.json()) as DemoResult;

    expect(response.status).toBe(200);
    expect(body.scenario).toBe("velocity_burst");
    expect(body.charges).toHaveLength(4);
    expect(body.charges?.slice(0, 3).map((charge) => charge.frozen)).toEqual([
      false,
      false,
      false,
    ]);
    expect(body.charges?.[3]?.frozen).toBe(true);
    expect(body.charges?.[3]?.decision.reasons).toContain("VELOCITY_BURST");
    const timestamps = (body.charges ?? []).map((charge) =>
      Date.parse(charge.timestamp),
    );
    expect(timestamps[1]! - timestamps[0]!).toBe(10_000);
    expect(timestamps[2]! - timestamps[1]!).toBe(10_000);
    expect(timestamps[3]! - timestamps[2]!).toBe(10_000);
    expect(body.rules?.velocityMaxTx).toBe(3);
    expect(body.rules?.velocityWindowSec).toBe(60);
    expect(sandboxVerdict(body)).toMatch(/4 charges inside 60 seconds/);
    expect(sandboxVerdict(body)).toMatch(/3-transaction velocity limit/);
  });

  it("returns 400 for unknown scenarios and invalid JSON", async () => {
    const unknown = await sandboxDemoPOST(demoRequest({ scenario: "not_a_scenario" }));
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      ok: false,
      error: "unknown_scenario",
    });

    const raw = new Request("http://localhost/api/sandbox/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    const invalid = await sandboxDemoPOST(raw);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ ok: false, error: "invalid_json" });
  });

  it("reuses an existing visitor cookie without storing the cookie id", async () => {
    const first = await sandboxDemoPOST(demoRequest({ scenario: "micro_probe" }));
    const setCookie = first.headers.get("set-cookie") ?? "";
    const cookieValue = setCookie.match(/stackcard_sandbox_visitor=([^;]+)/)?.[1];
    expect(cookieValue).toBeTruthy();

    const second = await sandboxDemoPOST(
      demoRequest({ scenario: "micro_probe" }, `stackcard_sandbox_visitor=${cookieValue}`),
    );
    expect(second.status).toBe(200);
    const secondCookie = second.headers.get("set-cookie") ?? "";
    expect(secondCookie).toContain(`stackcard_sandbox_visitor=${cookieValue}`);
  });

  it("builds scenario-specific Share this freeze on X text with only the site link", async () => {
    const response = await sandboxDemoPOST(
      demoRequest({ scenario: "merchant_drift" }),
    );
    const body = (await response.json()) as DemoResult;
    const verdict = sandboxVerdict(body);
    const text = sandboxShareText(body, verdict);
    expect(text).toContain("Merchant drift");
    expect(text).toContain("DeepSeek");
    expect(text).not.toContain(["@", "stackcard"].join(""));
    expect(text).toContain("https://stackcard-one.vercel.app/sandbox");
    expect(text.match(/https?:\/\//g)).toHaveLength(1);
    const url = sandboxShareUrl(body, verdict);
    expect(url).toContain("https://twitter.com/intent/tweet?text=");
    expect(url).toContain("stackcard-one.vercel.app%2Fsandbox");
  });
});
