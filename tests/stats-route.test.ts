import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as statsGET } from "@/app/api/stats/route";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("DATABASE_URL", "");
});

describe("GET /api/stats", () => {
  it("returns zero counts without a configured database", async () => {
    const response = await statsGET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      cardsIssued: 0,
      autoFreezes: 0,
      sandboxVisitors: 0,
    });
  });

  it("returns live virtual card, freeze, and sandbox visitor counts without webhook events", async () => {
    vi.resetModules();
    let calls = 0;
    vi.doMock("@/lib/db", () => {
      const counts = [4, 2, 7];
      return {
        isDatabaseConfigured: () => true,
        getDb: () => ({
          select: () => {
            const index = calls;
            calls += 1;
            const result = [{ count: counts[index] ?? 0 }];
            if (index === 0) {
              // cardsIssued must apply the mode = "live" filter.
              return {
                from: () => ({
                  where: async (condition: unknown) => {
                    expect(condition).toBeDefined();
                    return result;
                  },
                }),
              };
            }
            if (index === 1) {
              // autoFreezes must join cards and apply the same live filter.
              return {
                from: () => ({
                  innerJoin: (_table: unknown, on: unknown) => {
                    expect(on).toBeDefined();
                    return {
                      where: async (condition: unknown) => {
                        expect(condition).toBeDefined();
                        return result;
                      },
                    };
                  },
                }),
              };
            }
            return { from: async () => result };
          },
        }),
      };
    });
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@ep-test.neon.tech/neondb");
    try {
      const { GET } = await import("@/app/api/stats/route");
      const response = await GET();
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toEqual({ cardsIssued: 4, autoFreezes: 2, sandboxVisitors: 7 });
      expect(Object.keys(body).sort()).toEqual([
        "autoFreezes",
        "cardsIssued",
        "sandboxVisitors",
      ]);
      expect(body.webhookEvents).toBeUndefined();
      expect(calls).toBe(3);
      expect(JSON.stringify(body)).not.toContain("postgres://");
    } finally {
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });

  it("keeps card and freeze counts when the sandbox_visitors table is missing", async () => {
    vi.resetModules();
    let calls = 0;
    vi.doMock("@/lib/db", () => {
      const counts = [4, 2];
      return {
        isDatabaseConfigured: () => true,
        getDb: () => ({
          select: () => {
            const index = calls;
            calls += 1;
            const result = [{ count: counts[index] ?? 0 }];
            if (index === 0) {
              return { from: () => ({ where: async () => result }) };
            }
            if (index === 1) {
              return {
                from: () => ({
                  innerJoin: () => ({ where: async () => result }),
                }),
              };
            }
            return {
              from: async () => {
                throw new Error('relation "sandbox_visitors" does not exist');
              },
            };
          },
        }),
      };
    });
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@ep-test.neon.tech/neondb");
    try {
      const { GET } = await import("@/app/api/stats/route");
      const response = await GET();
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body).toEqual({ cardsIssued: 4, autoFreezes: 2, sandboxVisitors: 0 });
    } finally {
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });

  it("stays zero-safe when the database query fails", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      isDatabaseConfigured: () => true,
      getDb: () => {
        throw new Error("database unavailable");
      },
    }));
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@ep-test.neon.tech/neondb");
    try {
      const { GET } = await import("@/app/api/stats/route");
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        cardsIssued: 0,
        autoFreezes: 0,
        sandboxVisitors: 0,
      });
    } finally {
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });
});
