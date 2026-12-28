import { describe, expect, it, vi } from "vitest";
import { selectVibedApiKey } from "@/lib/vibed/client";
import { RelayClient } from "@/lib/relay/client";

describe("Vibed and Relay credential resolution", () => {
  it("falls back to VIBED_API_KEY for live mode when VIBED_LIVE_API_KEY is a placeholder", () => {
    expect(
      selectVibedApiKey("live", {
        VIBED_LIVE_API_KEY: "vbd_live_replace_me",
        VIBED_API_KEY: "vbd_live_real_key",
      }),
    ).toBe("vbd_live_real_key");
  });

  it("uses VIBED_API_KEY as the test-key fallback when it has the vbd_test_ prefix", () => {
    expect(
      selectVibedApiKey("sandbox", {
        VIBED_API_KEY: "vbd_test_real_key",
      }),
    ).toBe("vbd_test_real_key");
  });

  it("rejects placeholder keys with a config error", () => {
    expect(() =>
      selectVibedApiKey("live", { VIBED_LIVE_API_KEY: "vbd_live_replace_me" }),
    ).toThrow(/placeholder/i);
    expect(() =>
      selectVibedApiKey("sandbox", { VIBED_TEST_API_KEY: "vbd_test_replace_me" }),
    ).toThrow(/placeholder/i);
  });

  it("does not let a vbd_live_ VIBED_API_KEY satisfy sandbox mode", () => {
    expect(() =>
      selectVibedApiKey("sandbox", { VIBED_API_KEY: "vbd_live_real_key" }),
    ).toThrow(/vbd_test_/);
  });

  it("refuses Relay calls without a configured API key", async () => {
    const fetchImpl = vi.fn();
    const client = new RelayClient({ apiKey: "", fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(
      client.getRequestsByDepositAddress("0xdeposit"),
    ).rejects.toThrow(/RELAY_API_KEY/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
