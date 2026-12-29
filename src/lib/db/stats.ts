import { eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import * as schema from "@/lib/db/schema";

export type SiteStats = {
  cardsIssued: number;
  autoFreezes: number;
  sandboxVisitors: number;
};

const ZERO_STATS: SiteStats = {
  cardsIssued: 0,
  autoFreezes: 0,
  sandboxVisitors: 0,
};

function toCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function settledCount(
  result: PromiseSettledResult<Array<{ count: unknown }>>,
): number {
  if (result.status !== "fulfilled") return 0;
  return toCount(result.value[0]?.count);
}

/**
 * Real counts from Postgres using SELECT COUNT only. Returns zeroes when the
 * database is unconfigured, empty, or unavailable — never fabricated values.
 * Only issued live virtual cards are counted; payment_intents (unpaid orders)
 * are never counted.
 */
export async function getSiteStats(): Promise<SiteStats> {
  const configured =
    typeof isDatabaseConfigured === "function"
      ? isDatabaseConfigured()
      : Boolean(process.env.DATABASE_URL?.trim());
  if (!configured) {
    return { ...ZERO_STATS };
  }
  try {
    const db = getDb();
    const [cardResult, freezeResult, visitorResult] = await Promise.allSettled([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.cards)
        .where(eq(schema.cards.mode, "live")),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.freezeAuditLogs)
        .innerJoin(schema.cards, eq(schema.freezeAuditLogs.cardId, schema.cards.id))
        .where(eq(schema.cards.mode, "live")),
      db.select({ count: sql<number>`count(*)::int` }).from(schema.sandboxVisitors),
    ]);
    return {
      cardsIssued: settledCount(cardResult),
      autoFreezes: settledCount(freezeResult),
      sandboxVisitors: settledCount(visitorResult),
    };
  } catch {
    return { ...ZERO_STATS };
  }
}
