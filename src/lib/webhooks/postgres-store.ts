import { desc, eq, or, sql } from "drizzle-orm";
import type { WebhookAuditEntry } from "@/lib/api-types";
import { getDbForUrl, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { GuardRules } from "@/lib/guard/engine";
import type {
  AuditFilter,
  BridgeQuoteRecord,
  BridgeQuoteStatusUpdate,
  CardGuardState,
  CardGuardStateSeed,
  FreezeAuditRecord,
  PaymentIntentRecord,
  ProcessedWebhookRecord,
  UpdatePaymentIntentInput,
  UpsertBridgeQuoteInput,
  UpsertCardRecordInput,
  UpsertPaymentIntentInput,
  WebhookStore,
} from "@/lib/webhooks/store";

const MAX_AUDIT_ENTRIES = 250;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function num(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function numOrNull(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isoRequired(value: Date | string): string {
  return iso(value) ?? new Date(0).toISOString();
}

function dbMoney(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

function dbAmount(value: number | null): string | null {
  return value === null ? null : String(value);
}

function guardRuleValues(cardId: string, rules: GuardRules, isDefault = false) {
  return {
    cardId,
    cumulativeCapUsd: dbMoney(rules.cumulativeCapUsd),
    singleChargeLimitUsd: dbMoney(rules.singleChargeLimitUsd),
    dailyCapUsd:
      rules.dailyCapUsd === null || rules.dailyCapUsd === undefined
        ? null
        : dbMoney(rules.dailyCapUsd),
    merchantAllowlist: rules.merchantAllowlist ?? [],
    merchantBlocklist: rules.merchantBlocklist ?? [],
    categoryAllowlist: rules.categoryAllowlist ?? [],
    categoryBlocklist: rules.categoryBlocklist ?? [],
    autoFreeze: rules.autoFreeze ?? true,
    microProbeProtection: rules.microProbeProtection ?? true,
    microProbeThresholdUsd: dbMoney(
      typeof rules.microProbeThresholdUsd === "number" &&
        Number.isFinite(rules.microProbeThresholdUsd) && rules.microProbeThresholdUsd > 0
        ? rules.microProbeThresholdUsd
        : 2,
    ),
    singleMerchantLock: rules.singleMerchantLock?.trim() || null,
    velocityMaxTx:
      typeof rules.velocityMaxTx === "number" && Number.isInteger(rules.velocityMaxTx) && rules.velocityMaxTx > 0
        ? rules.velocityMaxTx
        : 3,
    velocityWindowSec:
      typeof rules.velocityWindowSec === "number" && Number.isInteger(rules.velocityWindowSec) && rules.velocityWindowSec > 0
        ? rules.velocityWindowSec
        : 60,
    updatedAt: new Date(),
    isDefault,
  };
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

type CardRow = typeof schema.cards.$inferSelect;
type GuardRulesRow = typeof schema.guardRules.$inferSelect;

function mapCardRow(card: CardRow, rules: GuardRulesRow): CardGuardState {
  const today = todayKey();
  const sameDay = card.dailySpendDate === today;
  const persistedRules: GuardRules = {
    cumulativeCapUsd: num(rules.cumulativeCapUsd),
    singleChargeLimitUsd: num(rules.singleChargeLimitUsd),
    dailyCapUsd: numOrNull(rules.dailyCapUsd),
    merchantAllowlist: rules.merchantAllowlist ?? [],
    merchantBlocklist: rules.merchantBlocklist ?? [],
    categoryAllowlist: rules.categoryAllowlist ?? [],
    categoryBlocklist: rules.categoryBlocklist ?? [],
    autoFreeze: rules.autoFreeze,
    microProbeProtection: rules.microProbeProtection,
    microProbeThresholdUsd: num(rules.microProbeThresholdUsd),
    singleMerchantLock: rules.singleMerchantLock,
    velocityMaxTx: rules.velocityMaxTx,
    velocityWindowSec: rules.velocityWindowSec,
  };
  return {
    cardId: card.vibedCardId,
    cumulativeSpendUsd: num(card.cumulativeSpendUsd),
    dailySpendUsd: sameDay ? num(card.dailySpendUsd) : 0,
    dailySpendDate: today,
    frozen: card.frozen,
    rules: persistedRules,
    guardRulesIsDefault: rules.isDefault,
    recentTransactionTimestamps: Array.isArray(card.recentTxTimestamps)
      ? card.recentTxTimestamps
          .map((value) => (typeof value === "number" ? value : Number(value)))
          .filter((value) => typeof value === "number" && Number.isFinite(value))
          .sort((a, b) => a - b)
      : [],
    recentMicroProbeTimestamps: Array.isArray(card.recentMicroProbeTimestamps)
      ? card.recentMicroProbeTimestamps.map((value) => typeof value === "number" ? value : Number(value))
          .filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
      : [],
  };
}

type PaymentIntentRow = typeof schema.paymentIntents.$inferSelect;

function mapPaymentIntent(
  row: PaymentIntentRow,
  clientRef: string | null,
): PaymentIntentRecord {
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    vibedPaymentId: row.vibedPaymentId ?? "",
    mode: row.mode,
    cardType: row.cardType,
    amountUsd: num(row.amountUsd),
    payAmount: numOrNull(row.payAmount),
    payAddress: row.payAddress,
    status: row.status,
    expiresAt: iso(row.expiresAt),
    createdAt: isoRequired(row.createdAt),
    clientRef,
  };
}

type BridgeQuoteRow = typeof schema.bridgeQuotes.$inferSelect;

function mapBridgeQuote(row: BridgeQuoteRow): BridgeQuoteRecord {
  return {
    id: row.id,
    paymentIntentId: row.paymentIntentId,
    sourceChain: row.sourceChain,
    relayRequestId: row.relayRequestId,
    depositAddress: row.depositAddress,
    tradeType: row.tradeType,
    useDepositAddress: row.useDepositAddress,
    destinationMint: row.destinationMint,
    amountBaseUnits: row.amountBaseUnits,
    status: row.status,
    solanaTxSignature: row.solanaTxSignature,
    createdAt: isoRequired(row.createdAt),
  };
}

type WebhookAuditRow = typeof schema.webhookAuditLogs.$inferSelect;

function mapWebhookAudit(row: WebhookAuditRow): WebhookAuditEntry {
  return {
    id: row.auditId,
    receivedAt: isoRequired(row.receivedAt),
    eventId: row.eventId,
    eventType: row.eventType,
    cardId: row.cardId,
    livemode: row.livemode,
    signatureValid: row.signatureValid,
    hmacVerifyMs: row.hmacVerifyMs,
    guardDecisionMs: row.guardDecisionMs,
    decision: row.decision as WebhookAuditEntry["decision"],
    reasons: Array.isArray(row.reasons) ? row.reasons : [],
    chargeUsd: num(row.chargeUsd),
    merchant: row.merchant,
    category: row.category,
    httpStatus: row.httpStatus,
  };
}

type FreezeAuditRow = typeof schema.freezeAuditLogs.$inferSelect;

function mapFreezeAudit(row: FreezeAuditRow): FreezeAuditRecord {
  return {
    cardId: row.vibedCardId,
    eventId: row.eventId,
    reason: row.reason,
    chargeUsd: num(row.chargeUsd),
    projectedCumulativeUsd: num(row.projectedCumulativeUsd),
    createdAt: isoRequired(row.createdAt),
  };
}

/**
 * Neon Serverless Postgres implementation of WebhookStore.
 * Uses atomic INSERT ... ON CONFLICT for webhook idempotency and SQL-side
 * spend increments so serverless invocations never double-count replays.
 */
export class PostgresWebhookStore implements WebhookStore {
  private readonly url: string;
  private dbInstance?: Database;

  constructor(url?: string) {
    const resolved = url?.trim() || process.env.DATABASE_URL?.trim();
    if (!resolved) {
      throw new Error("DATABASE_URL is not set");
    }
    this.url = resolved;
  }

  private get db(): Database {
    if (!this.dbInstance) {
      this.dbInstance = getDbForUrl(this.url);
    }
    return this.dbInstance;
  }

  async seedCard(state: CardGuardStateSeed): Promise<void> {
    await this.setRules(state.cardId, state.rules);
    await this.db
      .update(schema.cards)
      .set({
        cumulativeSpendUsd: dbMoney(state.cumulativeSpendUsd),
        dailySpendUsd: dbMoney(state.dailySpendUsd ?? 0),
        dailySpendDate: state.dailySpendDate ?? todayKey(),
        frozen: state.frozen,
        recentTxTimestamps: state.recentTransactionTimestamps ?? [],
        recentMicroProbeTimestamps: state.recentMicroProbeTimestamps ?? [],
      })
      .where(eq(schema.cards.vibedCardId, state.cardId));
    const ownerRef = state.clientRef?.trim() || null;
    if (ownerRef) {
      await this.db
        .insert(schema.users)
        .values({ clientRef: ownerRef })
        .onConflictDoNothing({ target: schema.users.clientRef });
      const userRows = await this.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.clientRef, ownerRef))
        .limit(1);
      const userId = userRows[0]?.id ?? null;
      if (userId) {
        await this.db
          .update(schema.cards)
          .set({ userId })
          .where(eq(schema.cards.vibedCardId, state.cardId));
      }
    }
  }

  async hasProcessed(eventId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: schema.webhookEvents.id })
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, eventId))
      .limit(1);
    return rows.length > 0;
  }

  async markProcessed(
    record: ProcessedWebhookRecord,
  ): Promise<"inserted" | "duplicate"> {
    const inserted = await this.db
      .insert(schema.webhookEvents)
      .values({
        eventId: record.eventId,
        eventType: record.eventType,
        livemode: null,
        payloadHash: record.payloadHash,
        processedAt: parseDate(record.processedAt) ?? new Date(),
      })
      .onConflictDoNothing({ target: schema.webhookEvents.eventId })
      .returning({ id: schema.webhookEvents.id });
    return inserted.length > 0 ? "inserted" : "duplicate";
  }

  async releaseProcessed(eventId: string): Promise<void> {
    await this.db
      .delete(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, eventId));
  }

  async getCard(cardId: string): Promise<CardGuardState | null> {
    const rows = await this.db
      .select({ card: schema.cards, rules: schema.guardRules })
      .from(schema.cards)
      .innerJoin(schema.guardRules, eq(schema.guardRules.cardId, schema.cards.id))
      .where(eq(schema.cards.vibedCardId, cardId))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return mapCardRow(row.card, row.rules);
  }

  async getCardOwner(cardId: string): Promise<string | null> {
    const rows = await this.db
      .select({ clientRef: schema.users.clientRef })
      .from(schema.cards)
      .leftJoin(schema.users, eq(schema.cards.userId, schema.users.id))
      .where(eq(schema.cards.vibedCardId, cardId))
      .limit(1);
    return rows[0]?.clientRef ?? null;
  }

  async setRules(cardId: string, rules: GuardRules): Promise<CardGuardState> {
    await this.db
      .insert(schema.cards)
      .values({
        vibedCardId: cardId,
        mode: "unknown",
        cardType: "unknown",
        status: "active",
      })
      .onConflictDoNothing({ target: schema.cards.vibedCardId });

    const cardRows = await this.db
      .select({ id: schema.cards.id })
      .from(schema.cards)
      .where(eq(schema.cards.vibedCardId, cardId))
      .limit(1);
    const cardRow = cardRows[0];
    if (!cardRow) {
      throw new Error(`Unable to persist card ${cardId}`);
    }

    const now = new Date();
    const values = {
      cardId: cardRow.id,
      cumulativeCapUsd: dbMoney(rules.cumulativeCapUsd),
      singleChargeLimitUsd: dbMoney(rules.singleChargeLimitUsd),
      dailyCapUsd:
        rules.dailyCapUsd === null || rules.dailyCapUsd === undefined
          ? null
          : dbMoney(rules.dailyCapUsd),
      merchantAllowlist: rules.merchantAllowlist ?? [],
      merchantBlocklist: rules.merchantBlocklist ?? [],
      categoryAllowlist: rules.categoryAllowlist ?? [],
      categoryBlocklist: rules.categoryBlocklist ?? [],
      autoFreeze: rules.autoFreeze ?? true,
      microProbeProtection: rules.microProbeProtection ?? true,
      microProbeThresholdUsd: dbMoney(
        typeof rules.microProbeThresholdUsd === "number" &&
          Number.isFinite(rules.microProbeThresholdUsd) &&
          rules.microProbeThresholdUsd > 0
          ? rules.microProbeThresholdUsd
          : 2,
      ),
      singleMerchantLock: rules.singleMerchantLock?.trim() || null,
      velocityMaxTx:
        typeof rules.velocityMaxTx === "number" &&
        Number.isInteger(rules.velocityMaxTx) &&
        rules.velocityMaxTx > 0
          ? rules.velocityMaxTx
          : 3,
      velocityWindowSec:
        typeof rules.velocityWindowSec === "number" &&
        Number.isInteger(rules.velocityWindowSec) &&
        rules.velocityWindowSec > 0
          ? rules.velocityWindowSec
          : 60,
      updatedAt: now,
      isDefault: false,
    };

    await this.db
      .insert(schema.guardRules)
      .values(values)
      .onConflictDoUpdate({
        target: schema.guardRules.cardId,
        set: {
          cumulativeCapUsd: values.cumulativeCapUsd,
          singleChargeLimitUsd: values.singleChargeLimitUsd,
          dailyCapUsd: values.dailyCapUsd,
          merchantAllowlist: values.merchantAllowlist,
          merchantBlocklist: values.merchantBlocklist,
          categoryAllowlist: values.categoryAllowlist,
          categoryBlocklist: values.categoryBlocklist,
          autoFreeze: values.autoFreeze,
          microProbeProtection: values.microProbeProtection,
          microProbeThresholdUsd: values.microProbeThresholdUsd,
          singleMerchantLock: values.singleMerchantLock,
          velocityMaxTx: values.velocityMaxTx,
          velocityWindowSec: values.velocityWindowSec,
          isDefault: false,
          updatedAt: now,
        },
      });

    const state = await this.getCard(cardId);
    if (!state) {
      throw new Error(`Unable to load persisted virtual card ${cardId}`);
    }
    return state;
  }

  async applyIssuedRules(
    cardId: string,
    rules: GuardRules,
    options: { isDefault: boolean; replaceDefault: boolean },
  ): Promise<CardGuardState> {
    await this.db.insert(schema.cards).values({
      vibedCardId: cardId, mode: "unknown", cardType: "unknown", status: "active",
    }).onConflictDoNothing({ target: schema.cards.vibedCardId });
    const cardRows = await this.db.select({ id: schema.cards.id }).from(schema.cards)
      .where(eq(schema.cards.vibedCardId, cardId)).limit(1);
    const cardRow = cardRows[0];
    if (!cardRow) throw new Error(`Unable to persist card ${cardId}`);
    const values = guardRuleValues(cardRow.id, rules, options.isDefault);
    const insert = this.db.insert(schema.guardRules).values(values);
    if (options.replaceDefault) {
      await insert.onConflictDoUpdate({
        target: schema.guardRules.cardId,
        set: {
          cumulativeCapUsd: values.cumulativeCapUsd,
          singleChargeLimitUsd: values.singleChargeLimitUsd,
          dailyCapUsd: values.dailyCapUsd,
          merchantAllowlist: values.merchantAllowlist,
          merchantBlocklist: values.merchantBlocklist,
          categoryAllowlist: values.categoryAllowlist,
          categoryBlocklist: values.categoryBlocklist,
          autoFreeze: values.autoFreeze,
          microProbeProtection: values.microProbeProtection,
          microProbeThresholdUsd: values.microProbeThresholdUsd,
          singleMerchantLock: values.singleMerchantLock,
          velocityMaxTx: values.velocityMaxTx,
          velocityWindowSec: values.velocityWindowSec,
          isDefault: values.isDefault,
          updatedAt: values.updatedAt,
        },
        setWhere: eq(schema.guardRules.isDefault, true),
      });
    } else {
      await insert.onConflictDoNothing({ target: schema.guardRules.cardId });
    }
    const state = await this.getCard(cardId);
    if (!state) throw new Error(`Unable to load persisted virtual card ${cardId}`);
    return state;
  }

  async listCards(): Promise<CardGuardState[]> {
    const rows = await this.db
      .select({ card: schema.cards, rules: schema.guardRules })
      .from(schema.cards)
      .innerJoin(schema.guardRules, eq(schema.guardRules.cardId, schema.cards.id));
    return rows.map((row) => mapCardRow(row.card, row.rules));
  }

  async addSpend(cardId: string, chargeUsd: number): Promise<number> {
    const today = todayKey();
    const [updated] = await this.db
      .update(schema.cards)
      .set({
        cumulativeSpendUsd: sql`ROUND(COALESCE(${schema.cards.cumulativeSpendUsd}, 0) + ${chargeUsd}, 2)`,
        dailySpendUsd: sql`CASE WHEN ${schema.cards.dailySpendDate} = ${today} THEN ROUND(COALESCE(${schema.cards.dailySpendUsd}, 0) + ${chargeUsd}, 2) ELSE ${chargeUsd} END`,
        dailySpendDate: today,
      })
      .where(eq(schema.cards.vibedCardId, cardId))
      .returning({ cumulativeSpendUsd: schema.cards.cumulativeSpendUsd });
    if (!updated) {
      throw new Error(`Unknown card ${cardId}`);
    }
    return num(updated.cumulativeSpendUsd);
  }

  async recordTransactionTimestamp(cardId: string, atMs: number): Promise<void> {
    if (typeof atMs !== "number" || !Number.isFinite(atMs)) return;
    const cutoff = atMs - 24 * 60 * 60 * 1000;
    await this.db
      .update(schema.cards)
      .set({
        recentTxTimestamps: sql`COALESCE((
          SELECT jsonb_agg(elem::bigint)
          FROM jsonb_array_elements_text(COALESCE(${schema.cards.recentTxTimestamps}, '[]'::jsonb)) AS t(elem)
          WHERE (elem)::bigint >= ${cutoff}
        ), '[]'::jsonb) || jsonb_build_array(${atMs}::bigint)`,
      })
      .where(eq(schema.cards.vibedCardId, cardId));
  }

  async recordMicroProbeTimestamp(cardId: string, atMs: number): Promise<void> {
    if (!Number.isFinite(atMs)) return;
    const cutoff = atMs - 24 * 60 * 60 * 1000;
    await this.db.update(schema.cards).set({
      recentMicroProbeTimestamps: sql`COALESCE((
        SELECT jsonb_agg(elem::bigint)
        FROM jsonb_array_elements_text(COALESCE(${schema.cards.recentMicroProbeTimestamps}, '[]'::jsonb)) AS t(elem)
        WHERE (elem)::bigint >= ${cutoff}
      ), '[]'::jsonb) || jsonb_build_array(${atMs}::bigint)`,
    }).where(eq(schema.cards.vibedCardId, cardId));
  }

  async markFrozen(cardId: string): Promise<void> {
    await this.setFrozen(cardId, true);
  }

  async setFrozen(cardId: string, frozen: boolean): Promise<void> {
    await this.db
      .update(schema.cards)
      .set({ frozen })
      .where(eq(schema.cards.vibedCardId, cardId));
  }

  async recordFreeze(audit: FreezeAuditRecord): Promise<void> {
    const cardRows = await this.db
      .select({ id: schema.cards.id })
      .from(schema.cards)
      .where(eq(schema.cards.vibedCardId, audit.cardId))
      .limit(1);
    await this.db
      .insert(schema.freezeAuditLogs)
      .values({
        cardId: cardRows[0]?.id ?? null,
        vibedCardId: audit.cardId,
        eventId: audit.eventId,
        reason: audit.reason,
        chargeUsd: dbMoney(audit.chargeUsd),
        projectedCumulativeUsd: dbMoney(audit.projectedCumulativeUsd),
        freezeIdempotencyKey: `freeze-${audit.eventId}`,
        createdAt: parseDate(audit.createdAt) ?? new Date(),
      })
      .onConflictDoNothing({ target: schema.freezeAuditLogs.eventId });
  }

  async listFreezeAudit(cardId?: string): Promise<FreezeAuditRecord[]> {
    const rows = await this.db
      .select()
      .from(schema.freezeAuditLogs)
      .where(cardId ? eq(schema.freezeAuditLogs.vibedCardId, cardId) : undefined)
      .orderBy(desc(schema.freezeAuditLogs.createdAt));
    return rows.map(mapFreezeAudit);
  }

  async recordOtp(cardId: string, code: string, kind: string): Promise<void> {
    await this.db.insert(schema.cardOtps).values({
      vibedCardId: cardId,
      code,
      kind,
    });
  }

  async recordAudit(entry: WebhookAuditEntry): Promise<void> {
    await this.db
      .insert(schema.webhookAuditLogs)
      .values({
        auditId: entry.id,
        eventId: entry.eventId,
        eventType: entry.eventType,
        cardId: entry.cardId,
        livemode: entry.livemode,
        signatureValid: entry.signatureValid,
        hmacVerifyMs: entry.hmacVerifyMs,
        guardDecisionMs: entry.guardDecisionMs,
        decision: entry.decision,
        reasons: entry.reasons,
        chargeUsd: dbMoney(entry.chargeUsd),
        merchant: entry.merchant,
        category: entry.category,
        httpStatus: entry.httpStatus,
        receivedAt: parseDate(entry.receivedAt) ?? new Date(),
      })
      .onConflictDoNothing({ target: schema.webhookAuditLogs.auditId });
  }

  async listAudit(filter?: AuditFilter): Promise<WebhookAuditEntry[]> {
    const cardId = filter?.cardId;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), MAX_AUDIT_ENTRIES);
    const rows = await this.db
      .select()
      .from(schema.webhookAuditLogs)
      .where(cardId ? eq(schema.webhookAuditLogs.cardId, cardId) : undefined)
      .orderBy(desc(schema.webhookAuditLogs.receivedAt), desc(schema.webhookAuditLogs.id))
      .limit(limit);
    return rows.map(mapWebhookAudit);
  }

  async upsertPaymentIntent(
    input: UpsertPaymentIntentInput,
  ): Promise<PaymentIntentRecord> {
    let userId: string | null = null;
    const clientRef = input.clientRef?.trim() || null;
    if (clientRef) {
      await this.db
        .insert(schema.users)
        .values({ clientRef, email: input.email ?? null })
        .onConflictDoNothing({ target: schema.users.clientRef });
      const userRows = await this.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.clientRef, clientRef))
        .limit(1);
      userId = userRows[0]?.id ?? null;
    }

    const expiresAt = parseDate(input.expiresAt);
    const values = {
      userId,
      vibedPaymentId: input.vibedPaymentId,
      idempotencyKey: input.idempotencyKey,
      mode: input.mode,
      cardType: input.cardType,
      amountUsd: dbMoney(input.amountUsd),
      payAmount: dbAmount(input.payAmount),
      payAddress: input.payAddress,
      status: input.status,
      expiresAt,
    };

    await this.db
      .insert(schema.paymentIntents)
      .values(values)
      .onConflictDoUpdate({
        target: schema.paymentIntents.idempotencyKey,
        set: {
          vibedPaymentId: values.vibedPaymentId,
          mode: values.mode,
          cardType: values.cardType,
          amountUsd: values.amountUsd,
          payAmount: values.payAmount,
          payAddress: values.payAddress,
          status: values.status,
          expiresAt: values.expiresAt,
          ...(userId ? { userId } : {}),
        },
      });

    const rows = await this.db
      .select({ intent: schema.paymentIntents, clientRef: schema.users.clientRef })
      .from(schema.paymentIntents)
      .leftJoin(schema.users, eq(schema.paymentIntents.userId, schema.users.id))
      .where(eq(schema.paymentIntents.idempotencyKey, input.idempotencyKey))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new Error("Unable to persist payment intent");
    }
    return mapPaymentIntent(row.intent, row.clientRef);
  }

  async getPaymentIntentByVibedId(
    vibedPaymentId: string,
  ): Promise<PaymentIntentRecord | null> {
    const rows = await this.db
      .select({ intent: schema.paymentIntents, clientRef: schema.users.clientRef })
      .from(schema.paymentIntents)
      .leftJoin(schema.users, eq(schema.paymentIntents.userId, schema.users.id))
      .where(eq(schema.paymentIntents.vibedPaymentId, vibedPaymentId))
      .limit(1);
    const row = rows[0];
    return row ? mapPaymentIntent(row.intent, row.clientRef) : null;
  }

  async getPaymentIntentByPayAddress(
    payAddress: string,
  ): Promise<PaymentIntentRecord | null> {
    const rows = await this.db
      .select({ intent: schema.paymentIntents, clientRef: schema.users.clientRef })
      .from(schema.paymentIntents)
      .leftJoin(schema.users, eq(schema.paymentIntents.userId, schema.users.id))
      .where(eq(schema.paymentIntents.payAddress, payAddress))
      .orderBy(desc(schema.paymentIntents.createdAt))
      .limit(1);
    const row = rows[0];
    return row ? mapPaymentIntent(row.intent, row.clientRef) : null;
  }

  async updatePaymentIntent(input: UpdatePaymentIntentInput): Promise<void> {
    const conditions = [];
    if (input.vibedPaymentId) {
      conditions.push(eq(schema.paymentIntents.vibedPaymentId, input.vibedPaymentId));
    }
    if (input.idempotencyKey) {
      conditions.push(eq(schema.paymentIntents.idempotencyKey, input.idempotencyKey));
    }
    if (conditions.length === 0) return;
    const whereClause =
      conditions.length === 1 ? conditions[0] : or(...conditions);

    const values: Partial<typeof schema.paymentIntents.$inferInsert> = {
      status: input.status,
    };
    if (input.payAmount !== undefined) {
      values.payAmount = dbAmount(input.payAmount);
    }
    if (input.payAddress !== undefined) {
      values.payAddress = input.payAddress;
    }
    if (input.expiresAt !== undefined) {
      values.expiresAt = parseDate(input.expiresAt);
    }

    await this.db
      .update(schema.paymentIntents)
      .set(values)
      .where(whereClause);
  }

  async upsertCardRecord(input: UpsertCardRecordInput): Promise<void> {
    let userId: string | null = null;
    const clientRef = input.clientRef?.trim() || null;
    if (clientRef) {
      await this.db
        .insert(schema.users)
        .values({ clientRef })
        .onConflictDoNothing({ target: schema.users.clientRef });
      const userRows = await this.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.clientRef, clientRef))
        .limit(1);
      userId = userRows[0]?.id ?? null;
    }
    const status = input.status ?? "active";
    const conflictSet = {
      mode: input.mode,
      cardType: input.cardType,
      status,
      ...(input.frozen === undefined ? {} : { frozen: input.frozen }),
      ...(userId ? { userId } : {}),
    };
    await this.db
      .insert(schema.cards)
      .values({
        vibedCardId: input.vibedCardId,
        mode: input.mode,
        cardType: input.cardType,
        status,
        frozen: input.frozen ?? false,
        ...(userId ? { userId } : {}),
      })
      .onConflictDoUpdate({
        target: schema.cards.vibedCardId,
        set: conflictSet,
      });
  }

  async upsertBridgeQuote(input: UpsertBridgeQuoteInput): Promise<BridgeQuoteRecord> {
    const existingRows = await this.db
      .select()
      .from(schema.bridgeQuotes)
      .where(eq(schema.bridgeQuotes.paymentIntentId, input.paymentIntentId))
      .limit(1);
    const existing = existingRows[0];

    const values = {
      paymentIntentId: input.paymentIntentId,
      sourceChain: input.sourceChain,
      relayRequestId: input.relayRequestId ?? existing?.relayRequestId ?? null,
      depositAddress: input.depositAddress ?? existing?.depositAddress ?? null,
      tradeType: input.tradeType ?? existing?.tradeType ?? "EXACT_OUTPUT",
      useDepositAddress:
        input.useDepositAddress ?? existing?.useDepositAddress ?? true,
      destinationMint: input.destinationMint,
      amountBaseUnits: input.amountBaseUnits,
      status: input.status ?? existing?.status ?? "quoted",
      solanaTxSignature:
        input.solanaTxSignature === undefined
          ? existing?.solanaTxSignature ?? null
          : input.solanaTxSignature,
    };

    await this.db
      .insert(schema.bridgeQuotes)
      .values(values)
      .onConflictDoUpdate({
        target: schema.bridgeQuotes.paymentIntentId,
        set: {
          sourceChain: values.sourceChain,
          relayRequestId: values.relayRequestId,
          depositAddress: values.depositAddress,
          tradeType: values.tradeType,
          useDepositAddress: values.useDepositAddress,
          destinationMint: values.destinationMint,
          amountBaseUnits: values.amountBaseUnits,
          status: values.status,
          solanaTxSignature: values.solanaTxSignature,
        },
      });

    const rows = await this.db
      .select()
      .from(schema.bridgeQuotes)
      .where(eq(schema.bridgeQuotes.paymentIntentId, input.paymentIntentId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new Error("Unable to persist bridge quote");
    }
    return mapBridgeQuote(row);
  }

  async getBridgeQuoteByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<BridgeQuoteRecord | null> {
    const rows = await this.db
      .select()
      .from(schema.bridgeQuotes)
      .where(eq(schema.bridgeQuotes.paymentIntentId, paymentIntentId))
      .limit(1);
    const row = rows[0];
    return row ? mapBridgeQuote(row) : null;
  }

  async updateBridgeQuoteStatusByDepositAddress(
    depositAddress: string,
    update: BridgeQuoteStatusUpdate,
  ): Promise<void> {
    const values: Partial<typeof schema.bridgeQuotes.$inferInsert> = {
      status: update.status,
    };
    if (update.solanaTxSignature !== undefined) {
      values.solanaTxSignature = update.solanaTxSignature;
    }
    await this.db
      .update(schema.bridgeQuotes)
      .set(values)
      .where(eq(schema.bridgeQuotes.depositAddress, depositAddress));
  }

  async setPendingGuardRules(paymentId: string, rules: GuardRules): Promise<void> {
    await this.db
      .insert(schema.pendingCardGuards)
      .values({ paymentId, rules })
      .onConflictDoUpdate({
        target: schema.pendingCardGuards.paymentId,
        set: { rules },
      });
  }

  async getPendingGuardRules(paymentId: string): Promise<GuardRules | null> {
    const rows = await this.db
      .select({ rules: schema.pendingCardGuards.rules })
      .from(schema.pendingCardGuards)
      .where(eq(schema.pendingCardGuards.paymentId, paymentId))
      .limit(1);
    return rows[0]?.rules ?? null;
  }

  async deletePendingGuardRules(paymentId: string): Promise<void> {
    await this.db
      .delete(schema.pendingCardGuards)
      .where(eq(schema.pendingCardGuards.paymentId, paymentId));
  }
}
