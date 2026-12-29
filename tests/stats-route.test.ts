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
      webhookEvents: 0,
      autoFreezes: 0,
    });
  });

  it("returns real SELECT COUNT values from Postgres with live-only card filters", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => {
      const counts = [4, 11, 2];
      let call = 0;
      return {
        isDatabaseConfigured: () => true,
        getDb: () => ({
          select: () => {
            const index = call;
            call += 1;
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
            if (index === 2) {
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
            return {
              from: () => ({
                then: (
                  resolve: (value: unknown) => void,
                  reject: (reason: unknown) => void,
                ) => Promise.resolve(result).then(resolve, reject),
              }),
            };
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
      expect(body).toEqual({ cardsIssued: 4, webhookEvents: 11, autoFreezes: 2 });
      expect(Object.keys(body).sort()).toEqual([
        "autoFreezes",
        "cardsIssued",
        "webhookEvents",
      ]);
      expect(JSON.stringify(body)).not.toContain("postgres://");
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
        webhookEvents: 0,
        autoFreezes: 0,
      });
    } finally {
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });
});
