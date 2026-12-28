import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as bridgeStatusGET } from "@/app/api/bridge-status/route";
import { installFetchMock, jsonResponse } from "./helpers/http";

const DEPOSIT_ADDRESS = "0xdeposit0000000000000000000000000000000001";

function relayRequest(status: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "req_bridge_1",
    status,
    user: "0x0000000000000000000000000000000000000000",
    recipient: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    depositAddress: {
      address: DEPOSIT_ADDRESS,
      type: "strict",
      depositTxHash: "0xorigin_tx_hash",
    },
    data: {
      originChainId: 8453,
      destinationChainId: 792703809,
      inTxs: [],
      outTxs: [{ txHash: "solana_fill_sig_1" }],
    },
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:01:00.000Z",
    ...overrides,
  };
}

function statusRequest(address: string | null = DEPOSIT_ADDRESS) {
  const query = address === null ? "" : `?depositAddress=${encodeURIComponent(address)}`;
  return new Request(`http://localhost/api/bridge-status${query}`);
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("RELAY_API_KEY", "relay-unit-test-key");
});

describe("GET /api/bridge-status", () => {
  it("requires a depositAddress query parameter", async () => {
    const { fetchMock } = installFetchMock(() => jsonResponse({ requests: [] }));
    const response = await bridgeStatusGET(statusRequest(null));
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toBe("deposit_address_required");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["waiting", "waiting"],
    ["depositing", "confirming"],
    ["pending", "confirming"],
    ["submitted", "confirming"],
    ["success", "settled"],
    ["refund", "refunded"],
    ["failure", "failed"],
  ])("maps Relay status %s to %s", async (relayStatus, expected) => {
    const { calls } = installFetchMock(() =>
      jsonResponse({ requests: [relayRequest(relayStatus)] }),
    );

    const response = await bridgeStatusGET(statusRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `https://api.relay.link/requests/v3?depositAddress=${encodeURIComponent(DEPOSIT_ADDRESS)}&includePendingRequests=true`,
    );
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers.get("x-api-key")).toBe("relay-unit-test-key");
    expect(body.ok).toBe(true);
    expect(body.status).toBe(expected);
    expect(body.relayStatus).toBe(relayStatus);
    expect(body.found).toBe(true);
    expect(body.requestId).toBe("req_bridge_1");
    expect(body.originChainId).toBe(8453);
    expect(body.destinationChainId).toBe(792703809);
    expect(body.originTxHash).toBe("0xorigin_tx_hash");
    expect(body.destinationTxHash).toBe("solana_fill_sig_1");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns waiting with found=false when Relay has no request for the deposit address yet", async () => {
    installFetchMock(() => jsonResponse({ requests: [] }));
    const response = await bridgeStatusGET(statusRequest());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.status).toBe("waiting");
    expect(body.found).toBe(false);
    expect(body.relayStatus).toBeNull();
    expect(body.depositAddress).toBe(DEPOSIT_ADDRESS);
  });

  it("picks the most recently updated request", async () => {
    const older = relayRequest("waiting", {
      id: "req_old",
      updatedAt: "2026-12-28T10:00:00.000Z",
    });
    const newer = relayRequest("success", {
      id: "req_new",
      updatedAt: "2026-12-28T10:05:00.000Z",
    });
    installFetchMock(() => jsonResponse({ requests: [older, newer] }));
    const response = await bridgeStatusGET(statusRequest());
    const body = await response.json();
    expect(body.requestId).toBe("req_new");
    expect(body.status).toBe("settled");
  });

  it("maps Relay 401 to 502 relay_auth_failed without echoing the key", async () => {
    installFetchMock(() =>
      jsonResponse({ message: "Invalid API key", errorCode: "UNAUTHORIZED" }, { status: 401 }),
    );
    const response = await bridgeStatusGET(statusRequest());
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toBe("relay_auth_failed");
    expect(JSON.stringify(body)).not.toContain("relay-unit-test-key");
  });

  it("returns 503 relay_unconfigured when RELAY_API_KEY is missing", async () => {
    vi.stubEnv("RELAY_API_KEY", "");
    const { fetchMock } = installFetchMock(() => jsonResponse({ requests: [] }));
    const response = await bridgeStatusGET(statusRequest());
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error).toBe("relay_unconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
