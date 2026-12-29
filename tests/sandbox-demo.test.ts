import { describe, expect, it } from "vitest";
import { POST as sandboxDemoPOST } from "@/app/api/sandbox/demo/route";
import { sandboxVerdict } from "@/app/sandbox/page";

describe("sandbox demo", () => {
  it("returns the public sandbox note, caps, and a frozen virtual card verdict", async () => {
    const response = await sandboxDemoPOST();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.storage).toBe("sandbox_memory");
    expect(body.note).toBe(
      "Sandbox run · simulated locally · no live keys · no funds moved.",
    );
    expect(JSON.stringify(body)).not.toMatch(/Day 4|vbd_test_/);
    expect(body.frozen).toBe(true);
    expect(body.decision.reasons).toEqual(
      expect.arrayContaining(["PER_TX_CAP_EXCEEDED", "LIFETIME_CAP_EXCEEDED"]),
    );
    expect(sandboxVerdict(body)).toBe(
      "$120 charge is above your $25 per-charge cap and your $200 lifetime cap, so the virtual card was frozen.",
    );
    expect(body.limits).toEqual({ perChargeCapUsd: 25, lifetimeCapUsd: 200 });
  });
});
