import { eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import * as schema from "@/lib/db/schema";

export type SiteStats = {
  cardsIssued: number;
  webhookEvents: number;
  autoFreezes: number;
};

const ZERO_STATS: SiteStats = {
  cardsIssued: 0,
  webhookEvents: 0,
  autoFreezes: 0,
};

function toCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

/**
 * Real counts from Postgres using SELECT COUNT only. Returns zeroes when the
 * database is unconfigured, empty, or unavailable — never fabricated values.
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
    const [cardRows, eventRows, freezeRows] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.cards)
        .where(eq(schema.cards.mode, "live")),
      db.select({ count: sql<number>`count(*)::int` }).from(schema.webhookEvents),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.freezeAuditLogs)
        .innerJoin(schema.cards, eq(schema.freezeAuditLogs.cardId, schema.cards.id))
        .where(eq(schema.cards.mode, "live")),
    ]);
    return {
      cardsIssued: toCount(cardRows[0]?.count),
      webhookEvents: toCount(eventRows[0]?.count),
      autoFreezes: toCount(freezeRows[0]?.count),
    };
  } catch {
    return { ...ZERO_STATS };
  }
}
