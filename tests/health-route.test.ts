import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as healthGET } from "@/app/api/health/route";

const SECRET_VIBED = "vbd_live_never_leak_this_key";
const SECRET_RELAY = "relay_never_leak_this_key";
const SECRET_WEBHOOK = "whsec_never_leak_this_secret";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("DATABASE_URL", "");
});

describe("GET /api/health", () => {
  it("returns the expected shape with booleans only and no secret values", async () => {
    vi.stubEnv("VIBED_LIVE_API_KEY", SECRET_VIBED);
    vi.stubEnv("RELAY_API_KEY", SECRET_RELAY);
    vi.stubEnv("VIBED_WEBHOOK_SECRET", SECRET_WEBHOOK);

    const response = await healthGET();
    const body = await response.json();
    const serialized = JSON.stringify(body);

    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      storage: "memory",
      dbConnected: false,
      vibedConfigured: true,
      relayConfigured: true,
      webhookSecretConfigured: true,
    });
    expect(Object.keys(body).sort()).toEqual(
      [
        "ok",
        "storage",
        "dbConnected",
        "vibedConfigured",
        "relayConfigured",
        "webhookSecretConfigured",
      ].sort(),
    );
    for (const value of Object.values(body)) {
      expect(["string", "boolean"]).toContain(typeof value);
    }
    expect(serialized).not.toContain(SECRET_VIBED);
    expect(serialized).not.toContain(SECRET_RELAY);
    expect(serialized).not.toContain(SECRET_WEBHOOK);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("reports missing or placeholder credentials as unconfigured", async () => {
    vi.stubEnv("VIBED_LIVE_API_KEY", "vbd_live_replace_me");
    vi.stubEnv("RELAY_API_KEY", "replace_me");
    vi.stubEnv("VIBED_WEBHOOK_SECRET", "");

    const response = await healthGET();
    const body = await response.json();
    expect(body).toEqual({
      ok: true,
      storage: "memory",
      dbConnected: false,
      vibedConfigured: false,
      relayConfigured: false,
      webhookSecretConfigured: false,
    });
  });

  it("reports postgres storage and dbConnected when the database probe succeeds", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      isDatabaseConfigured: () => true,
      checkDatabaseConnection: vi.fn(async () => true),
    }));
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@ep-test.neon.tech/neondb");

    try {
      const { GET } = await import("@/app/api/health/route");
      const response = await GET();
      const body = await response.json();
      expect(body).toMatchObject({
        ok: true,
        storage: "postgres",
        dbConnected: true,
      });
      expect(JSON.stringify(body)).not.toContain("postgres://");
    } finally {
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });
});
