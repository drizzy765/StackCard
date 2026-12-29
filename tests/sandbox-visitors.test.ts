import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SANDBOX_VISITOR_COOKIE,
  getSandboxVisitorId,
} from "@/lib/sandbox-visitors";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("sandbox visitors", () => {
  it("mints and reads a random first-party visitor cookie without IPs", () => {
    const fresh = getSandboxVisitorId();
    expect(fresh.isNew).toBe(true);
    expect(fresh.visitorId).toMatch(/^[0-9a-f-]{36}$/);

    const existing = getSandboxVisitorId(
      new Request("http://localhost/sandbox", {
        headers: { Cookie: `${SANDBOX_VISITOR_COOKIE}=visitor-random-id-123` },
      }),
    );
    expect(existing).toEqual({ visitorId: "visitor-random-id-123", isNew: false });
  });

  it("hashes the cookie id and stores only the hash on conflict-safe insert", async () => {
    let captureRow: Record<string, unknown> | null = null;
    let captureOptions: unknown = undefined;
    const target = { name: "visitor_hash" };
    vi.doMock("@/lib/db", () => ({
      isDatabaseConfigured: () => true,
      getDb: () => ({
        insert: () => ({
          values: (row: Record<string, unknown>) => ({
            onConflictDoNothing: async (options: unknown) => {
              captureRow = row;
              captureOptions = options;
              return { rowCount: 0 };
            },
          }),
        }),
      }),
    }));
    vi.doMock("@/lib/db/schema", () => ({
      sandboxVisitors: { visitorHash: target },
    }));

    const mod = await import("@/lib/sandbox-visitors");
    const rawId = "random-cookie-id-abcdef";
    const ok = await mod.recordSandboxVisitor(rawId);
    expect(ok).toBe(true);
    expect(captureRow).toEqual({
      visitorHash: mod.hashSandboxVisitorId(rawId),
    });
    expect(JSON.stringify(captureRow)).not.toContain(rawId);
    expect(JSON.stringify(captureRow)).not.toMatch(/ip/i);
    expect(captureOptions).toEqual({ target });
  });

  it("swallows missing tables and database failures", async () => {
    vi.doMock("@/lib/db", () => ({
      isDatabaseConfigured: () => true,
      getDb: () => ({
        insert: () => ({
          values: () => ({
            onConflictDoNothing: async () => {
              throw new Error('relation "sandbox_visitors" does not exist');
            },
          }),
        }),
      }),
    }));

    const mod = await import("@/lib/sandbox-visitors");
    await expect(mod.recordSandboxVisitor("visitor-id-123")).resolves.toBe(false);
  });

  it("does not touch the database when DATABASE_URL is not configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const getDb = vi.fn();
    vi.doMock("@/lib/db", () => ({
      isDatabaseConfigured: () => false,
      getDb,
    }));

    const mod = await import("@/lib/sandbox-visitors");
    await expect(mod.recordSandboxVisitor("visitor-id-123")).resolves.toBe(false);
    expect(getDb).not.toHaveBeenCalled();
  });

  it("keeps the sandbox demo working when visitor recording fails", async () => { // timeout below
    vi.doMock("@/lib/sandbox-visitors", () => ({
      SANDBOX_VISITOR_COOKIE: "stackcard_sandbox_visitor",
      getSandboxVisitorId: () => ({ visitorId: "visitor-id-123", isNew: true }),
      recordSandboxVisitor: vi.fn(async () => false),
      sandboxVisitorCookieOptions: () => ({
        httpOnly: true,
        sameSite: "lax" as const,
        path: "/",
        maxAge: 3600,
      }),
    }));
    const { POST } = await import("@/app/api/sandbox/demo/route");
    const response = await POST(
      new Request("http://localhost/api/sandbox/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario: "micro_probe" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      mode: "sandbox",
      scenario: "micro_probe",
      frozen: true,
    });
  }, 20_000);
});
